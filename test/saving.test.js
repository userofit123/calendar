// Saving when the server is away, slow, or never answers: it's said, the control goes back, and nothing is made twice.
import test, { mock, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "vue"; // (before the stand-ins below: it looks at the page as it loads)
import { createCalendar } from "../server/calendar.js";

// A real server's calendar routes, with a small stand-in in front: `act(key)` may break an answer.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saving-"));
const calendar = createCalendar(dir, { hostName: "", containers: async () => [], changed() {} });
let act = () => null, clock = "", settings = { timed: [10], allDay: [], off: [], tz: "", daily: { on: true, at: 480 } };
let events = [];
const asked = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), key = `${req.method} ${url.pathname}`;
  const send = (r, status, data) => { r.writeHead(status, { "content-type": "application/json" }); r.end(JSON.stringify(data)); };
  asked.push(key);
  const how = act(key);
  if (how === "hang") return req.resume();
  if (how === "half") { res.writeHead(200, { "content-type": "application/json" }); return res.write('{"a":'); }
  if (how === 500) return send(res, 500, {});
  // done, but the answer never comes back
  const out = how === "lost" ? { writeHead() {}, end() {}, headersSent: false } : res;
  const body = async () => { let s = ""; for await (const c of req) s += c; return JSON.parse(s); };
  if (key === "PUT /api/reminders/settings") { const b = await body(); if (b.clock !== undefined) clock = b.clock; settings = { ...settings, ...b }; return send(out, 200, { ...settings, clock }); }
  if (key === "GET /api/reminders/settings") return send(out, 200, { ...settings, clock });
  if (key === "POST /api/calendar/event") { const b = await body(); events.push({ ...b, uid: `u${events.length}`, ref: { href: "/x" } }); return send(out, 200, { uid: events.at(-1).uid }); }
  if (key === "PUT /api/calendar/event") { const b = await body(); Object.assign(events.find((e) => e.uid === b.uid), b, { src: b.to ?? b.src }); return send(out, 200, { uid: b.uid }); }
  if (key === "GET /api/calendar/events") return send(out, 200, { events, pending: [], failed: [] });
  req.user = { id: "me", admin: true };
  if (calendar[key]) return calendar[key](req, out, url, send);
  send(res, 404, {});
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const store = new Map([["calendar:server", `http://127.0.0.1:${server.address().port}`], ["calendar:reminders", "off"]]);
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, documentElement: { classList: { toggle() {} } } };
let reloads = 0;
globalThis.location = { href: "http://127.0.0.1/", reload: () => reloads++ };
globalThis.window = globalThis;

const { call, limitOf, noAnswer, whyNot } = await import("../src/core/server.js");
const { save } = await import("../src/core/save.js");
const { notes } = await import("../src/stores/notes.js");
const { setClock } = await import("../src/core/clock.js");
const { remind, loadSettings, saveSettings } = await import("../src/core/reminders.js");
const { eventMaker } = await import("../src/lib/createEvent.js");
const { fileAdder } = await import("../src/lib/addFile.js");

// lets the clock run to a request's limit, once the request is with the server
async function past(limit, n) {
  while (asked.length < n) await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  mock.timers.tick(limit);
}
async function timesOut(p, run) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const n = asked.length + 1, done = assert.rejects(run(), (e) => noAnswer(e) && e.data.error === "timeout" && e.status === undefined);
    await past(limitOf(p), n);
    await done;
  } finally { mock.timers.reset(); }
}

test("a request that gets no answer, or half of one, ends at its limit", async () => {
  for (const how of ["hang", "half"]) {
    act = () => how;
    await timesOut("devices", () => call("devices"));
  }
  act = () => null;
});

test("files and calendar servers get longer than the rest", () => {
  assert.equal(limitOf("devices"), 30_000);
  assert.ok(limitOf("calendar/events?from=1") < 30_000);
  assert.ok(limitOf("calendar/event") > 30_000 && limitOf("calendar/sources?id=x") > 30_000);
  assert.ok(limitOf("calendar/upload") > limitOf("calendar/event"));
  assert.ok(limitOf("calendar/import") > limitOf("calendar/upload"));
});

