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
const { shiftEvent } = await import("../src/lib/calendarMove.js"), { eventMaker } = await import("../src/lib/createEvent.js");

const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
const DAY = 86400_000, at = (Math.floor(Date.now() / DAY) + 1) * DAY + 9 * 3600_000, HOUR = 3600_000;
const st = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const file = (...ls) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...ls, "END:VCALENDAR", ""].join("\r\n");
const event = (...more) => file("BEGIN:VEVENT", "UID:x", `DTSTART:${st(at)}`, `DTEND:${st(at + HOUR)}`, "SUMMARY:Ev", "X-KEEP:1", ...more, "END:VEVENT");

// A calendar server with two calendars, and Calendar in front of it. fail(method, path): how a request goes wrong:
// "cut" (nothing done, no answer), "done" (done, no answer), a number (that answer, nothing done), or
// ["done", number] (done, with that answer). "page" for a number: a 200 with a web page, as something in between gives; "empty": a 200 with nothing.
// etags: "none" or "same" (every version has the same one). rewrite(text): how it writes down what it is sent.
// "down", "late", "locked": no connection, no answer in time, a saved password that can't be opened (direct only).
// direct: asked without a network in between, which is much quicker.
async function world(t, first = event(), direct = false) {
  const store = new Map([["/w/x.ics", { etag: '"1"', data: first }]]), log = [], w = { store, log, fail: () => null, mark: (e) => e };
  let n = 1;
  // What it answers: { code, head, text }, or null for none.
  const answer = (q, body) => {
      log.push(`${q.method} ${q.url}`);
      const say = (code, head = {}, text = "") => ({ code, head, text });
      if (q.method === "REPORT") return say(207, {}, `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${[...store].filter(([p]) => p.startsWith(q.url)).map(([p, o]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${o.etag.replace(/"/g, "&quot;")}</d:getetag><c:calendar-data>${o.data.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`);
      const how = w.fail(q.method, q.url), done = Array.isArray(how) || how === "done", have = store.get(q.url);
      if (how === "cut") return null;
      const reply = (code) => (code === "page" ? say(200, { "content-type": "text/html" }, "<html>Sign in to the network</html>") : say(code === "empty" ? 200 : code));
      if (typeof how === "number" || how === "page" || how === "empty") return reply(how);
      let code = 405, head = {}, text = "";
      const im = q.headers["if-match"];
      if (q.method === "GET") { if (have) { code = 200; head = { etag: w.mark(have.etag) }; text = have.data; } else code = 404; }
      else if ((q.headers["if-none-match"] === "*" && have) || (im && have && im !== have.etag)) code = 412;
      else if (q.method === "PUT") { store.set(q.url, { etag: `"${++n}"`, data: w.rewrite ? w.rewrite(body) : body }); code = 201; }
      else if (q.method === "DELETE") { code = have ? 204 : 404; store.delete(q.url); }
      if (how === "done") return null;
      if (done) return reply(how[1]);
      if (w.etags === "none") head = {}; else if (w.etags === "same" && head.etag) head = { etag: '"1"' };
      if (w.bare && q.method !== "GET" && code < 300) code = 200;
      return say(code, head, text);
  };
  const srv = http.createServer((q, res) => {
    let body = "";
    q.on("data", (d) => (body += d)); q.on("end", () => { const a = answer(q, body); if (!a) return res.destroy(); res.writeHead(a.code, a.head); res.end(a.text); });
  });
  const GONE = { down: { code: "ECONNREFUSED" }, late: {}, locked: { status: 401, login: true, reason: "locked" } };
  const request = async (url, o) => {
    const q = { method: o.method, url: new URL(url).pathname, headers: o.headers ?? {} }, how = w.fail(q.method, q.url);
    if (GONE[how]) throw Object.assign(new Error("didn't answer in time"), GONE[how]);
    const was = w.fail; w.fail = () => how; // (asked once)
    try { const a = answer(q, o.body ?? ""); if (!a) throw new Error("socket hang up"); return { status: a.code, url, headers: a.head, body: Buffer.from(a.text) }; } finally { w.fail = was; }
  };
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-edit-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: ["w", "a", "c"].map((id) => ({ id, kind: "dav", name: id, color: 0, url: `${base}/${id}/`, dav: { server: null, user: "u", pass: "p" } })) }));
  const routes = createCalendar(dir, { dockerHost: "", lookup, ...(direct ? { request } : {}) });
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
  w.edit = (e, more) => w.call("PUT", { form: w.form, src: e.src, ref: e.ref, uid: e.uid, rid: e.rid, scope: "all", repeat: "keep", tz: "UTC", title: e.title, where: e.where ?? "", notes: e.notes ?? "", allDay: false, at: e.at, end: e.end, ...more });
  const warn = console.warn; console.warn = () => {};
  t.after(() => { console.warn = warn; srv.closeAllConnections(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return w;
}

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

test("a new event is named as the form asks, never over one that is there; any other name is not used", async (t) => {
  const w = await world(t), uid = `${crypto.randomUUID()}@calendar-app`, body = { src: "w", title: "New", allDay: false, at, end: at + HOUR, repeat: "none", tz: "UTC" };
  assert.deepEqual([(await w.call("POST", { ...body, uid })).body.uid, (await w.list()).filter((e) => e.uid === uid).length], [uid, 1]);
  assert.equal((await w.call("POST", { ...body, uid, title: "Newer" })).status, 409);
  assert.deepEqual((await w.list()).filter((e) => e.uid === uid).map((e) => e.title), ["New"]);
  for (const bad of ["../x", "x", undefined, { a: 1 }]) assert.match((await w.call("POST", { ...body, uid: bad })).body.uid, /^[\da-f-]{36}@calendar-app$/);
});

test("the same change sent again after its answer was lost is saved and writes nothing; any other is refused, and says why", async (t) => {
  const series = event("RRULE:FREQ=DAILY;COUNT=6"), split = { scope: "following", title: "New" };
  for (const [wish, files] of [[{ title: "New" }, 1], [split, 2], [{ to: "a", title: "New" }, 1]]) {
    const w = await world(t, series), e = (await w.list())[2], name = JSON.stringify(wish), first = await w.edit(e, wish);
    assert.equal(first.status, 200);
    // (each answer is taken as lost: the form still has the event as it was)
    const held = () => JSON.stringify([...w.store]), was = held(), writes = () => w.log.filter((l) => !/^(GET|REPORT)/.test(l)).length, n = writes();
    assert.deepEqual([await w.edit(e, wish), held(), writes(), w.store.size], [first, was, n, files], name);
    for (const other of [{ title: "Newer" }, { scope: "one", title: "New" }, { scope: "following", title: "Newer" }, { to: "a", title: "Newer" }]) {
      const r = await w.edit(e, other);
      assert.deepEqual([r.body.error, held(), writes()], [wish.to ? "not-found" : "changed", was, n], `${name}, then ${JSON.stringify(other)}`);
      assert.equal(r.body.tried, true);
    }
    // another app's note, with only one of the event's moments renewed: neither saved nor written over
    const [p, f] = [...w.store].at(-1);
    w.store.set(p, { etag: '"77"', data: f.data.replace(/LAST-MODIFIED:.*/, "LAST-MODIFIED:20290101T000000Z\r\nCATEGORIES:theirs") });
    const theirs = held();
    assert.notEqual((await w.edit(e, wish)).status, 200, name);
    assert.deepEqual([held(), writes()], [theirs, n], name);
  }
});

test("a move or a split that got halfway: another change clears what it left, and what someone changed since stays and is told", async (t) => {
  const series = event("RRULE:FREQ=DAILY;COUNT=6");
  const isOld = (p) => p === "/w/x.ics", stuck = { a: (m, p) => (m === "DELETE" || (m === "PUT" && isOld(p)) ? 500 : null) };
  for (const half of [{ to: "a", title: "New" }, { scope: "following", title: "New" }]) for (const then of [{ title: "Other" }, { scope: "one", title: "Other" }, { scope: "following", title: "Other" }, { to: "a", title: "Other" }, half]) for (const changed of [false, true]) {
    const w = await world(t, series), e = (await w.list())[2], name = JSON.stringify([half, then, changed]);
    w.fail = stuck.a;
    assert.equal((await w.edit(e, half)).body.at, half.to ? "both" : "twice", name);
    w.fail = () => null;
    const [p, f] = [...w.store].find(([x]) => !isOld(x));
    if (changed) w.store.set(p, { etag: '"77"', data: f.data.replace("SUMMARY:New", "SUMMARY:Theirs").replace(/LAST-MODIFIED:.*/, "LAST-MODIFIED:20290101T000000Z") });
    const r = await w.edit(e, then);
    // (the copy this change would write to itself: not saved; any other: saved, and told)
    const own = half.to ? !!then.to : then.scope === "following";
    if (changed) assert.deepEqual([own ? r.body.error : r.body.twice, w.store.get(p)?.data.includes("Theirs"), w.store.has("/w/x.ics")], [own ? "twice" : true, true, own || !then.to], name);
    else assert.deepEqual([r.status, w.times().length], [200, 6], name);
    // (told once more, as this change can't take it away)
    if (!changed && then.title === "Other" && then.scope !== "following" && !(half.to && then.to)) {
      const v = await world(t, series), g = (await v.list())[2];
      v.fail = stuck.a; await v.edit(g, half);
      const left = [...v.store.keys()].find((x) => !isOld(x));
      v.fail = (m, x) => (m === "DELETE" && x === left ? 500 : null);
      for (let i = 0; i < 2; i++) assert.deepEqual([(await v.edit(g, then)).body.twice, v.times().filter((x) => x[2] === "Other").length > 0], [true, true], name);
      v.fail = () => null;
      assert.deepEqual([(await v.edit(g, then)).body.twice, v.times().length], [undefined, 6], name);
    }
  }
});

test("one calendar's events can be asked for while it is switched off", async (t) => {
  const w = await world(t);
  await w.call("PATCH", { hidden: true }, "sources", "?id=w");
  const ask = async (more) => (await w.call("GET", null, "events", `?from=${at - DAY}&to=${at + DAY}&tz=UTC&now&wait=9000${more}`)).body.events.map((e) => e.title);
  assert.deepEqual([await ask(""), await ask("&only=w"), await ask("&only=a"), await ask("&only=nope")], [[], ["Ev"], [], []]);
});

test("a change says which event has the changed time: for this and following, the new series", async (t) => {
  const w = await world(t, event("RRULE:FREQ=DAILY;COUNT=10")), list = await w.list();
  let r = await w.edit(list[4], { scope: "following", title: "New" });
  const news = (await w.list()).filter((e) => e.title === "New");
  assert.equal(news.length, 6);
  assert.deepEqual([...new Set(news.map((e) => e.uid))], [r.body.uid]);
  // one that got halfway, with another name then: the name it got instead
  const v = await world(t, event("RRULE:FREQ=DAILY;COUNT=10")), e = (await v.list())[4];
  v.fail = (m, p) => (m === "DELETE" || (m === "PUT" && p === "/w/x.ics") ? 500 : null);
  assert.equal((await v.edit(e, { scope: "following", title: "New" })).body.at, "twice");
  v.fail = () => null;
  r = await v.edit(e, { scope: "following", title: "Newer" });
  assert.deepEqual([...new Set((await v.list()).filter((x) => x.title === "Newer").map((x) => x.uid))], [r.body.uid]);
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

// A server that writes files down its own way: another order and folding, its own lines, a length for an end.
const ownWay = (text) => {
  const ls = text.replace(/\r\n[ \t]/g, "").split("\r\n").filter(Boolean), out = [];
  for (const l of ls) {
    if (/^PRODID/.test(l)) continue;
    if (/^DTEND:/.test(l)) out.push("DURATION:PT60M");
    else if (/^RRULE:/.test(l)) out.push(`RRULE:${l.slice(6).split(";").reverse().join(";")};INTERVAL=1`);
    else if (/^SUMMARY:/.test(l)) out.push("X-SERVER-ID:7", "CREATED:20260101T000000Z", l.replace("SUMMARY:", "SUMMARY;LANGUAGE=en:"));
    else out.push(l);
  }
  return out.join("\r\n") + "\r\n";
};

test("every step of a move, a split and a delete, with every kind of answer: nothing lost, the truth told, and trying again finishes it", async (t) => {
  const series = event("RRULE:FREQ=DAILY;COUNT=10"), answers = ["page", ["done", "page"], "cut", "done", 403, 404, 412, 500, 502, 503, ...[403, 404, 412, 500, 502, 503].map((n) => ["done", n])];
  const W = "/w/x.ics", isNew = (p) => p.startsWith("/w/") && p !== W, inA = (p) => p.startsWith("/a/"), isOld = (p) => p === W;
  const moved = { steps: [["PUT", inA], ["GET", inA], ["DELETE", isOld], ["GET", isOld], ["DELETE", inA]], go: (w, e, title) => w.edit(e, { to: "a", title }),
    check(w, r, name) {
      const old = w.store.has(W), copy = [...w.store.keys()].some(inA), at = r.body.at;
      assert.ok(old || copy, `${name}: in neither`);
      if (r.status === 200) assert.ok(copy && !old, `${name}: said done`);
      else assert.ok({ old: old && !copy, maybe: old, both: copy }[at], `${name}: says ${JSON.stringify(r.body)}, old ${old}, new ${copy}`);
      return old;
    },
    after(w, name, title) { assert.deepEqual(w.times().map((x) => [x[0], x[2]]), Array(10).fill(["a", title]), name); } };
  const split = { steps: [["PUT", isNew], ["GET", isNew], ["PUT", isOld], ["GET", isOld], ["DELETE", isNew]], go: (w, e, title) => w.edit(e, { scope: "following", title }),
    check(w, r, name) {
      const hours = w.times().map((x) => x[1]);
      assert.equal(new Set(hours).size, 10, `${name}: times lost (${r.status})`);
      if (r.status === 200) assert.equal(hours.length, 10, `${name}: said done`);
      else if (hours.length > 10) assert.equal(r.body.at, "twice", `${name}: twice, not told`);
      return w.store.get(W).etag === '"1"';
    },
    after(w, name, title) { assert.deepEqual(w.times().map((x) => x[2]), [...Array(4).fill("Ev"), ...Array(6).fill(title)], name); } };
  const gone = (scope, left) => ({ steps: [["PUT", isOld], ["DELETE", isOld], ["GET", isOld]], go: (w, e) => w.call("DELETE", { src: "w", ref: e.ref, uid: e.uid, rid: e.rid, scope }),
    check(w, r, name) {
      const n = w.times().length;
      assert.ok(n === left || (n === 10 && r.status !== 200), `${name}: ${r.status}, ${n} left`);
      return n === 10;
    },
    after(w, name) { assert.equal(w.times().length, left, name); } });
  const w = await world(t, series, true), first = (await w.list())[4];
  let runs = 0;
  for (const [what, op] of Object.entries({ move: moved, split, "delete one": gone("one", 9), "delete following": gone("following", 4), "delete all": gone("all", 0) })) for (const rewrite of [null, ownWay]) for (const again of ["New", "Other"]) {
    const plans = [];
    for (const [i, s] of op.steps.entries()) for (const a of answers) for (const once of [true, false]) {
      plans.push([[s, a, once]]);
      for (const s2 of op.steps.slice(i + 1)) for (const a2 of ["page", "cut", 500, ["done", 500]]) plans.push([[s, a, once], [s2, a2, false]]);
    }
    for (const plan of plans) {
      const name = `${what}, ${rewrite ? "own way" : "as sent"}, then "${again}": ${JSON.stringify(plan.map(([[m, p], a, once]) => [m, isOld === p ? "old" : "new", a, once ? "once" : "always"]))}`;
      w.rewrite = rewrite; w.store.clear(); w.store.set(W, { etag: '"1"', data: rewrite ? rewrite(series) : series });
      const seen = plan.map(() => 0);
      w.form = `f${runs}`; // (each is a form of its own)
      let reads = 0; // (the read before a change is not one of its steps)
      w.fail = (m, p) => {
        if (m === "GET" && isOld(p) && !reads++) return null;
        for (const [i, [[method, where], a, once]] of plan.entries()) if (m === method && where(p) && (!once || !seen[i]++)) return a;
        return null;
      };
      const r = await op.go(w, first, "New"), open = op.check(w, r, name);
      w.fail = () => null; runs++;
      const r2 = r.status === 200 ? r : await op.go(w, first, again);
      op.after(w, `${name}: first ${r.status} ${JSON.stringify(r.body)}, then ${r2.status} ${JSON.stringify(r2.body)}`, open ? again : "New");
    }
  }
  assert.ok(runs > 1000);
});

// Two devices at random: one with a form whose answers get lost, or go wrong at any request, and whose choices change from
// try to try; the other one (or another app) saves the same files in between. EDIT_RUNS: more of them.
test("two devices, lost answers and changing choices, at random: nothing lost, doubled, written over or falsely said saved", async (t) => {
  let seed = Number(process.env.EDIT_SEED ?? 7);
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); }, any = (l) => l[rnd(l.length)];
  const w = await world(t, event(), true), base = new URL((await w.list())[0].ref.href).origin, found = { lost: [], doubled: [], overwritten: [], "falsely saved": [], "refused for another's sake": [] };
  const faults = ["cut", "done", "page", "empty", ["done", "empty"], 500, 412, ["done", "page"], ["done", 500], ["done", 412], ["done", 404]], seen = { saved: 0, refused: 0 };
  for (let run = 0; run < Number(process.env.EDIT_RUNS ?? 400); run++) {
    Object.assign(w, { form: `f${run}`, rewrite: any([null, ownWay]), etags: any([null, null, "none", "same"]), fail: () => null });
    w.store.clear(); w.store.set("/w/x.ics", { etag: `"r${run}"`, data: event("RRULE:FREQ=DAILY;COUNT=6") });
    // (one of the events there now, as a screen that has just read them shows it)
    const open = () => { const [p, o] = any([...w.store]), e = any(upcoming(parseIcs(o.data).events, at - DAY, at + 9 * DAY)); return { ...e, src: p[1], uid: parseIcs(o.data).events[0].uid, ref: { href: base + p, etag: w.etags === "same" ? '"1"' : o.etag } }; };
    const marks = [], story = [];
    let e = open(), told = false, title = 0, wish = null, away = null; // (away: a calendar that is down, or refuses, for a while)
    const check = (r) => {
      const hours = w.times().map((x) => x[1]), all = [...w.store.values()].map((o) => o.data).join(), note = (k) => found[k].push(`run ${run} ${w.etags} ${!!w.rewrite}: ${story.join("; ")}`);
      if (new Set(hours).size !== 6) note("lost");
      if (marks.some((m) => !all.includes(m))) note("overwritten");
      if (r?.status !== 200) return;
      if (hours.length > 6 && !told) note("doubled");
      if (!w.times().some(([src, h, name]) => src === (wish.to ?? e.src) && h === (e.at - at) / HOUR && name === wish.title)) note("falsely saved");
    };
    for (let step = 0; step < 5; step++) {
      if (!rnd(4)) { // the other device
        const [p, f] = any([...w.store]), m = `X-THEIRS:${run}-${step}`, name = rnd(2) ? "SUMMARY:Theirs" : null;
        w.store.set(p, { etag: `"t${run}-${step}"`, data: f.data.replace(/SUMMARY[^:]*:.*/g, (l) => `${name ?? l}\r\n${m}`).replace(/LAST-MODIFIED:.*/g, `LAST-MODIFIED:${st(Date.now() + (step + 9) * DAY)}`) });
        marks.push(m); story.push(`theirs ${p}${name ? " renamed" : ""}`);
        check();
      }
      if (!wish || rnd(2)) wish = { title: `T${++title}`, ...any([{ scope: "one" }, { scope: "following" }, { scope: "all" }, { to: any(["w", "a", "c"].filter((x) => x !== e.src)) }]) };
      let skip = rnd(6), left = rnd(2) ? 0 : any([1, 1, 2, 99]);
      const how = any(faults), calm = !left;
      if (!rnd(3)) { away = rnd(3) ? { src: any(["a", "a", "c", "w"]), how: any(["down", "late", "locked", 401, 403, 500]) } : null; story.push(`away: ${JSON.stringify(away)}`); }
      const file = w.store.get(new URL(e.ref.href).pathname), fresh = w.etags === null && file?.etag === e.ref.etag, there = wish.to ?? e.src;
      // (a change that only healthy calendars have to do with)
      const must = calm && fresh && away?.src !== e.src && away?.src !== there && (wish.to ? ![...w.store.keys()].some((p) => p[1] === there) : wish.scope !== "following");
      // (a file that is there is never said not to be: nothing else could tell that one is gone)
      w.fail = (m, p) => p[1] === away?.src ? away.how : (!left || skip-- > 0 || (m === "GET" && String(how) === "done,404") ? null : (left--, how));
      const r = await w.edit(e, wish);
      w.fail = () => null;
      story.push(`${JSON.stringify(wish)} of ${e.src} ${(e.at - at) / DAY}, ${JSON.stringify(how)}: ${r.status} ${JSON.stringify(r.body)}`);
      told ||= r.body.error === "twice" || !!r.body.twice;
      check(r);
      seen[r.status === 200 ? "saved" : "refused"]++;
      if (must && r.status !== 200) found["refused for another's sake"].push(`run ${run}: ${story.join("; ")}`);
      if (!rnd(4)) { e = open(); wish = null; story.push("opened again"); if (w.times().length > 6) told = true; } // (it shows them twice)
    }
  }
  if (process.env.EDIT_RUNS) console.log(seen, Object.entries(found).map(([k, l]) => `${k}: ${l.length}`).join(", "));
  assert.deepEqual(Object.entries(found).filter(([, l]) => l.length).map(([k, l]) => `${k} x${l.length}: ${l[0]}`), []);
  assert.ok(seen.saved > 100 && seen.refused > 100);
});

test("a calendar that is down, or refuses, stops no change in another one, and is only told of when a copy may be there", async (t) => {
  for (const how of ["down", "locked", 401, "late", 403]) for (const then of [{ title: "Here" }, { to: "c", title: "Here" }]) {
    const w = await world(t, event(), true), [e] = await w.list(), name = JSON.stringify([how, then]), maybe = how === "late" || how === 403;
    w.fail = (m, p) => (p.startsWith("/a/") ? how : null);
    assert.equal((await w.edit(e, { to: "a" })).body.at, maybe ? "maybe" : "old", name);
    const r = await w.edit(e, then);
    assert.deepEqual([r.status, !!r.body.twice, w.times().map((x) => x[2])], [200, maybe, ["Here"]], name);
  }
  // the copy got there, and its calendar went away: told with every change until it is back, then cleared away
  const w = await world(t, event(), true), [e] = await w.list(), again = () => { const o = w.store.get("/w/x.ics"); return { ...e, ref: { ...e.ref, etag: o.etag } }; };
  w.fail = (m, p) => (m === "DELETE" ? 500 : null);
  assert.equal((await w.edit(e, { to: "a" })).body.at, "both");
  w.fail = (m, p) => (p.startsWith("/a/") ? "down" : null);
  for (const title of ["One", "Two"]) assert.deepEqual((await w.edit(again(), { title })).body, { ok: true, twice: true });
  w.fail = () => null;
  assert.deepEqual([(await w.edit(again(), { title: "Three" })).body, w.times()], [{ ok: true }, [["w", 0, "Three"]]]);
});

test("a new event whose answer was lost, changed on another device since: nothing of theirs is written over", async (t) => {
  const w = await world(t, event(), true), real = globalThis.fetch, line = (l) => (d) => d.replace("END:VEVENT", `${l}\r\nEND:VEVENT`);
  let lost = false;
  globalThis.fetch = async (u, o) => {
    const [, p, query] = /api\/calendar\/(\w+)(.*)$/.exec(u), r = await w.call(o.method ?? "GET", o.body && JSON.parse(o.body), p, query);
    if (lost) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.body), { status: r.status });
  };
  t.after(() => { globalThis.fetch = real; });
  const timed = { at, end: at + HOUR, allDay: false }, days = { allDay: true, day: "2027-03-01", endDay: "2027-03-02" };
  const forms = [timed, days, { ...timed, repeat: "weekly", tz: "Europe/Amsterdam" }, { ...timed, zone: "America/New_York", url: "https://x.test/a", color: "Red", alarms: [30, 10], guests: [{ email: "B@x.test" }, { email: "a@x.test", name: "A" }] }];
  const theirs = { nothing: null, end: (d) => d.replace(/DTEND([^:]*):(\d{4})/, "DTEND$1:2028"), repeat: (d) => (/RRULE/.test(d) ? d.replace(/RRULE:.*/, "RRULE:FREQ=DAILY") : line("RRULE:FREQ=DAILY;COUNT=3")(d)), every: (d) => (/RRULE/.test(d) ? d.replace(/RRULE:.*/, "RRULE:FREQ=WEEKLY;INTERVAL=2") : line("RRULE:FREQ=DAILY;INTERVAL=2")(d)),
    title: (d) => d.replace("SUMMARY:Mine", "SUMMARY:Theirs"), link: (d) => line("URL:https://x.test/theirs")(d.replace(/URL:.*\r\n/, "")), color: (d) => line("COLOR:blue")(d.replace(/COLOR:.*\r\n/, "")), reminder: (d) => line("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT5M\r\nDESCRIPTION:x\r\nEND:VALARM")(d), guest: line("ATTENDEE:mailto:c@x.test") };
  for (const form of forms) for (const [what, change] of Object.entries(theirs)) {
    const add = eventMaker(), body = { src: "w", tz: "UTC", title: "Mine", where: "", notes: "", repeat: "none", ...form }, name = JSON.stringify([form, what]);
    w.store.clear(); lost = true;
    await assert.rejects(add(body), TypeError);
    lost = false;
    const [[p, o]] = w.store, data = change ? change(o.data) : o.data;
    if (change) { assert.notEqual(data, o.data, name); w.store.set(p, { etag: `"${what}"`, data }); }
    const r = await add({ ...body, title: "Later" }).catch((e) => e.data?.error ?? e);
    if (change) assert.deepEqual([r, w.store.get(p).data], ["changed", data], name);
    else assert.deepEqual([!!r.uid, w.store.size, w.store.get(p).data.includes("SUMMARY:Later")], [true, 1, true], `${name} ${r}`);
  }
});

