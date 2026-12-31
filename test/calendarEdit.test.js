// Changing, moving and deleting events on a calendar server that can fail at any step: nothing may be lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createCalendar } from "../server/calendar.js";
import { parseIcs, upcoming } from "../server/ics.js";
import "vue"; // (before the stand-ins below: it looks at the page as it loads)

// (what the app's own code asks of a page)
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, documentElement: { classList: { toggle() {} } } };
globalThis.window ??= globalThis;
globalThis.location ??= { origin: "http://x", hash: "", pathname: "/" };
const { shiftEvent } = await import("../src/lib/calendarMove.js");

const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
const DAY = 86400_000, at = (Math.floor(Date.now() / DAY) + 1) * DAY + 9 * 3600_000, HOUR = 3600_000;
const st = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const file = (...ls) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...ls, "END:VCALENDAR", ""].join("\r\n");
const event = (...more) => file("BEGIN:VEVENT", "UID:x", `DTSTART:${st(at)}`, `DTEND:${st(at + HOUR)}`, "SUMMARY:Ev", "X-KEEP:1", ...more, "END:VEVENT");

// A calendar server with two calendars, and Calendar in front of it. fail(method, path): how a request goes wrong:
// "cut" (nothing done, no answer), "done" (done, no answer), a number (that answer, nothing done), or
// ["done", number] (done, with that answer).
async function world(t, first = event()) {
  const store = new Map([["/w/x.ics", { etag: '"1"', data: first }]]), log = [], w = { store, log, fail: () => null, mark: (e) => e };
  let n = 1;
  const srv = http.createServer((q, res) => {
    let body = "";
    q.on("data", (d) => (body += d)); q.on("end", () => {
      log.push(`${q.method} ${q.url}`);
      const say = (code, head = {}, text = "") => { res.writeHead(code, head); res.end(text); };
      if (q.method === "REPORT") return say(207, {}, `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${[...store].filter(([p]) => p.startsWith(q.url)).map(([p, o]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${o.etag.replace(/"/g, "&quot;")}</d:getetag><c:calendar-data>${o.data.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`);
      const how = w.fail(q.method, q.url), done = Array.isArray(how) || how === "done", have = store.get(q.url);
      if (how === "cut") return res.destroy();
      if (typeof how === "number") return say(how);
      let code = 405, head = {}, text = "";
      const im = q.headers["if-match"];
      if (q.method === "GET") { if (have) { code = 200; head = { etag: w.mark(have.etag) }; text = have.data; } else code = 404; }
      else if ((q.headers["if-none-match"] === "*" && have) || (im && have && im !== have.etag)) code = 412;
      else if (q.method === "PUT") { store.set(q.url, { etag: `"${++n}"`, data: body }); code = 201; }
      else if (q.method === "DELETE") { code = have ? 204 : 404; store.delete(q.url); }
      if (how === "done") return res.destroy();
      say(done ? how[1] : code, head, text);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-edit-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: ["w", "a"].map((id) => ({ id, kind: "dav", name: id, color: 0, url: `${base}/${id}/`, dav: { server: null, user: "u", pass: "p" } })) }));
  const routes = createCalendar(dir, { dockerHost: "", lookup });
  w.call = async (method, body, p = "event", query = "") => {
    let out;
    const req = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers: {}, user: { id: "me", admin: true } });
    await routes[`${method} /api/calendar/${p}`](req, {}, new URL("http://x/" + query), (res, status, b) => (out = { status, body: b }));
    return out;
  };
  w.list = async () => (await w.call("GET", null, "events", `?from=${at - 2 * DAY}&to=${at + 20 * DAY}&tz=UTC&now`)).body.events;
  // what the server itself holds: [calendar, hours from the first time, name]
  w.times = () => [...store].flatMap(([p, o]) => upcoming(parseIcs(o.data).events, at - 2 * DAY, at + 20 * DAY).map((e) => [p[1], (e.at - at) / HOUR, e.title])).sort((x, y) => x[1] - y[1]);
  // a change as the screens send it: every text as it is shown
  w.edit = (e, more) => w.call("PUT", { src: e.src, ref: e.ref, uid: e.uid, rid: e.rid, scope: "all", repeat: "keep", tz: "UTC", title: e.title, where: e.where ?? "", notes: e.notes ?? "", allDay: false, at: e.at, end: e.end, ...more });
  const warn = console.warn; console.warn = () => {};
  t.after(() => { console.warn = warn; srv.closeAllConnections(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return w;
}

test("a move that fails at any step leaves the event in at least one calendar, and moving again makes no second copy", async (t) => {
  const kinds = ["cut", "done", 403, 404, 500, 502, 504, ["done", 502], ["done", 500]], steps = [["PUT", "/a/"], ["GET", "/a/"], ["DELETE", "/w/"], ["GET", "/w/"], ["DELETE", "/a/"]];
  // each step going wrong once or every time, alone and with each later step going wrong too
  const plans = [];
  for (const [i, s] of steps.entries()) for (const k of kinds) for (const once of [true, false]) {
    plans.push([[s, k, once]]);
    for (const s2 of steps.slice(i + 1)) for (const k2 of ["cut", "done", 403, 502]) plans.push([[s, k, once], [s2, k2, false]]);
  }
  const w = await world(t), [e] = await w.list();
  for (const plan of plans) {
    const name = JSON.stringify(plan);
    w.fail = () => null; w.store.clear(); w.store.set("/w/x.ics", { etag: '"1"', data: event() });
    const seen = plan.map(() => 0);
    let reads = 0; // (the read before a move is not one of its steps)
    w.fail = (m, p) => {
      if (m === "GET" && p.startsWith("/w/") && !reads++) return null;
      for (const [i, [[method, folder], kind, once]] of plan.entries()) if (m === method && p.startsWith(folder) && (!once || !seen[i]++)) return kind;
      return null;
    };
    const r = await w.edit(e, { to: "a", title: "Moved" });
    const where = [...w.store.keys()].map((k) => k[1]).sort().join("");
    assert.notEqual(where, "", `${name}: in neither calendar`);
    if (r.status === 200) assert.equal(where, "a", name);
    else assert.ok(r.body.at === "old" ? where.includes("w") : r.body.at === "both", `${name}: says ${JSON.stringify(r.body)}, is in ${where}`);
    w.fail = () => null;
    const again = await w.edit(e, { to: "a", title: "Moved" });
    const now = w.times();
    assert.deepEqual(now, [["a", 0, "Moved"]], `${name}: after moving again (${again.status})`);
  }
});

test("an event already in the other calendar is not written over", async (t) => {
  const w = await world(t), other = event("DESCRIPTION:another one").replace("SUMMARY:Ev", "SUMMARY:There");
  w.store.set("/a/x.ics", { etag: '"9"', data: other });
  const e = (await w.list()).find((x) => x.src === "w"), r = await w.edit(e, { to: "a" });
  assert.deepEqual([r.status, r.body.error, w.store.size, w.store.get("/a/x.ics").data], [409, "exists", 2, other]);
});

test("a repeating event moved from one of its later times keeps every time it has", async (t) => {
  const w = await world(t, event("RRULE:FREQ=DAILY;COUNT=10", `EXDATE:${st(at + 6 * DAY)}`, "END:VEVENT", "BEGIN:VEVENT", "UID:x", `RECURRENCE-ID:${st(at + 7 * DAY)}`, `DTSTART:${st(at + 7 * DAY + 3 * HOUR)}`, `DTEND:${st(at + 7 * DAY + 4 * HOUR)}`, "SUMMARY:Own"));
  const was = w.times();
  assert.equal(was.length, 9);
  assert.equal((await w.edit((await w.list())[4], { to: "a", repeat: "daily" })).status, 200);
  assert.deepEqual(w.times(), was.map(([, ...x]) => ["a", ...x]));
});

test("this and following on a server that fails: no time is lost, and trying again makes no second series", async (t) => {
  const w = await world(t, event("RRULE:FREQ=DAILY;COUNT=10")), list = await w.list();
  for (const [folder, kind] of [["x.ics", "cut"], ["x.ics", "done"], ["x.ics", 403], ["x.ics", 500], ["x.ics", ["done", 502]], ["other", "cut"], ["other", "done"], ["other", 403]]) for (const once of [true, false]) {
    const name = JSON.stringify([folder, kind, once]);
    w.fail = () => null; w.store.clear(); w.store.set("/w/x.ics", { etag: '"1"', data: event("RRULE:FREQ=DAILY;COUNT=10") });
    let n = 0;
    w.fail = (m, p) => (m === "PUT" && p.endsWith("x.ics") === (folder === "x.ics") && (!once || !n++) ? kind : null);
    const go = () => w.edit(list[4], { scope: "following", title: "New" }), r = await go();
    w.fail = () => null;
    const hours = new Set((w.times()).map((x) => x[1]));
    assert.equal(hours.size, 10, `${name}: ${r.status}`);
    if (r.status !== 200) await go();
    assert.deepEqual((w.times()).map((x) => x[2]), [..."1234"].map(() => "Ev").concat([..."123456"].map(() => "New")), `${name}: tried again`);
  }
});

test("a delete whose answer was lost is done, not reported as failed", async (t) => {
  const w = await world(t), [e] = await w.list();
  let n = 0;
  w.fail = (m) => (m === "DELETE" && !n++ ? "done" : null);
  assert.equal((await w.call("DELETE", { src: "w", ref: e.ref, uid: e.uid, scope: "all" })).status, 200);
  assert.equal(w.store.size, 0);
});

test("a proxy that marks versions its own way doesn't stop a change; a real change elsewhere still does", async (t) => {
  for (const mark of [(e) => `W/${e}`, (e) => e.replace(/"$/, '-gzip"'), (e) => `W/${e.replace(/"$/, '--gzip"')}`, (e) => e.replace(/"$/, ';br"')]) {
    const w = await world(t);
    w.mark = mark;
    let [e] = await w.list();
    assert.equal((await w.edit(e, { at: e.at + HOUR, end: e.end + HOUR })).status, 200, mark('"1"'));
    assert.equal((await w.edit(e, {})).body.error, "changed");
    assert.equal((await w.call("DELETE", { src: "w", ref: e.ref, uid: e.uid })).body.error, "changed");
    [e] = await w.list();
    assert.equal((await w.call("DELETE", { src: "w", ref: e.ref, uid: e.uid })).status, 200);
  }
});

test("a time changed on its own shows its own notes, and keeps them when it is dragged", async (t) => {
  const w = await world(t, event("DESCRIPTION:SERIES NOTES", "RRULE:FREQ=DAILY;COUNT=3", "END:VEVENT", "BEGIN:VEVENT", "UID:x", `RECURRENCE-ID:${st(at + DAY)}`, `DTSTART:${st(at + DAY)}`, `DTEND:${st(at + DAY + HOUR)}`, "SUMMARY:Ev", "DESCRIPTION:MY OWN NOTES"));
  const list = await w.list();
  assert.deepEqual(list.map((e) => e.notes), ["SERIES NOTES", "MY OWN NOTES", "SERIES NOTES"]);
  // dragged in the app itself (lib/calendarMove.js), its request answered by this server
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { const r = await w.call(o.method, JSON.parse(o.body)); return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } }); };
  try { await shiftEvent(list[1], 5, [{ id: "w", kind: "dav", writable: true }]); } finally { globalThis.fetch = real; }
  assert.deepEqual((await w.list()).map((e) => [(e.at - at) / DAY, e.notes]), [[0, "SERIES NOTES"], [2, "SERIES NOTES"], [6, "MY OWN NOTES"]]);
});

