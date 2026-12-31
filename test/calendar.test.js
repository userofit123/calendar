import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createCalendar } from "../server/calendar.js";
import { newIcs, feedToIcs } from "../server/calendarFeed.js";
import { eventInput } from "../server/eventInput.js";
import { changeEvent } from "../server/icsEdit.js";
import { parseIcs } from "../server/ics.js";

const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "hd-calendar-"));
const req = (body, { user = "me", headers = {}, raw = false } = {}) =>
  Object.assign(Readable.from([raw ? body : JSON.stringify(body ?? {})]), { headers, user: user && { id: user, admin: true } });
async function call(routes, key, r, query = "") {
  let out;
  await routes[key](r, {}, new URL("http://x/" + query), (res, status, body) => (out = { status, body }));
  return out;
}
function server(handler) {
  return new Promise((resolve) => {
    const seen = [];
    const srv = http.createServer((q, s) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { seen.push({ method: q.method, url: q.url, headers: q.headers, body: b }); handler(q, s, b); }); });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` }));
  });
}
const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const range = `?from=${Date.now() - 86400_000}&to=${Date.now() + 20 * 86400_000}`;

test("holidays: the device's country at first, then exactly the ones switched on", async () => {
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  let r = await call(cal, "GET /api/calendar/sources", req(null), "?tz=America/New_York");
  assert.deepEqual(r.body.sources.map((s) => s.holiday), ["us"]);
  assert.ok(r.body.holidays.countries.length > 30 && !r.body.holidays.countries[0].url, "the list, without addresses");
  r = await call(cal, "PUT /api/calendar/holidays", req({ ids: ["fr", "christian", "nope"] }));
  assert.deepEqual(r.body.sources.map((s) => s.holiday), ["fr", "christian"]);
  r = await call(cal, "PUT /api/calendar/holidays", req({ ids: [] }));
  assert.deepEqual(r.body.sources, []);
  r = await call(cal, "GET /api/calendar/sources", req(null), "?tz=America/New_York");
  assert.deepEqual(r.body.sources, [], "switching all off is a choice, kept");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a link: checked when added, read with notes, hidden ones not read; removing a person removes their calendars", async () => {
  const ics = `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x1\r\nDTSTART;VALUE=DATE:${day(2).replace(/-/g, "")}\r\nSUMMARY:Dentist\r\nDESCRIPTION:Bring the card\\, please\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const s = await server((q, res) => { res.writeHead(200, { "content-type": "text/calendar" }); res.end(ics); });
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    assert.equal((await call(cal, "POST /api/calendar/sources", req({ kind: "ics", url: "http://169.254.169.254/latest/" }))).body.error, "blocked");
    const add = await call(cal, "POST /api/calendar/sources", req({ kind: "ics", name: "Family", url: s.base + "/f.ics", color: 3 }));
    assert.equal(add.status, 200);
    assert.equal(add.body.source.host, s.srv.address().port ? `127.0.0.1:${s.srv.address().port}` : "");
    let r = await call(cal, "GET /api/calendar/events", req(null), range);
    assert.deepEqual(r.body.events.map((e) => [e.title, e.notes, e.src, e.color, e.allDay]), [["Dentist", "Bring the card, please", add.body.source.id, 3, true]]);
    await call(cal, "PATCH /api/calendar/sources", req({ hidden: true }), `?id=${add.body.source.id}`);
    r = await call(cal, "GET /api/calendar/events", req(null), range);
    assert.deepEqual(r.body.events, []);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a feed whose stored key is damaged takes no key, and says so instead of failing", async () => {
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const key = (await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Bills" }))).body.key;
  const f = path.join(dir, "calendar.json"), saved = JSON.parse(fs.readFileSync(f, "utf8"));
  for (const bad of ["abc", "zz", "", null]) {
    saved.sources[0].feed.hash = bad;
    fs.writeFileSync(f, JSON.stringify(saved));
    const r = { headers: { authorization: `Bearer ${key}` } };
    assert.equal(cal.feedKeyOk(r), false, String(bad));
    assert.equal((await call(cal, "POST /api/calendar/feed", req("{}", { user: null, raw: true, headers: r.headers }))).status, 401, String(bad));
  }
});
test("a feed: only its own key fills it, JSON or iCalendar, and a new key stops the old one", async () => {
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const add = await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Other app" }));
  const key = add.body.key;
  assert.match(key, /^calfeed\.me\.[\w-]+\.[\w-]{20,}$/);
  assert.ok(!fs.readFileSync(path.join(dir, "calendar.json"), "utf8").includes(key.split(".")[3]), "only a hash of the key is kept");
  const send = (k, body, type = "application/json") => call(cal, "POST /api/calendar/feed", req(body, { user: null, raw: true, headers: { authorization: k && `Bearer ${k}`, "content-type": type } }));
  const events = JSON.stringify({ events: [{ id: "rent", title: "Rent", start: day(3), notes: "1,200" }, { id: "gym", title: "Gym", start: new Date(Date.now() + 86400_000).toISOString(), end: new Date(Date.now() + 90000_000).toISOString() }, { title: "" }] });
  assert.equal((await send(null, events)).status, 401);
  assert.equal((await send(key.replace(/.$/, (c) => (c === "a" ? "b" : "a")), events)).status, 401);
  assert.equal((await send(key.replace(".me.", ".someone.") , events)).status, 401);
  const ok = await send(key, events);
  assert.deepEqual(ok.body, { ok: true, events: 2, skipped: 1 });
  let r = await call(cal, "GET /api/calendar/events", req(null), range);
  assert.deepEqual(r.body.events.map((e) => e.title).sort(), ["Gym", "Rent"]);
  assert.equal(r.body.sources[0].received > 0, true);
  assert.equal((await send(key, "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:z\r\nDTSTART;VALUE=DATE:" + day(1).replace(/-/g, "") + "\r\nSUMMARY:Payday\r\nEND:VEVENT\r\nEND:VCALENDAR", "text/calendar")).status, 200);
  r = await call(cal, "GET /api/calendar/events", req(null), range);
  assert.deepEqual(r.body.events.map((e) => e.title), ["Payday"], "what was sent before is replaced");
  const fresh = await call(cal, "POST /api/calendar/sources/key", req(null), `?id=${add.body.source.id}`);
  assert.equal((await send(key, events)).status, 401);
  assert.equal((await send(fresh.body.key, events)).status, 200);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("CalDAV: new events are added without overwriting, changes and removals send the version they saw", async () => {
  const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
  const store = new Map(); // path → { etag, data }
  let n = 0;
  const s = await server((q, res, body) => {
    if (q.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    const have = store.get(q.url);
    if (q.method === "REPORT") {
      res.writeHead(207, { "content-type": "application/xml" });
      return res.end(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${[...store].map(([p, o]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${o.etag}</d:getetag><c:calendar-data>${o.data.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`);
    }
    if (q.method === "GET") { if (!have) { res.writeHead(404); return res.end(); } res.writeHead(200, { etag: have.etag }); return res.end(have.data); }
    if ((q.headers["if-none-match"] === "*" && have) || (q.headers["if-match"] && q.headers["if-match"] !== have?.etag)) { res.writeHead(412); return res.end(); }
    if (q.method === "PUT") { const etag = `"v${++n}"`; store.set(q.url, { etag, data: body }); res.writeHead(201, { etag }); return res.end(); }
    if (q.method === "DELETE") { store.delete(q.url); res.writeHead(204); return res.end(); }
    res.writeHead(405); res.end();
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "h", kind: "dav", name: "Home", color: 0, url: s.base + "/demo/home/", dav: { server: null, user: "demo", pass: "pw" } },
    { id: "l", kind: "ics", name: "Link", color: 1, url: s.base + "/x.ics" },
  ] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    const at = Date.now() + 86400_000;
    assert.equal((await call(cal, "POST /api/calendar/event", req({ src: "l", title: "x", at, end: at + 3600_000 }))).body.error, "read-only");
    assert.equal((await call(cal, "POST /api/calendar/event", req({ src: "h", title: "x", at, end: at - 1 }))).status, 400);
    const made = await call(cal, "POST /api/calendar/event", req({ src: "h", title: "Lunch, with Ana", where: "Café", at, end: at + 3600_000 }));
    assert.equal(made.status, 200);
    assert.equal(s.seen.at(-1).headers["if-none-match"], "*");
    let r = await call(cal, "GET /api/calendar/events", req(null), range);
    const ev = r.body.events.find((e) => e.src === "h");
    assert.deepEqual([ev.title, ev.where, ev.at], ["Lunch, with Ana", "Café", Math.floor(at / 1000) * 1000]);
    assert.ok(ev.ref.href.startsWith(s.base + "/demo/home/") && ev.ref.etag === '"v1"');
    // Changed elsewhere since it was read: refused
    const stale = { ...ev.ref, etag: '"v0"' };
    assert.equal((await call(cal, "PUT /api/calendar/event", req({ src: "h", ref: stale, title: "Late lunch", at, end: at + 3600_000 }))).body.error, "changed");
    // Not in this calendar's folder: refused
    assert.equal((await call(cal, "PUT /api/calendar/event", req({ src: "h", ref: { href: s.base + "/other/x.ics" }, title: "x", at, end: at }))).status, 400);
    assert.equal((await call(cal, "PUT /api/calendar/event", req({ src: "h", ref: ev.ref, title: "Late lunch", allDay: true, day: day(1), endDay: day(2) }))).status, 200);
    assert.equal(s.seen.at(-1).headers["if-match"], '"v1"');
    r = await call(cal, "GET /api/calendar/events", req(null), range + "&now");
    const changed = r.body.events.find((e) => e.src === "h");
    assert.deepEqual([changed.title, changed.allDay, changed.day, changed.where], ["Late lunch", true, day(1), "Café"]); // (what the change didn't say stays)
    assert.equal((await call(cal, "DELETE /api/calendar/event", req({ src: "h", ref: changed.ref }))).status, 200);
    assert.equal(s.seen.at(-1).headers["if-match"], '"v2"');
    assert.equal(store.size, 0);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("changing an event keeps what Calendar doesn't show", () => {
  const text = newIcs("u1", eventInput({ title: "Old", at: 0, end: 3600_000 })).replace("END:VEVENT", "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\nCATEGORIES:Work\r\nEND:VEVENT");
  const out = changeEvent(text, { scope: "all", e: eventInput({ title: "New; better", notes: "line one\nline two", allDay: true, day: "2027-01-02", endDay: "2027-01-03" }) }).text;
  const ev = parseIcs(out).events[0];
  assert.deepEqual([ev.uid, ev.title, ev.notes, ev.start.day], ["u1", "New; better", "line one\nline two", "2027-01-02"]);
  assert.match(out, /BEGIN:VALARM[\s\S]*TRIGGER:-PT10M[\s\S]*END:VALARM/);
  assert.match(out, /CATEGORIES:Work/);
  assert.match(out, /SEQUENCE:1/);
  assert.equal((out.match(/^SUMMARY/gm) ?? []).length, 1);
  // long lines are folded at 75 bytes without splitting a character
  const long = newIcs("u2", eventInput({ title: "é".repeat(80), at: 0, end: 0 }));
  assert.ok(long.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  assert.equal(parseIcs(long).events[0].title, "é".repeat(80));
  assert.equal(parseIcs(feedToIcs([{ title: "Bill", start: "2027-03-01" }])).events[0].start.day, "2027-03-01");
});

test("an event's place must be one .ics right inside its calendar's folder, and removing one needs its version", async () => {
  // removing reads the event first (one time of a series is taken out of its file; a whole event's file goes)
  const s = await server((q, res) => {
    if (q.method === "GET") { res.writeHead(200, { etag: '"v1"', "content-type": "text/calendar" }); res.end(newIcs("u1", eventInput({ title: "x", at: 0, end: 0 }))); return; }
    res.writeHead(204); res.end();
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "h", kind: "dav", name: "Home", color: 0, url: s.base + "/demo/home/", dav: { server: null, user: "demo", pass: "pw" } }] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const at = Date.now();
  const put = (href) => call(cal, "PUT /api/calendar/event", req({ src: "h", ref: { href, etag: '"v1"' }, title: "x", at, end: at }));
  const del = (ref) => call(cal, "DELETE /api/calendar/event", req({ src: "h", ref }));
  try {
    for (const href of [s.base + "/demo/home/", s.base + "/demo/home", s.base + "/demo/home/..%2fwork%2fx.ics", s.base + "/demo/home/..%2Fwork/x.ics",
      s.base + "/demo/home/%2e%2e/work/x.ics", s.base + "/demo/home/..%5cx.ics", s.base + "/demo/home/sub/x.ics", s.base + "/demo/home/x.txt", s.base + "/demo/home/x.ics?a=1"]) {
      assert.equal((await put(href)).status, 400, href);
      assert.equal((await del({ href, etag: '"v1"' })).status, 400, href);
    }
    assert.equal(s.seen.length, 0, "nothing was sent to the server");
    assert.equal((await del({ href: s.base + "/demo/home/x.ics" })).status, 400, "no version, no removal");
    assert.equal((await del({ href: s.base + "/demo/home/x%40y.ics", etag: '"v1"' })).status, 200);
    assert.deepEqual(s.seen.map((x) => x.method), ["GET", "DELETE"]);
    assert.equal(s.seen[1].headers["if-match"], '"v1"');
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an uploaded file is a calendar of its own: it shows, switches off, and removing it removes its events (R)", async () => {
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x1\r\nDTSTART;VALUE=DATE:20270312\r\nSUMMARY:Trip\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:x2\r\nDTSTART:20270315T100000Z\r\nDTEND:20270315T110000Z\r\nSUMMARY:Flight\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const look = async () => (await call(cal, "GET /api/calendar/events", req(null), `?from=${Date.UTC(2027, 2, 1)}&to=${Date.UTC(2027, 3, 1)}&tz=UTC`)).body;
  try {
    assert.equal((await call(cal, "POST /api/calendar/upload", req({ name: "x.txt", ics: "hello" }))).body.error, "not-calendar");
    const up = (await call(cal, "POST /api/calendar/upload", req({ name: "Spain trip.ics", ics }))).body;
    assert.deepEqual([up.count, up.source.name, up.source.kind, up.source.writable], [2, "Spain trip", "upload", false]);
    assert.deepEqual((await look()).events.map((e) => e.title).sort(), ["Flight", "Trip"]);
    await call(cal, "PATCH /api/calendar/sources", req({ hidden: true }), `?id=${up.source.id}`);
    assert.equal((await look()).events.length, 0, "switched off");
    await call(cal, "PATCH /api/calendar/sources", req({ hidden: false }), `?id=${up.source.id}`);
    assert.equal((await call(cal, "DELETE /api/calendar/sources", req(null), `?id=${up.source.id}`)).status, 200);
    const r = await look();
    assert.deepEqual([r.events.length, r.sources.length], [0, 0], "removed with its events");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the switches over the calendars hide them without changing each calendar's own switch (R)", async () => {
  const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
  const ev = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20270110T090000Z\r\nDTEND:20270110T100000Z\r\nSUMMARY:Standup\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const s = await server((q, res) => {
    if (q.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    res.writeHead(207, { "content-type": "application/xml" });
    res.end(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/demo/w/a.ics</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${ev}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`);
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "w", kind: "dav", name: "Work", color: 0, url: s.base + "/demo/w/", dav: { server: null, user: "demo", pass: "pw" } }] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const look = async () => (await call(cal, "GET /api/calendar/events", req(null), `?from=${Date.UTC(2027, 0, 1)}&to=${Date.UTC(2027, 1, 1)}&tz=UTC&wait=9000`)).body;
  const set = (b) => call(cal, "PUT /api/calendar/sources/off", req(b));
  try {
    assert.equal((await look()).events.length, 1);
    assert.deepEqual((await set({ kinds: ["dav", "nonsense"] })).body.off, { all: false, kinds: ["dav"] });
    let r = await look();
    assert.deepEqual([r.events.length, r.sources[0].hidden, r.off.kinds], [0, false, ["dav"]], "the kind off: hidden, the calendar's own switch still on");
    await set({ kinds: [], all: true });
    assert.equal((await look()).events.length, 0, "all off");
    await set({ all: false });
    r = await look();
    assert.deepEqual([r.events.length, r.off], [1, { all: false, kinds: [] }], "back as it was");
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a deleted repeating event is gone from the calendar at once, not 10 minutes later (R)", async () => {
  const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
  const files = new Map([["/demo/ev/sam.ics", "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:sam\r\nDTSTART:20250101T060000Z\r\nDTEND:20250101T063000Z\r\nRRULE:FREQ=YEARLY\r\nSUMMARY:Sam\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"]]);
  const ms = () => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${[...files].map(([p, d]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${d}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`;
  const s = await server((q, res) => {
    if (q.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    const f = files.get(q.url);
    if (q.method === "REPORT") { res.writeHead(207, { "content-type": "application/xml" }); return res.end(ms()); }
    if (q.method === "GET") { if (!f) { res.writeHead(404); return res.end(); } res.writeHead(200, { etag: '"1"', "content-type": "text/calendar" }); return res.end(f); }
    if (q.method === "DELETE") { files.delete(q.url); res.writeHead(204); return res.end(); }
    res.writeHead(405); res.end();
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "e", kind: "dav", name: "Events", color: 0, url: s.base + "/demo/ev/", dav: { server: null, user: "demo", pass: "pw" } }] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const look = async () => (await call(cal, "GET /api/calendar/events", req(null), `?from=${Date.UTC(2027, 0, 1)}&to=${Date.UTC(2027, 1, 1)}&tz=UTC&wait=9000`)).body.events;
  try {
    const [ev] = await look();
    assert.equal(ev?.title, "Sam");
    const d = await call(cal, "DELETE /api/calendar/event", req({ src: "e", ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: "all" }));
    assert.equal(d.status, 200);
    assert.deepEqual(await look(), [], "gone at once");
    // deleting it again: it isn't there, said as that
    const again = await call(cal, "DELETE /api/calendar/event", req({ src: "e", ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: "all" }));
    assert.deepEqual([again.status, again.body.error], [404, "not-found"]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a delete the calendar server refuses says so, with its answer, not that it isn't answering (R)", async () => {
  const s = await server((q, res) => {
    if (q.method === "GET") { res.writeHead(200, { etag: '"v1"', "content-type": "text/calendar" }); res.end(newIcs("u1", eventInput({ title: "x", at: 0, end: 0 }))); return; }
    res.writeHead(q.url.includes("gone") ? 404 : 405); res.end();
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "h", kind: "dav", name: "Home", color: 0, url: s.base + "/demo/home/", dav: { server: null, user: "demo", pass: "pw" } }] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const warn = console.warn; console.warn = () => {};
  try {
    const r = await call(cal, "DELETE /api/calendar/event", req({ src: "h", ref: { href: s.base + "/demo/home/x.ics", etag: '"v1"' } }));
    assert.deepEqual([r.status, r.body.error, r.body.status], [502, "refused", 405]);
    const g = await call(cal, "DELETE /api/calendar/event", req({ src: "h", ref: { href: s.base + "/demo/home/gone.ics", etag: '"v1"' } }));
    assert.deepEqual([g.status, g.body.error], [404, "not-found"]);
  } finally { console.warn = warn; s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a feed: what it sends is kept apart, and a change made while it sends isn't lost", async () => {
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const add = await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Bills" }));
  const other = await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Workouts" }));
  const { PassThrough } = await import("node:stream");
  const slow = Object.assign(new PassThrough(), { headers: { authorization: `Bearer ${add.body.key}`, "content-type": "application/json" }, user: null });
  const sending = call(cal, "POST /api/calendar/feed", slow);
  slow.write('{"events":[{"title":"Rent","start":"' + day(2) + '"');
  // Meanwhile the person renames the other calendar and hides this one
  await call(cal, "PATCH /api/calendar/sources", req({ name: "Runs" }), `?id=${other.body.source.id}`);
  await call(cal, "PATCH /api/calendar/sources", req({ hidden: true }), `?id=${add.body.source.id}`);
  slow.end("}]}");
  assert.deepEqual((await sending).body, { ok: true, events: 1 });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"));
  assert.deepEqual(saved.sources.map((s) => [s.name, s.hidden]), [["Bills", true], ["Runs", false]]);
  assert.ok(saved.sources[0].feed.at > 0 && !("ics" in saved.sources[0].feed), "the events aren't in calendar.json");
  assert.match(fs.readFileSync(path.join(dir, "calendar-feeds", `me.${add.body.source.id}.ics`), "utf8"), /SUMMARY:Rent/);
  const r = await call(cal, "GET /api/calendar/events", req(null), range);
  assert.deepEqual(r.body.events.map((e) => e.title), [], "hidden");
  const only = await cal.events("me", Date.now() - 86400_000, Date.now() + 20 * 86400_000, { only: [add.body.source.id] });
  assert.deepEqual(only.events.map((e) => e.title), ["Rent"]);
  // Removed while sending: refused, and nothing comes back
  const late = Object.assign(new PassThrough(), { headers: slow.headers, user: null });
  const sending2 = call(cal, "POST /api/calendar/feed", late);
  await call(cal, "DELETE /api/calendar/sources", req(null), `?id=${add.body.source.id}`);
  late.end('{"events":[]}');
  assert.equal((await sending2).status, 401);
  assert.ok(!fs.existsSync(path.join(dir, "calendar-feeds", `me.${add.body.source.id}.ics`)));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8")).sources.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a calendar.json that can't be read is moved aside, never written over", async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), '{"sources": [ {"id": "a", "kind": "ics"');
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Bills" }));
  const aside = fs.readdirSync(dir).filter((f) => f.startsWith("calendar.json.broken-"));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, aside[0]), "utf8"), '{"sources": [ {"id": "a", "kind": "ics"');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("on a day the clocks change, events sit at their own hour and new times are built in local time", async () => {
  const was = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const { layoutDay, minutesOf, atTime, fromKey } = await import("../src/lib/calendar.js");
    const d = fromKey("2027-03-28"); // 02:00 → 03:00
    const ten = new Date(2027, 2, 28, 10, 0).getTime();
    assert.equal(minutesOf(ten), 600);
    const [it] = layoutDay([{ at: ten, end: new Date(2027, 2, 28, 11, 30).getTime() }], d);
    assert.deepEqual([it.top, it.height], [600, 90]);
    const [late] = layoutDay([{ at: new Date(2027, 2, 28, 23, 0).getTime(), end: fromKey("2027-03-29") + 3600_000 }], d);
    assert.deepEqual([late.top, late.height], [1380, 60], "runs to the end of the day");
    assert.equal(atTime("2027-03-28", "10:00"), ten);
    assert.equal(new Date(atTime("2027-10-31", "09:30")).getHours(), 9, "the day the clocks go back too");
  } finally { process.env.TZ = was ?? ""; if (was == null) delete process.env.TZ; }
});

// ---- Reading: each calendar on its own, kept, and why one can't be read ----
const DAYMS = 86400_000;
function withSources(sources) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources }));
  return dir;
}
const ICS = (title) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${title}\r\nDTSTART:${new Date(Date.now() + 3600_000).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "")}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("a calendar that can't be read says why: sign-in, not found, free/busy, not a calendar, too slow", async () => {
  const s = await server((q, res) => {
    if (q.url === "/ok.ics") return res.end(ICS("Fine"));
    if (q.url === "/fb.ics") return res.end("BEGIN:VCALENDAR\r\nBEGIN:VFREEBUSY\r\nFREEBUSY:20261201T100000Z/20261201T110000Z\r\nEND:VFREEBUSY\r\nEND:VCALENDAR\r\n");
    if (q.url === "/page") return res.end("<html>Sign in</html>");
    if (q.url === "/slow.ics") return setTimeout(() => res.end(ICS("Late")), 600);
    if (q.url === "/gone.ics") { res.writeHead(404); return res.end(); }
    if (q.url === "/err.ics") { res.writeHead(503); return res.end(); }
    res.writeHead(401, { "www-authenticate": "Basic" }); res.end();
  });
  const k = (id, url) => ({ id, kind: "ics", name: id, color: 0, url: s.base + url });
  const dir = withSources([k("ok", "/ok.ics"), k("lock", "/demo/cal/"), k("gone", "/gone.ics"), k("fb", "/fb.ics"), k("page", "/page"), k("slow", "/slow.ics"), k("err", "/err.ics")]);
  const cal = createCalendar(dir, { dockerHost: "", lookup, sourceMs: 300 });
  try {
    let r = await cal.events("me", Date.now() - DAYMS, Date.now() + 5 * DAYMS);
    assert.deepEqual(r.events.map((e) => e.title), ["Fine"]);
    // a refusal is told at once; too slow or the server's own trouble only when it happens again (R: no false alarms)
    assert.deepEqual(Object.fromEntries(r.failed.map((f) => [f.id, f.error])), { lock: "login", gone: "not-found", fb: "freebusy", page: "not-calendar" });
    assert.deepEqual(r.pending.sort(), ["err", "slow"]);
    r = await cal.events("me", Date.now() - DAYMS, Date.now() + 5 * DAYMS);
    assert.deepEqual(Object.fromEntries(r.failed.map((f) => [f.id, f.error])), { lock: "login", gone: "not-found", fb: "freebusy", page: "not-calendar", slow: "timeout", err: "server-error" });
    // the calendars sheet gets the same reasons
    const list = await call(cal, "GET /api/calendar/sources", req(null));
    assert.equal(list.body.sources.find((x) => x.id === "fb").problem, "freebusy");
    assert.equal(list.body.sources.find((x) => x.id === "ok").problem, undefined);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a slow calendar doesn't hold up the others: it comes as pending, then shows; what was read shows at once while it is read again", async () => {
  let slowAsks = 0, answerSlow; // (it answers when told to)
  const s = await server((q, res) => {
    if (q.url === "/fast.ics") return res.end(ICS("Fast"));
    slowAsks++; answerSlow = () => res.end(ICS("Slow"));
  });
  const dir = withSources([{ id: "f", kind: "ics", name: "Fast", color: 0, url: s.base + "/fast.ics" }, { id: "s", kind: "ics", name: "Slow", color: 1, url: s.base + "/slow.ics" }]);
  const cal = createCalendar(dir, { dockerHost: "", lookup, sourceMs: 2000 });
  const q = `?from=${Date.now() - DAYMS}&to=${Date.now() + 5 * DAYMS}`;
  try {
    const first = await call(cal, "GET /api/calendar/events", req(null), q + "&wait=500");
    assert.deepEqual(first.body.events.map((e) => e.title), ["Fast"]);
    assert.deepEqual(first.body.pending, ["s"]);
    answerSlow();
    const second = await call(cal, "GET /api/calendar/events", req(null), q + "&wait=3000");
    assert.deepEqual(second.body.events.map((e) => e.title).sort(), ["Fast", "Slow"]);
    assert.deepEqual(second.body.pending, []);
    assert.equal(slowAsks, 1); // the second look waited for the same ask
    // ?now reads again; with a slow server and no wait, what was kept shows at once
    const again = await call(cal, "GET /api/calendar/events", req(null), q + "&now&wait=0");
    assert.deepEqual(again.body.events.map((e) => e.title).sort(), ["Fast", "Slow"]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Refresh (?now) waits for the new copy: a calendar still being read again is pending until it is in, also one already being read", async () => {
  let title = "Old", wait = 0, asks = 0;
  const s = await server((q, res) => { asks++; const t = title; setTimeout(() => res.end(ICS(t)), wait); });
  const dir = withSources([{ id: "g", kind: "ics", name: "Google", color: 0, url: s.base + "/g.ics" }]);
  const cal = createCalendar(dir, { dockerHost: "", lookup, sourceMs: 3000 });
  const q = `?from=${Date.now() - DAYMS}&to=${Date.now() + 5 * DAYMS}`;
  const titles = (r) => r.body.events.map((e) => e.title);
  try {
    assert.deepEqual(titles(await call(cal, "GET /api/calendar/events", req(null), q)), ["Old"]);
    title = "New"; wait = 300;
    await new Promise((r) => setTimeout(r, 10_050)); // past the 10 seconds between reads asked for
    // the event added in Google: the first look shows what was kept and says the calendar is still coming...
    const first = await call(cal, "GET /api/calendar/events", req(null), q + "&now&wait=50");
    assert.deepEqual(titles(first), ["Old"]);
    assert.deepEqual(first.body.pending, ["g"]);
    // ...and the next look (no ?now, as the app asks again) waits for it
    const second = await call(cal, "GET /api/calendar/events", req(null), q + "&wait=3000");
    assert.deepEqual(titles(second), ["New"]);
    assert.deepEqual(second.body.pending, []);
    assert.equal(asks, 2);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("once the kept copy expires, a plain look (opening, coming back, the 2-minute look) waits for the new copy too", async () => {
  let title = "Old", wait = 0, asks = 0;
  const s = await server((q, res) => { asks++; const t = title; setTimeout(() => res.end(ICS(t)), wait); });
  const dir = withSources([{ id: "g", kind: "ics", name: "Google", color: 0, url: s.base + "/g.ics" }]);
  const cal = createCalendar(dir, { dockerHost: "", lookup, sourceMs: 3000, linkMs: 200 });
  const q = `?from=${Date.now() - DAYMS}&to=${Date.now() + 5 * DAYMS}`;
  const titles = (r) => r.body.events.map((e) => e.title);
  try {
    assert.deepEqual(titles(await call(cal, "GET /api/calendar/events", req(null), q)), ["Old"]);
    title = "New"; wait = 300;
    await new Promise((r) => setTimeout(r, 250)); // the kept copy has expired
    // the app's first ask: what was kept shows at once, and the calendar is listed as still coming...
    const first = await call(cal, "GET /api/calendar/events", req(null), q + "&wait=50");
    assert.deepEqual(titles(first), ["Old"]);
    assert.deepEqual(first.body.pending, ["g"]);
    // ...so the app asks again at once, and that look waits for the new copy
    const second = await call(cal, "GET /api/calendar/events", req(null), q + "&wait=3000");
    assert.deepEqual(titles(second), ["New"]);
    assert.deepEqual(second.body.pending, []);
    assert.equal(asks, 2);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Priore tasks: read with the API key, by due date, done ones too (with when), a wrong key reads as a sign-in problem", async () => {
  const due = Math.floor(Date.now() / 1000) + 2 * 86400;
  const s = await server((q, res) => {
    if (q.headers.authorization !== "Bearer fcs_good") { res.writeHead(401); return res.end(); }
    res.writeHead(200, { "content-type": "application/json" });
    const done = new URL(q.url, "http://x").searchParams.get("completed") === "true";
    res.end(JSON.stringify({ data: done ? [{ id: 9, title: "Call the bank", due_date: due, is_done: true, completed_at: due - 3600 }]
      : [{ id: 7, title: "Pay the plumber", due_date: due, project_name: "Home", is_done: false, url: "https://priore.app/t/7" }, { id: 8, title: "No date", due_date: null }] }));
  });
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    assert.equal((await call(cal, "POST /api/calendar/sources", req({ kind: "focus", url: s.base }))).body.error, "key");
    const add = await call(cal, "POST /api/calendar/sources", req({ kind: "focus", url: s.base, key: "fcs_good" }));
    assert.equal(add.body.source.name, "Priore tasks");
    assert.equal(add.body.source.hasKey, true);
    const r = await call(cal, "GET /api/calendar/events", req(null), range);
    assert.deepEqual(r.body.events.map((e) => [e.title, e.task, e.allDay, e.at, e.where, e.link, e.done, e.doneAt]).sort(),
      [["Call the bank", true, true, due * 1000, null, null, true, (due - 3600) * 1000], ["Pay the plumber", true, true, due * 1000, "Home", "https://priore.app/t/7", false, null]]);
    const asked = s.seen.map((x) => new URL(x.url, s.base)).filter((u) => u.pathname === "/api/v1/tasks");
    assert.deepEqual(asked.map((u) => u.searchParams.get("completed")).sort(), ["false", "true"]);
    await call(cal, "PATCH /api/calendar/sources", req({ key: "fcs_bad" }), `?id=${add.body.source.id}`);
    const bad = await call(cal, "GET /api/calendar/events", req(null), range);
    assert.deepEqual(bad.body.failed.map((f) => f.error), ["key"]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Priore done tasks by when they were done: every task done in the range, at that time, newest changed first", async () => {
  const now = Math.floor(Date.now() / 1000), long = now - 40 * 86400;
  const s = await server((q, res) => {
    const u = new URL(q.url, "http://x"), p = u.searchParams;
    res.writeHead(200, { "content-type": "application/json" });
    if (u.pathname !== "/api/v1/tasks") return res.end(JSON.stringify({ data: [] }));
    if (p.get("completed") === "false") return res.end(JSON.stringify({ data: [{ id: 1, title: "Open", due_date: now + 86400 }] }));
    // done, newest changed first: one done an hour ago though due long ago, one done 40 days ago (out of the range)
    assert.equal(p.get("sort"), "updated_at"); assert.equal(p.get("dir"), "desc");
    res.end(JSON.stringify({ data: [{ id: 2, title: "Done late", due_date: long, is_done: true, completed_at: now - 3600, updated_at: now - 3600 },
      { id: 3, title: "Done long ago", due_date: long, is_done: true, completed_at: long, updated_at: long }] }));
  });
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    await call(cal, "POST /api/calendar/sources", req({ kind: "focus", url: s.base, key: "k" }));
    const r = await call(cal, "GET /api/calendar/events", req(null), range + "&tz=UTC&done=at");
    assert.deepEqual(r.body.events.map((e) => [e.title, e.allDay, e.done ?? false, e.at]).sort(),
      [["Done late", false, true, (now - 3600) * 1000], ["Open", true, false, (now + 86400) * 1000]]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Priore tasks come with their day, in the person's time zone, and midnight UTC stays its own day", async () => {
  const base = (Math.floor(Date.now() / 86400_000) + 3) * 86400; // midnight UTC, 3 days on (seconds)
  const s = await server((q, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: 1, title: "UTC", due_date: base }, { id: 2, title: "Late", due_date: base + 22 * 3600 }] }));
  });
  const dir = tmp();
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    await call(cal, "POST /api/calendar/sources", req({ kind: "focus", url: s.base, key: "k" }));
    const r = await call(cal, "GET /api/calendar/events", req(null), range + "&tz=Asia/Tokyo");
    const d = new Date(base * 1000).toISOString().slice(0, 10), next = new Date((base + 86400) * 1000).toISOString().slice(0, 10);
    assert.deepEqual(r.body.events.map((e) => [e.title, e.day]), [["UTC", d], ["Late", next]]);
    assert.equal(r.body.events[1].endDay, new Date((base + 2 * 86400) * 1000).toISOString().slice(0, 10));
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("adding a calendar that waits on its server doesn't undo a change made meanwhile", async () => {
  const dir = tmp();
  let open;
  const waiting = new Promise((r) => (open = r));
  const keys = { resolve: () => null, remember: () => {}, whose: async () => { await waiting; return { account: "Team" }; } };
  const cal = createCalendar(dir, { dockerHost: "", lookup, keys, isAdmin: () => true });
  await call(cal, "GET /api/calendar/sources", req(null), "?tz=UTC");
  const slow = call(cal, "POST /api/calendar/sources", req({ kind: "focus", url: "https://tasks.example.com", key: "k1" }));
  await call(cal, "POST /api/calendar/sources", req({ kind: "feed", name: "Gym" }));
  open();
  assert.equal((await slow).status, 200);
  const r = await call(cal, "GET /api/calendar/sources", req(null), "?tz=UTC");
  assert.deepEqual(r.body.sources.map((s) => s.name).sort(), ["Gym", "Priore · Team"]);
});

// Moving an event to another calendar with a change (R: from Work to Appointment): put in the new one first, then taken
// out of the old one; never in both, never in neither.
test("CalDAV: a change can move an event to another calendar, safely", async () => {
  const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
  const store = new Map();
  let n = 0, failDelete = false, failPutIn = null;
  const s = await server((q, res, body) => {
    if (q.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    const have = store.get(q.url);
    if (q.method === "REPORT") {
      res.writeHead(207, { "content-type": "application/xml" });
      return res.end(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${[...store].filter(([p]) => p.startsWith(q.url)).map(([p, o]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${o.etag}</d:getetag><c:calendar-data>${o.data.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`);
    }
    if (q.method === "GET") { if (!have) { res.writeHead(404); return res.end(); } res.writeHead(200, { etag: have.etag }); return res.end(have.data); }
    if ((q.headers["if-none-match"] === "*" && have) || (q.headers["if-match"] && q.headers["if-match"] !== have?.etag)) { res.writeHead(412); return res.end(); }
    if (q.method === "PUT") { if (failPutIn && q.url.startsWith(failPutIn)) { res.writeHead(403); return res.end(); } const etag = `"v${++n}"`; store.set(q.url, { etag, data: body }); res.writeHead(201, { etag }); return res.end(); }
    if (q.method === "DELETE") { if (failDelete && q.url.startsWith("/demo/work/")) { res.writeHead(500); return res.end(); } store.delete(q.url); res.writeHead(204); return res.end(); }
    res.writeHead(405); res.end();
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "w", kind: "dav", name: "Work", color: 0, url: s.base + "/demo/work/", dav: { server: null, user: "demo", pass: "pw" } },
    { id: "a", kind: "dav", name: "Appointment", color: 2, url: s.base + "/demo/appt/", dav: { server: null, user: "demo", pass: "pw" } },
    { id: "l", kind: "ics", name: "Link", color: 1, url: s.base + "/x.ics" },
  ] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  const inCal = (p) => [...store.keys()].filter((k) => k.startsWith(p));
  try {
    const at = Date.now() + 86400_000;
    assert.equal((await call(cal, "POST /api/calendar/event", req({ src: "w", title: "Hair", at, end: at + 3600_000, repeat: "weekly" }))).status, 200);
    let ev = (await call(cal, "GET /api/calendar/events", req(null), range + "&now")).body.events.find((e) => e.src === "w");
    // to a calendar that can't be written to: refused, nothing changed
    assert.equal((await call(cal, "PUT /api/calendar/event", req({ src: "w", to: "l", ref: ev.ref, uid: ev.uid, title: "Hair", at, end: at + 3600_000 }))).body.error, "read-only");
    // the new calendar refuses it: the old copy stays, untouched
    failPutIn = "/demo/appt/";
    assert.notEqual((await call(cal, "PUT /api/calendar/event", req({ src: "w", to: "a", ref: ev.ref, uid: ev.uid, title: "Hair", at, end: at + 3600_000 }))).status, 200);
    assert.deepEqual([inCal("/demo/work/").length, inCal("/demo/appt/").length], [1, 0]);
    failPutIn = null;
    // the old one won't let it go: the new copy is taken back
    failDelete = true;
    assert.notEqual((await call(cal, "PUT /api/calendar/event", req({ src: "w", to: "a", ref: ev.ref, uid: ev.uid, title: "Hair", at, end: at + 3600_000 }))).status, 200);
    assert.deepEqual([inCal("/demo/work/").length, inCal("/demo/appt/").length], [1, 0]);
    failDelete = false;
    // moved, with its change, and still repeating
    const r = await call(cal, "PUT /api/calendar/event", req({ src: "w", to: "a", ref: ev.ref, uid: ev.uid, title: "Hair appointment", where: "The mall", at, end: at + 3600_000 }));
    assert.deepEqual([r.status, r.body.moved], [200, "a"]);
    assert.deepEqual([inCal("/demo/work/").length, inCal("/demo/appt/").length], [0, 1]);
    const evs = (await call(cal, "GET /api/calendar/events", req(null), range + "&now")).body.events;
    assert.equal(evs.filter((e) => e.src === "w").length, 0);
    ev = evs.find((e) => e.src === "a");
    assert.deepEqual([ev.title, ev.where, ev.rep, ev.uid], ["Hair appointment", "The mall", true, ev.uid]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CalDAV: a repeating event shows every year even when the server leaves it out of later years (R's Radicale)", async () => {
  const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
  const bday = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:bd\r\nDTSTART;VALUE=DATE:20250417\r\nDTEND;VALUE=DATE:20250418\r\nRRULE:FREQ=YEARLY\r\nSUMMARY:Happy birthday!\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const one = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20270510T090000Z\r\nDTEND:20270510T100000Z\r\nSUMMARY:Once\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const ms = (rows) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${rows.map(([p, d]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${d.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`;
  const s = await server((q, res, body) => {
    if (q.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    if (q.method !== "REPORT") { res.writeHead(405); return res.end(); }
    res.writeHead(207, { "content-type": "application/xml" });
    // the server's own repeats: the birthday only in 2025; asked for the repeating ones, it gives them
    if (/prop-filter name="RRULE"/.test(body)) return res.end(ms([["/demo/bd/bd.ics", bday]]));
    const start = /start="(\d{4})/.exec(body)?.[1];
    // read whole: too big (as a big calendar can be), so read by stretches of time, where the server leaves repeats out
    if (!start) return res.end("x".repeat(3_100_000));
    return res.end(ms([...(start === "2025" ? [["/demo/bd/bd.ics", bday]] : []), ...(start === "2027" ? [["/demo/bd/x.ics", one]] : [])]));
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "b", kind: "dav", name: "Birthdays", color: 0, url: s.base + "/demo/bd/", dav: { server: null, user: "demo", pass: "pw" } },
  ] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    for (const [y, want] of [[2025, ["Happy birthday!"]], [2027, ["Happy birthday!", "Once"]], [2031, ["Happy birthday!"]]]) {
      const q = `?from=${Date.UTC(y, 3, 1)}&to=${Date.UTC(y, 5, 1)}&tz=UTC&now`;
      const evs = (await call(cal, "GET /api/calendar/events", req(null), q)).body.events;
      assert.deepEqual(evs.map((e) => e.title).sort(), want.sort(), `in ${y}`);
      const b = evs.find((e) => e.title === "Happy birthday!");
      assert.equal(b.day, `${y}-04-17`);
      assert.ok(b.ref?.href.endsWith("/demo/bd/bd.ics"), "it can still be changed");
    }
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("one faulty event is left out: the rest of its calendar shows, and the calendars list says how many are missing", async () => {
  const D = day(2).replace(/-/g, "");
  const one = (uid, more) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${D}\r\nSUMMARY:${uid}\r\n${more}END:VEVENT\r\nEND:VCALENDAR\r\n`;
  const good = one("good", ""), bad = one("bad", "DURATION:P99999999999W\r\n");
  const s = await server((q, res) => {
    if (q.method !== "REPORT") { res.writeHead(200, { "content-type": "text/calendar" }); return res.end(good + bad); }
    res.writeHead(207); res.end(`<multistatus>${[good, bad].map((x, i) => `<response><href>/c/${i}.ics</href><propstat><prop><calendar-data>${x}</calendar-data></prop></propstat></response>`).join("")}</multistatus>`);
  });
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [{ id: "link", kind: "ics", name: "Link", color: 9, url: `${s.base}/a.ics` },
    { id: "dav", kind: "dav", name: "Dav", color: 9, url: `${s.base}/c/`, dav: { address: s.base + "/", user: null, pass: null } }] }));
  const cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    const r = await call(cal, "GET /api/calendar/events", req(null), range);
    assert.deepEqual(r.body.failed, []);
    assert.deepEqual(r.body.events.map((e) => [e.src, e.title]).sort(), [["dav", "good"], ["link", "good"]]);
    const { sources } = (await call(cal, "GET /api/calendar/sources", req(null))).body;
    assert.deepEqual(sources.map((x) => [x.problem, x.skipped]), [[undefined, 1], [undefined, 1]]);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an event with a day or time no calendar has is refused; in a feed, only that one is left out", () => {
  assert.equal(eventInput({ title: "x", allDay: true, day: "2026-99-99", endDay: "2026-99-99z" }), null);
  assert.equal(eventInput({ title: "x", allDay: true, day: "2026-98-01", endDay: "2026-99-01" }), null);
  assert.equal(eventInput({ title: "x", at: 1e300, end: 1e300 }), null);
  const text = feedToIcs([{ title: "Bad", start: "2026-99-99" }, { title: "Far", start: "+020000-01-01T00:00:00Z" }, { title: "Good", start: "2026-12-10" }]);
  assert.deepEqual(parseIcs(text).events.map((e) => e.title), ["Good"]);
});

test("a feed's texts can't add a field to its events, nor can a guest's address or a link", () => {
  const x = "a\rATTENDEE:mailto:x@example.com";
  const [e] = parseIcs(feedToIcs([{ id: x, title: x, where: x, notes: x, start: "2026-12-10" }])).events;
  assert.deepEqual([e.title, e.where, e.notes, e.guests], [x, x, x].map((t) => t.replace("\r", "\n")).concat(undefined));
  for (const c of ["\r", "\n", "\0", "\x85", "\u2028"]) {
    assert.equal(eventInput({ title: "x", at: 0, end: 0, guests: [{ email: `a${c}b@example.com` }] }), null);
    assert.equal(eventInput({ title: "x", at: 0, end: 0, url: `https://example.com/${c}b` }), null);
  }
});

test("a very long title, place or UID isn't sent whole for every time of a series", async () => {
  const long = "a".repeat(300_000);
  const s = await server((q, res) => { res.writeHead(200); res.end(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${long}\r\nDTSTART;VALUE=DATE:${day(0).replace(/-/g, "")}\r\nRRULE:FREQ=DAILY\r\nSUMMARY:${long}\r\nLOCATION:${long}\r\nEND:VEVENT\r\nEND:VCALENDAR`); });
  const dir = tmp(), cal = createCalendar(dir, { dockerHost: "", lookup });
  try {
    await call(cal, "POST /api/calendar/sources", req({ kind: "ics", name: "Long", url: s.base + "/f.ics" }));
    const { events } = (await call(cal, "GET /api/calendar/events", req(null), range)).body;
    assert.ok(events.length >= 20);
    assert.ok(JSON.stringify(events).length < 1_000_000);
  } finally { s.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