test("an empty answer proves nothing: another device's change in between isn't told as this one, a server's own moments are no trouble", async (t) => {
  for (const wish of [{ title: "Mine" }, { notes: "Mine" }, { at: at + HOUR, end: at + 2 * HOUR }, { alarms: [15] }]) for (const theirs of [true, false]) {
    const w = await world(t), [e] = await w.list();
    w.rewrite = (text) => text.replace(/(DTSTAMP|LAST-MODIFIED):.*/g, "$1:20300101T000000Z").replace(/X-KEEP:1\r\n/, "");
    if (theirs) w.fail = (m) => { if (m === "PUT") w.store.set("/w/x.ics", { etag: '"9"', data: event("LOCATION:Theirs") }); return m === "PUT" ? "empty" : null; };
    else w.bare = true;
    const r = await w.edit(e, wish);
    assert.deepEqual([r.status === 200, w.store.get("/w/x.ics").data.includes("Theirs")], [!theirs, theirs], JSON.stringify(wish));
  }
});

test("a page instead of an answer is never taken for a calendar's: not saved, not deleted, not still there, not another event", async (t) => {
  const series = event("RRULE:FREQ=DAILY;COUNT=10");
  for (const etags of [null, "none", "same"]) for (const rewrite of [null, ownWay]) {
    const name = `${etags} ${!!rewrite}`;
    let w, first;
    const go = async (how, act) => { // (each in a world of its own: nothing is left by the one before)
      w = await world(t, series); first = (await w.list())[4];
      Object.assign(w, { etags, rewrite });
      let reads = 0;
      w.fail = (m, p) => (m === "GET" && p === "/w/x.ics" && !reads++ ? null : how(m, p) ?? null);
      const r = await act();
      return [r.status === 200 ? "ok" : r.body.at ?? "failed", w.times().length, w.store.size];
    };
    const old = (p) => p === "/w/x.ics", change = (more) => () => w.edit(first, more), split = change({ scope: "following", title: "New" }), move = change({ to: "a" });
    const remove = (scope) => () => w.call("DELETE", { src: "w", ref: first.ref, uid: first.uid, rid: first.rid, scope });
    // a series split: the new one isn't stored; the old one isn't; it is, but says not, and can't be read back
    assert.deepEqual(await go((m, p) => m === "PUT" && !old(p) && "page", split), ["failed", 10, 1], name);
    assert.deepEqual(await go((m, p) => m === "PUT" && old(p) && "page", split), ["failed", 10, 1], name);
    assert.deepEqual(await go((m, p) => (m === "PUT" && old(p) ? ["done", 412] : m === "GET" && old(p) && "page"), split), ["twice", 10, 2], name);
    // a move: the old one is gone, but says not, and can't be read back; it isn't gone; the new one's answer is lost
    for (const n of [404, 412, 500]) assert.deepEqual(await go((m, p) => (m === "DELETE" ? ["done", n] : m === "GET" && old(p) && "page"), move), ["both", 10, 1], name);
    assert.deepEqual(await go((m, p) => m === "DELETE" && old(p) && "page", move), ["old", 10, 1], name);
    assert.deepEqual(await go((m, p) => !old(p) && (m === "PUT" ? "done" : "page"), move), ["maybe", 20, 2], name);
    assert.deepEqual(await go((m, p) => m === "DELETE" && "page", move), ["both", 20, 2], name);
    // plain changes and deletes; and what is there now being a page
    for (const act of [change({ title: "New" }), remove("one"), remove("all")]) {
      assert.deepEqual(await go((m) => m !== "GET" && "page", act), ["failed", 10, 1], name);
      assert.equal((await go((m) => m !== "GET" && ["done", "page"], act))[0], "ok", name);
    }
    w.fail = () => "page";
    assert.equal((await w.edit(first, { title: "New" })).body.error, "unreachable", name);
  }
});