test("a long text stays whole through a drag and a move, and one that is too long to save is refused, not cut", async (t) => {
  const long = `DESCRIPTION:${"word ".repeat(1500)}THE-END`, place = `LOCATION:${"a".repeat(400)}`, w = await world(t, event(long, place));
  const has = () => { const f = [...w.store.values()].map((o) => o.data.replace(/\r\n /g, "").split("\r\n")); return f.length === 1 && f[0].includes(long) && f[0].includes(place) && f[0].includes("X-KEEP:1"); };
  let [e] = await w.list();
  assert.deepEqual([e.cut, e.notes.length, e.where.length], [["notes"], 4000, 400]);
  assert.equal((await w.edit(e, { at: e.at + HOUR, end: e.end + HOUR })).status, 200);
  assert.ok(has());
  [e] = await w.list();
  assert.equal((await w.edit(e, { to: "a", title: "New" })).status, 200);
  assert.ok(has());
  [e] = await w.list();
  assert.deepEqual((await w.edit(e, { notes: e.notes + "!" })).body, { error: "too-long" });
  assert.deepEqual((await w.edit(e, { notes: "short" })).body, { error: "too-long", status: 400 });
  assert.deepEqual((await w.call("POST", { src: "w", title: "x".repeat(4001), at, end: at })).body, { error: "too-long" });
  assert.ok(has());
});

