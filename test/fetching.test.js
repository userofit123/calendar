// Fetching calendars: where a password may go, answers that come late or in part, and how much is kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { createCalendar, feedToIcs } from "../server/calendar.js";
import { guard } from "../server/net.js";
import { createGeo } from "../server/geo.js";
import { makePrivate } from "../server/private.js";
import { problemText } from "../src/lib/calendar.js";

const DAY = 86400_000;
const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const event = (uid, at, more = "") => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${stamp(at)}\r\nSUMMARY:${uid}\r\n${more}END:VEVENT\r\n`;
const ics = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("")}END:VCALENDAR\r\n`;
const xmlOf = (files) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${files.map(([p, d]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${d}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`;

async function serve(handler, secure = null) {
  const seen = [];
  const on = (q, res) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { seen.push({ method: q.method, url: q.url, auth: q.headers.authorization ?? null }); handler(q, res, b); }); };
  const srv = secure ? https.createServer(secure, on) : http.createServer(on);
  const listen = (port = 0) => new Promise((r) => srv.listen(port, "127.0.0.1", r));
  await listen();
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