test("a time that a series no longer has isn't changed into a new event", async (t) => {
  const w = await world(t, event("RRULE:FREQ=DAILY;COUNT=10")), e = (await w.list())[4];
  w.store.get("/w/x.ics").data = event("RRULE:FREQ=DAILY;COUNT=4"); // (shortened, and the server gives it no new version)
  const r = await w.edit(e, { scope: "following", title: "New" });
  assert.deepEqual([r.body.error, w.times().length], ["changed", 4]);
});

test("a save costs one request more only when its answer doesn't prove it, also on a server with words of its own", async (t) => {
  for (const [bare, etags, extra] of [[false, null, 0], [false, "none", 0], [true, null, 1], [true, "none", 1]]) {
    const w = await world(t), [e] = await w.list();
    Object.assign(w, { bare, etags, rewrite: (text) => text.replace(/X-KEEP:1\r\n/, "") }); // (one that leaves lines out)
    w.log.length = 0;
    assert.equal((await w.edit(e, { title: "New" })).status, 200);
    assert.equal(w.log.filter((l) => /^(GET|PUT)/.test(l)).length, 2 + extra, JSON.stringify([bare, etags, w.log]));
    assert.equal((await w.call("POST", { src: "a", title: "N", at, end: at + HOUR })).status, 200);
    const [now] = (await w.list()).filter((x) => x.src === "w");
    assert.equal((await w.call("DELETE", { src: "w", ref: now.ref, uid: now.uid, scope: "all" })).status, 200);
    assert.equal(w.store.size, 1);
  }
});