test("a copy of an event with a long text has all of it; one that changed meanwhile isn't copied in part", async (t) => {
  const long = `DESCRIPTION:${"🎉 word ".repeat(1200)}THE-END`, w = await world(t, event(long, "RRULE:FREQ=DAILY;COUNT=3", "END:VEVENT", "BEGIN:VEVENT", "UID:x", `RECURRENCE-ID:${st(at + DAY)}`, `DTSTART:${st(at + DAY)}`, `DTEND:${st(at + DAY + HOUR)}`, "SUMMARY:Ev", long.replace("THE-END", "ITS-OWN-END")));
  const [e, own] = await w.list(), copy = (x, more) => w.call("POST", { src: "a", title: x.title, notes: x.notes, at: x.at, end: x.end, copy: { src: "w", ref: x.ref, uid: x.uid, rid: x.rid }, ...more });
  const made = (r) => store(w, r.body.uid);
  assert.ok(made(await copy(e)).includes(long));
  assert.ok(made(await copy(own)).includes(long.replace("THE-END", "ITS-OWN-END")));
  assert.deepEqual((await copy(e, { notes: "something else" })).body, { error: "changed" });
  assert.equal((await copy({ ...e, ref: { href: e.ref.href.replace("/w/", "/a/") } })).status, 409, "only from the calendar it says");
});
const store = (w, uid) => [...w.store.values()].map((o) => o.data.replace(/\r\n /g, "").split("\r\n")).find((l) => l.includes(`UID:${uid}`));
