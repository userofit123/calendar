// Fetching calendars: where a password may go, answers that come late or in part, and how much is kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { createCalendar } from "../server/calendar.js";
import { feedToIcs } from "../server/calendarFeed.js";
import { sameProvider } from "../server/caldav.js";
import { guard } from "../server/net.js";
import { createGeo } from "../server/geo.js";
import { makePrivate } from "../server/private.js";
import { problemText, failedText } from "../src/lib/calendar.js";

const DAY = 86400_000;
const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const event = (uid, at, more = "") => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${stamp(at)}\r\nSUMMARY:${uid}\r\n${more}END:VEVENT\r\n`;
const ics = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("")}END:VCALENDAR\r\n`;
const xmlOf = (files) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${files.map(([p, d]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${d}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`;

async function serve(handler, secure = null, port = 0) {
  const seen = [];
  const on = (q, res) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { seen.push({ method: q.method, url: q.url, auth: q.headers.authorization ?? null }); handler(q, res, b); }); };
  const srv = secure ? https.createServer(secure, on) : http.createServer(on);
  const listen = (port = 0) => new Promise((r) => srv.listen(port, "127.0.0.1", r));
  await listen(port);
  return { seen, port: srv.address().port, base: `http${secure ? "s" : ""}://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => { srv.close(r); srv.closeAllConnections(); }) };
}
// A person's calendar with these sources, in a folder of its own.
async function withCalendar(sources, opts, work) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-fetch-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources }));
  const cal = createCalendar(dir, { dockerHost: "", lookup, containers: async () => [], hostName: "", ...opts });
  const call = async (key, body, query = "") => {
    const r = {}; const q = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers: {}, user: { id: "me", admin: true } });
    await cal[key](q, {}, new URL("http://x/" + query), (_, status, b) => Object.assign(r, { status, body: b }));
    return r;
  };
  const look = (from = Date.now() - DAY, to = Date.now() + 20 * DAY, o = {}) => cal.events("me", from, to, { tz: "UTC", ...o });
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8")).sources;
  try { await work({ dir, cal, call, look, saved }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const dav = (base, more = {}) => ({ id: "d", kind: "dav", name: "Home", color: 9, url: base + "/cal/", dav: { address: base + "/", user: "demo", pass: "pw", ...more } });
const names = (r) => r.events.map((e) => e.title);

function certificates(dir, ...list) {
  const run = (...a) => { if (spawnSync("openssl", a, { stdio: "ignore", cwd: dir }).status !== 0) throw new Error("openssl"); };
  const read = (n) => ({ key: fs.readFileSync(path.join(dir, `${n}.key`)), cert: fs.readFileSync(path.join(dir, `${n}.pem`)) });
  return Object.fromEntries(list.map((n) => { run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${n}.key`, "-out", `${n}.pem`, "-days", "2", "-subj", "/CN=cal.internal", "-addext", "subjectAltName=DNS:cal.internal,IP:127.0.0.1"); return [n, read(n)]; }));
}

for (const [what, valid] of [["its own", false], ["a valid", true]]) {
  test(`a server found in Docker with ${what} certificate: another one in its place never gets the password`, async (t) => {
    if (spawnSync("openssl", ["version"]).status !== 0) return t.skip("no openssl here");
    if (valid && !tls.setDefaultCACertificates) return t.skip("this Node can't be told what to trust");
    const keys = fs.mkdtempSync(path.join(os.tmpdir(), "cal-keys-"));
    try {
      const { a, b } = certificates(keys, "a", "b");
      if (valid) tls.setDefaultCACertificates([...tls.getCACertificates("default"), a.cert.toString()]);
      const answer = (q, res) => { res.writeHead(207); res.end(xmlOf([["/cal/1.ics", ics(event("Mine", Date.now() + DAY))]])); };
      const one = await serve(answer, a);
      // (saved by an earlier version, which kept nothing about the certificate)
      await withCalendar([dav(one.base, { address: undefined, server: "radicale" })], {}, async ({ look, saved, dir }) => {
        assert.deepEqual(names(await look()), ["Mine"]);
        assert.equal(!!saved()[0].dav.ca, !valid);
        assert.equal(saved()[0].dav.certName, valid ? "127.0.0.1" : "cal.internal");
        assert.ok(one.seen.some((x) => x.auth), "the server it was given for gets it");
        await one.close();
        const seen = [];
        const two = https.createServer(b, (q, res) => { seen.push(q.headers.authorization ?? null); answer(q, res); });
        await new Promise((r) => two.listen(one.port, "127.0.0.1", r));
        try {
          for (const cal of [null, createCalendar(dir, { dockerHost: "", lookup, containers: async () => [], hostName: "" })]) {
            const r = cal ? await cal.events("me", Date.now() + 200 * DAY, Date.now() + 210 * DAY) : await look(Date.now() + 200 * DAY, Date.now() + 210 * DAY);
            assert.deepEqual(names(r), []);
          }
          assert.deepEqual(seen.filter(Boolean), []);
        } finally { two.closeAllConnections(); two.close(); }
      });
    } finally { fs.rmSync(keys, { recursive: true, force: true }); }
  });
}

test("a Priore calendar's address can't change without its key typed again", async () => {
  const here = await serve((q, res) => res.end('{"data":[]}')), there = await serve((q, res) => res.end('{"data":[]}'));
  try {
    await withCalendar([{ id: "p", kind: "focus", name: "P", color: 1, url: here.base, key: "KEY" }], {}, async ({ call, look }) => {
      const r = await call("PATCH /api/calendar/sources", { url: there.base }, "?id=p");
      assert.deepEqual([r.status, r.body.error], [400, "key"]);
      await look();
      assert.equal(there.seen.length, 0);
      assert.equal((await call("PATCH /api/calendar/sources", { url: here.base + "/x" }, "?id=p")).status, 200, "the same place");
      assert.equal((await call("PATCH /api/calendar/sources", { url: there.base, key: "NEW" }, "?id=p")).status, 200);
      await look();
      assert.deepEqual([...new Set(there.seen.map((x) => x.auth))], ["Bearer NEW"]);
    });
  } finally { await here.close(); await there.close(); }
});

test("a redirect from a public address never leads into the home network; from a home one it does", async () => {
  const home = await serve((q, res) => res.end("home"));
  const first = await serve((q, res) => { res.writeHead(302, { location: `${home.base}/router` }); res.end(); });
  const ips = { "public.test": "93.184.216.34", "nas.test": "192.168.1.5" };
  const names = (h, o, cb) => (ips[h] ? cb(null, [{ address: ips[h], family: 4 }]) : lookup(h, o, cb));
  // (what goes to those two addresses is sent to a server here, after the guard has looked at them)
  const real = http.request;
  http.request = (u, o, cb) => real(u, { ...o, agent: false, lookup: (h, oo, done) => o.lookup(h, oo, (e) => (e ? done(e) : oo.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4))) }, cb);
  const { request } = guard({ dockerHost: "", lookup: names });
  try {
    await assert.rejects(request(`http://public.test:${first.port}/a.ics`), (e) => e.blocked === true);
    assert.equal(home.seen.length, 0, "not even asked");
    assert.equal((await request(`http://nas.test:${first.port}/a.ics`)).body.toString(), "home");
  } finally { http.request = real; await first.close(); await home.close(); }
});

test("every file is saved for Calendar's own account only, and earlier ones are put right", async () => {
  await withCalendar([], {}, async ({ dir, call }) => {
    const mode = (f) => (fs.statSync(path.join(dir, f)).mode & 0o777).toString(8);
    const up = await call("POST /api/calendar/upload", { name: "a.ics", ics: ics(event("x", Date.now())) });
    const feed = `calendar-feeds/me.${up.body.source.id}.ics`;
    const geo = createGeo(dir, { fetcher: async () => ({ status: 200, body: Buffer.from('[{"lat":"1","lon":"2","display_name":"P"}]') }), wait: async () => {} });
    await geo["GET /api/geo"]({ headers: {} }, {}, new URL("http://x/?q=Place"), () => {});
    assert.deepEqual(["calendar-feeds", feed, "geo.json", "calendar.json"].map(mode), ["700", "600", "600", "600"]);
    // as an earlier version left them, beside something that isn't Calendar's
    fs.mkdirSync(path.join(dir, "wallpapers"));
    for (const f of ["wallpapers/a.jpg", "notes.txt", "users.json.broken-12"]) fs.writeFileSync(path.join(dir, f), "x");
    fs.symlinkSync(path.join(dir, "notes.txt"), path.join(dir, "link.json"));
    for (const [f, m] of [["calendar-feeds", 0o755], ["wallpapers", 0o755], [feed, 0o644], ["geo.json", 0o644], ["wallpapers/a.jpg", 0o644], ["users.json.broken-12", 0o644], ["notes.txt", 0o644]]) fs.chmodSync(path.join(dir, f), m);
    makePrivate(dir);
    assert.deepEqual(["calendar-feeds", "wallpapers", feed, "geo.json", "wallpapers/a.jpg", "users.json.broken-12", "notes.txt"].map(mode), ["700", "700", "600", "600", "600", "600", "644"]);
    makePrivate(path.join(dir, "not-there"));
  });
});

test("a change shows at once, also when a read that began before it ends after it", async () => {
  // (a calendar too big to be read whole is read by stretches of days, then its repeating events apart: 1, 2)
  for (const [repeat, at] of [["none", 1], ["weekly", 2]]) {
    const files = new Map([["/cal/a.ics", ics(event("Old", Date.now() + DAY))]]);
    let slow = 0, asked = 0;
    const s = await serve((q, res, body) => {
      if (q.method === "PUT") { files.set(q.url, body); res.writeHead(201); return res.end(); }
      if (!/time-range|prop-filter/.test(body)) { res.writeHead(207); return res.end("x".repeat(3_100_000)); }
      const now = xmlOf([...files].filter(([, d]) => !/prop-filter/.test(body) || /RRULE/.test(d)));
      setTimeout(() => { res.writeHead(207); res.end(now); }, ++asked === at ? slow : 0);
    });
    try {
      await withCalendar([dav(s.base)], {}, async ({ call, look }) => {
        slow = 400;
        const early = look();
        while (asked < at) await wait(5);
        assert.equal((await call("POST /api/calendar/event", { src: "d", title: "New", at: Date.now() + 2 * DAY, end: Date.now() + 2 * DAY + 3600_000, repeat })).status, 200);
        assert.ok(names(await look()).includes("New"), repeat);
        const r = await early;
        assert.ok(names(r).includes("New") || r.pending.includes("d"), "the early look has it, or says it is still coming");
        await wait(500); // the early read's answers are all in
        assert.ok(names(await look()).includes("New"), "and it isn't lost again");
        if (repeat === "weekly") assert.ok(names(await look(Date.now() + 200 * DAY, Date.now() + 230 * DAY)).includes("New"), "nor are its repeats in other months");
      });
    } finally { await s.close(); }
  }
});

test("an answer cut short is trouble, never an empty calendar: what was there stays, and it is said", async () => {
  const good = xmlOf([["/cal/a.ics", ics(event("Kept", Date.now() + DAY))]]);
  let answer = good;
  const s = await serve((q, res) => { res.writeHead(207); res.end(answer); });
  try {
    for (const bad of ["", good.slice(0, good.length - 9), good.slice(0, 200), '<?xml version="1.0"?>', `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/cal/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response></d:multistatus>`]) {
      answer = good;
      await withCalendar([dav(s.base)], {}, async ({ cal, call, look }) => {
        assert.deepEqual(names(await look()), ["Kept"]);
        answer = bad;
        await call("POST /api/calendar/import", { src: "d", ics: ics(event("n", Date.now())) }); // (it is read again after a change)
        let r = await look();
        assert.deepEqual(names(r), ["Kept"], JSON.stringify(bad.slice(-30)));
        r = await look();
        assert.deepEqual(names(r), ["Kept"]);
        assert.deepEqual(r.failed.map((f) => [f.id, f.stale]), [["d", true]]);
      });
    }
    // a calendar with nothing in it is still one
    for (const none of ['<multistatus xmlns="DAV:"/>', '<d:multistatus xmlns:d="DAV:"></d:multistatus>\n']) {
      answer = none;
      await withCalendar([dav(s.base)], {}, async ({ look }) => assert.deepEqual([(await look()).failed, (await look()).pending], [[], []]));
    }
  } finally { await s.close(); }
});

test("Priore tasks: every one is read, page by page, done ones too; a limit reached is said", async () => {
  const start = Math.floor(Date.now() / 1000);
  let count = 900, broken = false;
  const s = await serve((q, res) => {
    const u = new URL(q.url, "http://x"), p = u.searchParams, done = p.get("completed") === "true";
    if (u.pathname !== "/api/v1/tasks") return res.end('{"data":[]}');
    const offset = +(p.get("offset") ?? 0);
    if (broken && offset) { res.writeHead(500); return res.end(); }
    const all = Array.from({ length: done ? 450 : count }, (_, i) => ({ id: (done ? "d" : "o") + i, title: "T", due_date: start + i * 60, ...(done ? { is_done: true, completed_at: start - i, updated_at: start - i } : {}) }));
    res.end(JSON.stringify({ data: all.slice(offset, offset + 200) }));
  });
  const source = { id: "p", kind: "focus", name: "P", color: 1, url: s.base, key: "KEY" };
  try {
    await withCalendar([source], {}, async ({ look }) => {
      const r = await look();
      assert.deepEqual([r.events.filter((e) => !e.done).length, r.events.filter((e) => e.done).length, r.failed], [900, 450, []]);
      assert.equal((await look(undefined, undefined, { byDone: true })).events.filter((e) => e.done).length, 450);
    });
    broken = true;
    await withCalendar([source], {}, async ({ look }) => { await look(); const r = await look(); assert.deepEqual([r.events.length, r.failed.map((f) => f.error)], [0, ["server-error"]]); });
    broken = false; count = 10_300;
    await withCalendar([source], {}, async ({ look }) => {
      const r = await look();
      assert.equal(r.events.filter((e) => !e.done).length, 10_000);
      assert.deepEqual(r.failed.map((f) => f.error), ["too-big"]);
    });
  } finally { await s.close(); }
});

test("import: events whose ids make the same file name are all put in, and a second time all are there already", async () => {
  const files = new Map();
  const s = await serve((q, res, body) => {
    if (q.method === "PUT") { if (files.has(q.url)) { res.writeHead(412); return res.end(); } files.set(q.url, body); res.writeHead(201); return res.end(); }
    if (q.method === "GET") { res.writeHead(files.has(q.url) ? 200 : 404); return res.end(files.get(q.url) ?? ""); }
    res.writeHead(207); res.end(xmlOf([...files]));
  });
  try {
    await withCalendar([dav(s.base)], {}, async ({ call, look }) => {
      const text = ics(...["a/1", "a:1", "a_1", "\u05d0\u05d1\u05d2", "\u05d3\u05d4\u05d5", "x@y", "x-y"].map((id) => event(id, Date.now() + DAY)));
      let r = (await call("POST /api/calendar/import", { src: "d", ics: text })).body;
      assert.deepEqual([r.added, r.existed, r.failed], [7, 0, 0]);
      assert.equal((await look()).events.length, 7);
      r = (await call("POST /api/calendar/import", { src: "d", ics: text })).body;
      assert.deepEqual([r.added, r.existed, r.failed], [0, 7, 0]);
    });
  } finally { await s.close(); }
});

test("a day no month has leaves out only its own event", () => {
  const text = feedToIcs([{ title: "A", start: "2027-01-05" }, ...["2027-13-01", "2027-02-30", "2027-02-30T10:00:00Z"].map((start) => ({ title: "Bad", start })), { title: "C", start: "2027-01-06T10:00:00Z" }]);
  assert.deepEqual(text.match(/^SUMMARY:.*$/gm).map((x) => x.trim()), ["SUMMARY:A", "SUMMARY:C"]);
});

test("every event of the days asked for is in the answer; when there really are too many, the calendar is named", async () => {
  const many = (n) => ics(...Array.from({ length: n }, (_, i) => event(`e${i}`, Date.now() + i * 60_000)));
  await withCalendar([], {}, async ({ call }) => {
    await call("POST /api/calendar/upload", { name: "Many", ics: many(10_000) });
    const r = (await call("GET /api/calendar/events", null, `?from=${Date.now() - DAY}&to=${Date.now() + 100 * DAY}`)).body;
    assert.deepEqual([r.events.length, r.failed], [10_000, []]);
  });
  await withCalendar([], { answerMax: 200_000 }, async ({ call }) => {
    await call("POST /api/calendar/upload", { name: "Small", ics: ics(event("s", Date.now())) });
    await call("POST /api/calendar/upload", { name: "Many", ics: many(1000) });
    const r = (await call("GET /api/calendar/events", null, `?from=${Date.now() - DAY}&to=${Date.now() + 100 * DAY}`)).body;
    assert.ok(r.events.length > 300 && r.events.length < 1000);
    assert.deepEqual(r.failed.map((f) => [f.name, f.error]), [["Many", "too-big"]]);
  });
});

test("a calendar so full that even the list of its events is too big for one answer is read in smaller stretches of days", async () => {
  const at = (body, k) => { const m = new RegExp(`${k}="(\\d{4})(\\d\\d)(\\d\\d)T(\\d\\d)(\\d\\d)(\\d\\d)Z"`).exec(body); return m && Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]); };
  const t0 = Date.now(), list = [...Array(40)].map((_, i) => [`/cal/${i}.ics`, ics(event(`e${i}`, t0 + i * DAY / 2)), t0 + i * DAY / 2]);
  const s = await serve((q, res, body) => {
    const from = at(body, "start"), to = at(body, "end"), here = list.filter((x) => from && x[2] >= from - DAY && x[2] < to);
    res.writeHead(207);
    res.end(/prop-filter/.test(body) ? xmlOf([]) : from && here.length < 15 ? xmlOf(here) : "x".repeat(3_100_000));
  });
  try {
    await withCalendar([dav(s.base)], { sourceMs: 20_000 }, async ({ look }) => {
      const r = await look(t0 - 100 * DAY, t0 + 19 * DAY); // (not the home window)
      assert.deepEqual([r.failed, r.events.length >= 38], [[], true]);
      assert.equal(new Set(r.events.map((e) => e.uid)).size, r.events.length, "each once");
    });
  } finally { await s.close(); }
});

test("a calendar with heavy repeat rules takes nothing from the others, and says it is only shown in part", async () => {
  await withCalendar([], {}, async ({ call }) => {
    const heavy = Array.from({ length: 3000 }, (_, i) => event(`h${i}`, Date.UTC(1990, 0, 1) + i * 1000, "RRULE:FREQ=DAILY;COUNT=99999\r\n"));
    await call("POST /api/calendar/upload", { name: "Heavy", ics: ics(...heavy) });
    await call("POST /api/calendar/upload", { name: "Light", ics: ics(event("Dentist", Date.now() + DAY, "RRULE:FREQ=WEEKLY\r\n")) });
    const r = (await call("GET /api/calendar/events", null, `?from=${Date.now()}&to=${Date.now() + 10 * DAY}`)).body;
    assert.equal(r.events.filter((e) => e.title === "Dentist").length, 2);
    assert.deepEqual(r.failed.map((f) => [f.name, f.error]), [["Heavy", "too-big"]]);
    const list = (await call("GET /api/calendar/sources")).body.sources;
    assert.deepEqual(list.map((x) => [x.problem, x.part]), [["too-big", true], [undefined, undefined]]);
    // said as it is, in the list of calendars and beside the calendar
    for (const said of [problemText(r.failed[0], list[0]), problemText(list[0].problem, list[0])]) assert.equal(said.title, "Only part of it is shown");
    assert.equal(problemText("too-big", {}).title, "Too big");
  });
});

test("months looked at are kept up to a limit, the last used longest, and given back when nobody looks", async () => {
  let asks = 0;
  const s = await serve((q, res) => {
    const u = new URL(q.url, "http://x"), p = u.searchParams;
    if (u.pathname !== "/api/v1/tasks" || p.get("completed") === "true") return res.end('{"data":[]}');
    asks++;
    res.end(JSON.stringify({ data: Array.from({ length: 100 }, (_, i) => ({ id: i, title: "T", due_date: +p.get("due_after") + 60 + i })) }));
  });
  const source = { id: "p", kind: "focus", name: "P", color: 1, url: s.base, key: "KEY" };
  const month = (look, n) => look(Date.UTC(2030, n, 1), Date.UTC(2030, n + 1, 1));
  try {
    await withCalendar([source], { heldMax: 200_000 }, async ({ look }) => { // (room for 4 of these)
      await look();
      for (let n = 0; n < 10; n++) assert.equal((await month(look, n)).events.length, 100);
      asks = 0;
      await month(look, 9); await month(look, 8); await look();
      assert.equal(asks, 0, "the last ones, and today's, are still here");
      await month(look, 0);
      assert.equal(asks, 1, "the first one isn't");
    });
    await withCalendar([source], { heldMs: 100 }, async ({ look }) => {
      await look(); await month(look, 0);
      await wait(400);
      asks = 0;
      await look();
      assert.equal(asks, 0, "today's stays, for when its server can't be reached");
      await month(look, 0);
      assert.equal(asks, 1);
    });
  } finally { await s.close(); }
});

// ---- Certificates of home servers, and providers that keep calendars on another host ----
const hasSsl = spawnSync("openssl", ["version"]).status === 0;
let made = 0;
function certificate(dir, subject, names = null) {
  const n = `s${made++}`;
  const r = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${n}.key`, "-out", `${n}.pem`, "-days", "2", "-subj", subject, ...(names ? ["-addext", `subjectAltName=${names}`] : [])], { cwd: dir, stdio: "ignore" });
  if (r.status !== 0) throw new Error("openssl");
  return { key: fs.readFileSync(path.join(dir, `${n}.key`)), cert: fs.readFileSync(path.join(dir, `${n}.pem`)) };
}
const withKeys = async (work) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-keys-")); try { await work(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };
const oneEvent = (q, res) => { res.writeHead(207); res.end(xmlOf([["/cal/1.ics", ics(event("Mine", Date.now() + DAY))]])); };
const inDocker = (base) => dav(base, { address: undefined, server: "radicale" });

test("a certificate with two names of the old kind is read, and stops nothing", { skip: !hasSsl }, () => withKeys(async (keys) => {
  const s = await serve(oneEvent, certificate(keys, "/CN=a.internal/CN=b.internal"));
  try {
    const { request } = guard({ dockerHost: "", lookup });
    const { cert } = await request(s.base, { insecure: true, peer: true, noBody: true });
    assert.deepEqual([cert.host, typeof cert.name, cert.trusted], ["a.internal", "string", false]);
  } finally { await s.close(); }
}));

test("a home server's certificate that names nothing usable: its calendar is read, also one kept by an earlier version", { skip: !hasSsl }, () => withKeys(async (keys) => {
  for (const subject of ["/CN=My Radicale", "/CN=172.18.0.5", "/O=Home"]) {
    const c = certificate(keys, subject), s = await serve(oneEvent, c);
    try {
      await withCalendar([inDocker(s.base)], {}, async ({ look, saved }) => {
        assert.deepEqual([names(await look()), (await look(Date.now() + 200 * DAY, Date.now() + 210 * DAY)).failed], [["Mine"], []], subject);
        assert.equal(saved()[0].dav.certName, "");
      });
      if (subject.includes("CN")) await withCalendar([dav(s.base, { address: undefined, server: "radicale", ca: c.cert.toString(), fingerprint: "x", certName: subject.slice(4) })], {}, async ({ look, saved }) => {
        assert.deepEqual(names(await look()), ["Mine"], subject);
        assert.equal(saved()[0].dav.certName, "");
      });
    } finally { await s.close(); }
  }
}));

test("the certificate kept is the server's own, not that of an address it leads to", { skip: !hasSsl }, () => withKeys(async (keys) => {
  const other = await serve(oneEvent, certificate(keys, "/CN=other.internal", "DNS:other.internal")), plain = await serve(oneEvent);
  try {
    for (const to of [other.base, plain.base]) {
      const s = await serve((q, res) => { if (q.url !== "/") return oneEvent(q, res); res.writeHead(302, { location: `${to}/` }); res.end(); }, certificate(keys, "/CN=cal.internal", "DNS:cal.internal"));
      try {
        await withCalendar([inDocker(s.base)], {}, async ({ look, saved }) => {
          assert.deepEqual(names(await look()), ["Mine"]);
          assert.equal(saved()[0].dav.certName, "cal.internal");
        });
      } finally { await s.close(); }
    }
    assert.equal(other.seen.length + plain.seen.length, 0);
  } finally { await other.close(); await plain.close(); }
}));

for (const how of ["found in Docker", "added by its address"]) {
  test(`a changed certificate is said, and trusted in place after the question: a server ${how}`, { skip: !hasSsl }, () => withKeys(async (keys) => {
    const first = certificate(keys, "/CN=cal.internal", "DNS:cal.internal,IP:127.0.0.1"), next = certificate(keys, "/CN=cal.internal", "DNS:cal.internal,IP:127.0.0.1");
    let s = await serve(oneEvent, first);
    const later = [Date.now() + 200 * DAY, Date.now() + 210 * DAY]; // (days not read yet)
    const port = s.port, kept = how === "found in Docker" ? { address: undefined, server: "radicale" } : { ca: first.cert.toString(), fingerprint: "old" };
    const both = [dav(s.base, kept), { ...dav(s.base, kept), id: "e", url: s.base + "/cal/two/" }];
    try {
      await withCalendar(both, {}, async ({ call, look, saved }) => {
        assert.deepEqual((await look()).failed, []);
        await s.close();
        s = await serve(oneEvent, next, port);
        const r = await look(...later, { fresh: true });
        assert.deepEqual(r.failed.map((f) => f.error), ["cert-changed", "cert-changed"]);
        assert.match(problemText(r.failed[0], {}).title, /certificate changed/);
        const route = "POST /api/calendar/sources/cert", before = saved();
        const asked = await call(route, {}, "?id=d");
        assert.deepEqual([asked.status, asked.body.error], [409, "cert"]);
        assert.equal((await call(route, { trust: "another" }, "?id=d")).status, 409);
        assert.deepEqual(saved(), before, "nothing is kept without a yes");
        assert.ok(!s.seen.some((x) => x.auth), "no password before that");
        const yes = await call(route, { trust: asked.body.fingerprint }, "?id=d");
        assert.deepEqual([yes.status, yes.body.ids], [200, ["d", "e"]]);
        const again = await look(...later, { fresh: true });
        assert.deepEqual([again.failed, again.sources.map((x) => x.problem)], [[], [undefined, undefined]]);
        assert.ok(s.seen.some((x) => x.auth));
      });
    } finally { await s.close(); }
  }));
}

test("import: an event whose id has a space before it is there already the second time", async () => {
  const files = new Map();
  const s = await serve((q, res, body) => {
    if (q.method === "PUT") { if (files.has(q.url)) { res.writeHead(412); return res.end(); } files.set(q.url, body); res.writeHead(201); return res.end(); }
    if (q.method === "GET") { res.writeHead(files.has(q.url) ? 200 : 404); return res.end(files.get(q.url) ?? ""); }
    res.writeHead(207); res.end(xmlOf([...files]));
  });
  try {
    await withCalendar([dav(s.base)], {}, async ({ call }) => {
      const text = ics(event(" lead", Date.now() + DAY)), put = async () => { const { added, existed } = (await call("POST /api/calendar/import", { src: "d", ics: text })).body; return [added, existed, files.size]; };
      assert.deepEqual(await put(), [1, 0, 1]);
      for (const [k, v] of files) files.set(k, v.replace("SUMMARY:", "SUMMARY:changed ")); // (changed on the server since)
      assert.deepEqual(await put(), [0, 1, 1]);
    });
  } finally { await s.close(); }
});

test("calendars that couldn't be read and ones shown in part are said apart", () => {
  const a = { name: "A", error: "timeout" }, b = { name: "B", error: "too-big", part: true };
  assert.equal(failedText([a]), "Couldn't read A.");
  assert.equal(failedText([b]), "Only part of B is shown.");
  assert.equal(failedText([a, b, { ...b, name: "C" }]), "Couldn't read A. Only parts of B, C are shown.");
});

test("a sign-in goes on only to a host of the same provider", () => {
  const icloud = "https://caldav.icloud.com/";
  for (const [base, url, ok] of [[icloud, "https://p42-caldav.icloud.com:443/1/", true], ["https://example.org/", "https://dav.example.org/", true],
    [icloud, "http://p42-caldav.icloud.com/", false], [icloud, "https://p42-caldav.icloud.com:8443/", false], [icloud, "https://icloud.com.example/", false], [icloud, "https://xicloud.com/", false],
    ["https://a.example.org/", "https://b.example.org/", false], ["https://xexample.org/", "https://example.org/", false], ["http://caldav.icloud.com/", "https://p42-caldav.icloud.com/", false]]) assert.equal(sameProvider(base, url), ok, `${base} ${url}`);
});

test("iCloud's way: the calendars are on another host than the sign-in, listed, added, read, and nothing else gets the password", { skip: !hasSsl || !tls.setDefaultCACertificates }, () => withKeys(async (keys) => {
  const trusted = tls.getCACertificates("default"), sign = certificate(keys, "/CN=caldav.icloud.com", "DNS:caldav.icloud.com"), hold = certificate(keys, "/CN=p42-caldav.icloud.com", "DNS:p42-caldav.icloud.com");
  const xml = (href, prop) => `<multistatus xmlns="DAV:"><response><href>${href}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
  const asks = (q, res) => { if (q.headers.authorization) return true; res.writeHead(401); res.end(); };
  let home = "https://p42-caldav.icloud.com:443/1/calendars/";
  const one = await serve((q, res, b) => { if (!asks(q, res)) return; res.writeHead(207);
    res.end(/current-user-principal/.test(b) ? xml("/", "<current-user-principal><href>/1/principal/</href></current-user-principal>") : xml("/1/principal/", `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">${home}</href></calendar-home-set>`)); }, sign);
  const two = await serve((q, res, b) => { if (!asks(q, res)) return; res.writeHead(207);
    res.end(q.method === "REPORT" ? xmlOf([["/1/calendars/home/1.ics", ics(event("Mine", Date.now() + DAY))]]) : xml("/1/calendars/home/", '<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>Home</displayname>')); }, hold);
  const ports = { "caldav.icloud.com": one.port, "p42-caldav.icloud.com": two.port }, ips = { "caldav.icloud.com": "93.184.216.34", "p42-caldav.icloud.com": "93.184.216.35" };
  const find = (h, o, cb) => (ips[h] ? cb(null, [{ address: ips[h], family: 4 }]) : lookup(h, o, cb));
  // (the two names are sent to the servers here, after the guard has looked at their addresses)
  const real = https.request;
  https.request = (u, o, cb) => real(u, { ...o, agent: false, port: ports[u.hostname], lookup: (h, oo, done) => o.lookup(h, oo, (e) => (e ? done(e) : oo.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4))) }, cb);
  tls.setDefaultCACertificates([...trusted, sign.cert.toString(), hold.cert.toString()]);
  const login = { address: "https://caldav.icloud.com/", user: "demo", pass: "pw" }, browse = (call) => call("POST /api/calendar/browse", login);
  const add = (call, url) => call("POST /api/calendar/sources", { kind: "dav", name: "Home", dav: { ...login, url } });
  try {
    await withCalendar([], { lookup: find }, async ({ call, look, saved, dir }) => {
      const r = await browse(call);
      assert.deepEqual(r.body.calendars?.map((c) => c.url), ["https://p42-caldav.icloud.com/1/calendars/home/"]);
      assert.equal((await add(call, "https://p42-caldav.icloud.com/1/calendars/other/")).status, 400, "one that server didn't name");
      assert.equal((await add(call, r.body.calendars[0].url)).status, 200);
      assert.deepEqual(names(await look()), ["Mine"]);
      assert.equal(saved().length, 1);
      // the same name, now at home: not asked
      ips["p42-caldav.icloud.com"] = "192.168.1.5"; two.seen.length = 0;
      assert.equal((await browse(call)).body.error, "blocked");
      assert.deepEqual((await look(Date.now() + 200 * DAY, Date.now() + 210 * DAY, { fresh: true })).failed.map((f) => f.error), ["blocked"]);
      ips["p42-caldav.icloud.com"] = "93.184.216.35";
      for (home of ["http://p42-caldav.icloud.com/1/calendars/", "https://p42-caldav.example.org/1/calendars/"]) assert.equal((await browse(call)).body.error, "not-caldav", home);
      // without a valid certificate there
      home = "https://p42-caldav.icloud.com/1/calendars/";
      tls.setDefaultCACertificates([...trusted, sign.cert.toString()]);
      assert.equal((await browse(call)).body.error, "unreachable");
      assert.equal(two.seen.length, 0);
      // nor is one trusted by hand for that host, also when it was once
      const file = path.join(dir, "calendar.json"), all = JSON.parse(fs.readFileSync(file, "utf8")), id = all.sources[0].id;
      const trust = new crypto.X509Certificate(hold.cert).fingerprint256;
      for (const kept of [{}, { ca: hold.cert.toString(), fingerprint: trust }]) {
        fs.writeFileSync(file, JSON.stringify({ ...all, sources: [{ ...all.sources[0], dav: { ...all.sources[0].dav, ...kept } }] }));
        const now = createCalendar(dir, { dockerHost: "", lookup: find, containers: async () => [], hostName: "" });
        for (const body of [{}, { trust }]) {
          const r = {}, q = Object.assign(Readable.from([JSON.stringify(body)]), { headers: {}, user: { id: "me", admin: true } });
          await now["POST /api/calendar/sources/cert"](q, {}, new URL(`http://x/?id=${id}`), (_, status, b) => Object.assign(r, { status, error: b.error }));
          assert.deepEqual(r, { status: 409, error: "cert-invalid" });
        }
        const r = await now.events("me", Date.now() - DAY, Date.now() + 20 * DAY, { tz: "UTC" });
        assert.deepEqual([names(r), r.failed.map((f) => f.error), r.sources[0].problem], [[], ["cert-invalid"], "cert-invalid"]);
        assert.match(problemText(r.failed[0], r.sources[0]).fix, /password wasn't sent/);
      }
      assert.equal(two.seen.length, 0);
    });
  } finally { https.request = real; tls.setDefaultCACertificates(trusted); await one.close(); await two.close(); }
}));