test("a new event whose answer said it failed, or never came, is told as done when it is", async (t) => {
  for (const how of ["done", ["done", 500], ["done", 503]]) {
    const w = await world(t);
    w.rewrite = ownWay;
    w.fail = (m) => (m === "PUT" ? how : null);
    assert.equal((await w.call("POST", { src: "a", title: "N", at, end: at + HOUR })).status, 200, String(how));
    w.fail = (m, p) => (m === "PUT" ? how : p !== "/w/x.ics" ? "cut" : null); // (nor can it be looked at: the form looks for it itself)
    assert.equal((await w.call("POST", { src: "a", title: "N", at, end: at + HOUR })).body.error, "timeout", String(how));
  }
});

test("an event in the other calendar that says less than the one being moved is not taken for it", async (t) => {
  const w = await world(t, event("ATTACH:https://x.test/a.pdf"));
  w.store.set("/a/x.ics", { etag: '"9"', data: event() });
  const r = await w.edit((await w.list()).find((x) => x.src === "w"), { to: "a" });
  assert.deepEqual([r.status, r.body, w.store.size], [409, { error: "exists", status: 412, at: "old" }, 2]);
});

test("a server that answers with a text and writes the event down in other words: a change it did is saved, one it didn't isn't", async (t) => {
  const louder = (text) => text.replace(/SUMMARY:(.*)/g, (_, s) => `SUMMARY:${s.replace(/ \(kept\)$/, "")} (kept)`), restamped = (text) => louder(text).replace(/(DTSTAMP|LAST-MODIFIED):.*/g, "$1:20200101T000000Z");
  for (const rewrite of [louder, restamped]) {
    const w = await world(t, event("RRULE:FREQ=DAILY;COUNT=10")), first = (await w.list())[4], text = w.store.get("/w/x.ics").data;
    const go = async (more, how) => {
      w.store.clear(); w.store.set("/w/x.ics", { etag: '"1"', data: text });
      Object.assign(w, { rewrite, fail: (m, p) => (m === "GET" ? null : how(m, p)) });
      const r = await w.edit(first, more);
      return [r.status === 200 ? "ok" : r.body.at ?? "failed", w.times().length, w.store.size];
    };
    const done = () => ["done", "page"], old = (p) => p === "/w/x.ics", split = { scope: "following", title: "New" };
    for (const more of [{ title: "New" }, { at: first.at + HOUR, end: first.end + HOUR }]) {
      assert.deepEqual(await go(more, done), [rewrite === louder ? "ok" : "failed", 10, 1]);
      assert.deepEqual(await go(more, () => "page"), ["failed", 10, 1]);
    }
    // (only the moment of the change tells: with that replaced too, nobody can be sure)
    if (rewrite === louder) for (const [more, files] of [[split, 2], [{ to: "a" }, 1]]) assert.deepEqual(await go(more, done), ["ok", 10, files]);
    assert.deepEqual(await go(split, (m, p) => (old(p) ? "page" : m === "PUT" ? ["done", 201] : null)), ["failed", 10, 1]);
  }
});