test("a setting that isn't saved: a message, and the control put back", async () => {
  let on = true;
  notes.toasts = [];
  assert.equal(await save(Promise.reject(new Error()), { title: "Couldn't remove Work", put: () => (on = false) }), false);
  assert.equal(on, false);
  assert.deepEqual([notes.toasts[0].title, notes.toasts[0].message], ["Couldn't remove Work", "The calendar server isn't answering."]);
  assert.equal(await save(Promise.resolve()), true);
  assert.equal(notes.toasts.length, 1);
});

test("the time format isn't changed on this device when the server didn't save it", async () => {
  notes.toasts = []; reloads = 0; act = () => 500;
  await setClock("24");
  assert.equal(reloads, 0);
  assert.equal(notes.toasts[0].title, "Couldn't change the time format");
  act = () => null;
  await setClock("24");
  assert.equal(reloads, 1);
  assert.equal(clock, "24");
});

test("reminder choices go back to what the server has, also when one of two fails", async () => {
  await loadSettings();
  act = () => 500;
  const p = saveSettings({ timed: [30] });
  assert.deepEqual(remind.settings.timed, [30]); // shown at once
  await assert.rejects(p);
  assert.deepEqual(remind.settings.timed, [10]);
  let n = 0;
  act = () => (n++ ? 500 : null);
  const r = await Promise.allSettled([saveSettings({ off: ["a"] }), saveSettings({ timed: [60] })]);
  assert.equal(r.filter((x) => x.status === "rejected").length, 1);
  assert.deepEqual([remind.settings.off, remind.settings.timed], [settings.off, settings.timed]);
  act = () => null;
});

test("a new event saved again after no answer is there once, as the form says by then", async () => {
  const body = { src: "a", tz: "UTC", title: "Dentist", where: "", notes: "", allDay: false, at: 1_800_000_000_000, end: 1_800_003_600_000, repeat: "none" };
  events = [];
  const add = eventMaker();
  act = (k) => (k.startsWith("POST") ? "lost" : null);
  await timesOut("calendar/event", () => add(body));
  assert.equal(events.length, 1);
  act = () => null;
  assert.deepEqual(await add(body), { uid: "u0" });
  assert.equal(events.length, 1);
  // changed in between, and put in another calendar
  const other = eventMaker();
  events = [];
  act = (k) => (k.startsWith("POST") ? "lost" : null);
  await timesOut("calendar/event", () => other(body));
  act = () => null;
  await other({ ...body, src: "b", title: "Dentist, moved" });
  assert.deepEqual(events.map((e) => [e.src, e.title]), [["b", "Dentist, moved"]]);
  // never arrived: added now
  const third = eventMaker();
  events = [];
  act = (k) => (k.startsWith("POST") ? "hang" : null);
  await timesOut("calendar/event", () => third(body));
  act = () => null;
  await third(body);
  assert.equal(events.length, 1);
});

test("a backup's events go into a calendar of their own, once, also after no answer", async () => {
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20270105T100000Z\r\nDTEND:20270105T110000Z\r\nSUMMARY:Walk\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const list = async () => (await call("calendar/sources")).sources.filter((s) => s.kind === "upload").map((s) => s.name);
  const add = fileAdder();
  assert.match(await add("Work", ics, "own", []), /^1 event added as the calendar "Work"\./);
  const had = (await call("calendar/sources")).sources.map((s) => s.id);
  act = (k) => (k === "POST /api/calendar/upload" ? "lost" : null);
  await timesOut("calendar/upload", () => add("Home.ics", ics, "own", had));
  act = () => null;
  assert.match(await add("Home.ics", ics, "own", had), /^Added as the calendar "Home"\./);
  assert.deepEqual(await list(), ["Work", "Home"]);
});

test("the server's own reasons have their own words", async () => {
  const { problemText } = await import("../src/lib/calendar.js");
  const { keyProblem } = await import("../src/lib/prioreKeys.js");
  const said = (error, status = 503) => whyNot({ status, data: { error } });
  assert.match(said("not-saved"), /disk may be full/);
  assert.match(said("accounts-damaged"), /account file is damaged/);
  assert.equal(said("failed"), "Try again in a moment.");
  assert.equal(said("timeout", 504), "The calendar server isn't answering.");
  assert.equal(whyNot(new TypeError("fetch failed")), "The calendar server isn't answering.");
  assert.match(keyProblem({ error: "locked" }), /Paste it again/);
  assert.match(problemText("locked", { kind: "focus" }).fix, /Remove this calendar here, then add it again with its key/);
  assert.match(problemText("locked", { kind: "dav" }).fix, /Remove this calendar here, then add it again with its password/);
});