test("another device's change is never taken for the one that was refused", async (t) => {
  const w = await world(t), [e] = await w.list();
  w.fail = (m) => { if (m === "PUT") w.store.set("/w/x.ics", { etag: '"9"', data: event().replace("SUMMARY:Ev", "SUMMARY:Theirs") }); return null; };
  assert.deepEqual([(await w.edit(e, { title: "Mine" })).body.error, w.times()[0][2]], ["changed", "Theirs"]);
});

test("another device's change in between is never told as this one, whatever stamps the event had, and whatever the answer", async (t) => {
  const zone = ["BEGIN:VTIMEZONE", "TZID:Own", "LAST-MODIFIED:20250101T000000Z", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE"];
  const local = (ms) => st(ms).slice(0, -1), stamps = ["DTSTAMP:20250102T000000Z", "LAST-MODIFIED:20250102T000000Z"];
  const block = (start, ...more) => ["BEGIN:VEVENT", "UID:x", ...stamps, `DTSTART;TZID=Own:${local(start)}`, `DTEND;TZID=Own:${local(start + HOUR)}`, ...more, "END:VEVENT"];
  const one = file(...zone, ...block(at, "SUMMARY:Ev")), series = file(...zone, ...block(at, "SUMMARY:Ev", "RRULE:FREQ=DAILY;COUNT=5"), ...block(at + 2 * DAY, "SUMMARY:Ev", `RECURRENCE-ID;TZID=Own:${local(at + 2 * DAY)}`));
  const now = st(Math.floor(Date.now() / 1000) * 1000);
  for (const [text, day, scope] of [[one, 0, "all"], [series, 0, "all"], [series, 2, "one"], [series, 1, "one"]])
    for (const answer of ["cut", 500, 503, "page"]) for (const restamp of [false, true]) for (const more of [{ title: "Mine" }, { notes: "Mine" }]) {
      const w = await world(t, text), e = (await w.list())[day], theirs = text.replace(/SUMMARY:Ev/g, "SUMMARY:Theirs"), data = restamp ? theirs.replaceAll("20250102T000000Z", now) : theirs;
      let puts = 0;
      w.fail = (m) => { if (m !== "PUT") return null; w.store.set("/w/x.ics", { etag: '"9"', data }); return answer === "cut" && puts++ ? null : answer; };
      const r = await w.edit(e, { ...more, scope }), what = JSON.stringify([day, scope, answer, restamp, more, r]);
      assert.notEqual(r.status, 200, what);
      assert.equal(w.store.get("/w/x.ics").data, data, what);
    }
});

test("a series with days changed on their own says so, and turning off its repeating takes those days too", async (t) => {
  const own = (status) => event("RRULE:FREQ=DAILY;COUNT=5", "END:VEVENT", "BEGIN:VEVENT", "UID:x", `RECURRENCE-ID:${st(at + 2 * DAY)}`, `DTSTART:${st(at + 2 * DAY + HOUR)}`, `DTEND:${st(at + 2 * DAY + 2 * HOUR)}`, "SUMMARY:Own", ...status);
  const w = await world(t, own([])), list = await w.list();
  assert.ok(list.length === 5 && list.every((e) => e.changed === true));
  assert.equal((await w.edit(list[0], { repeat: "none" })).status, 200);
  assert.deepEqual(w.times(), [["w", 0, "Ev"]]);
  assert.equal((await w.list())[0].changed, undefined);
  // (a day only deleted isn't one that was changed)
  for (const first of [event("RRULE:FREQ=DAILY;COUNT=5"), event("RRULE:FREQ=DAILY;COUNT=5", `EXDATE:${st(at + DAY)}`), own(["STATUS:CANCELLED"])]) assert.ok((await (await world(t, first)).list()).every((e) => e.changed === undefined));
});
