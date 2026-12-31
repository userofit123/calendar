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
  if (how && typeof how === "object") return send(res, 200, how);
  // done, but the answer never comes back
  const out = how === "lost" ? { writeHead() {}, end() {}, headersSent: false }
    : how === "proxy" ? { writeHead() {}, end() { res.writeHead(502, { "content-type": "text/html" }); res.end("<h1>Bad gateway</h1>"); } } : res;
  const body = async () => { let s = ""; for await (const c of req) s += c; return JSON.parse(s); };
  if (key === "PUT /api/reminders/settings") { const b = await body(); if (b.clock !== undefined) clock = b.clock; settings = { ...settings, ...b }; return send(out, 200, { ...settings, clock }); }
  if (key === "GET /api/reminders/settings") return send(out, 200, { ...settings, clock });
  if (key === "POST /api/calendar/event") { const b = await body(); events.push({ ...b, uid: b.uid ?? `u${events.length}`, ref: { href: "/x" } }); return send(out, 200, { uid: events.at(-1).uid }); }
  if (key === "PUT /api/calendar/event") { const b = await body(); Object.assign(events.find((e) => e.uid === b.uid), b, { src: b.to ?? b.src }); return send(out, 200, { uid: b.uid }); }
  if (key === "GET /api/calendar/events") return send(out, 200, { events: events.filter((e) => url.searchParams.has("only") ? e.src === url.searchParams.get("only") : e.src !== "off"), pending: [], failed: [] });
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
const { save, saver, sourceSaver } = await import("../src/core/save.js");
const { notes, toast, dismissToast } = await import("../src/stores/notes.js");
const noNotes = () => notes.toasts.forEach((n) => dismissToast(n.id)); // (with their timers, or the test waits for those)
after(noNotes);
const { setClock } = await import("../src/core/clock.js");
const { remind, loadSettings, saveSettings, turnOff } = await import("../src/core/reminders.js");
const { eventMaker, notSaved, unfinished } = await import("../src/lib/createEvent.js");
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
  noNotes();
  assert.equal(await save(Promise.reject(new Error()), { title: "Couldn't remove Work", put: () => (on = false) }), false);
  assert.equal(on, false);
  assert.deepEqual([notes.toasts[0].title, notes.toasts[0].message], ["Couldn't remove Work", "The calendar server isn't answering."]);
  assert.equal(await save(Promise.resolve()), true);
  assert.equal(notes.toasts.length, 1);
});

test("the time format isn't changed on this device when the server didn't save it", async () => {
  noNotes(); reloads = 0; act = () => 500;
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
  assert.deepEqual(await add(body), { uid: events[0].uid });
  assert.equal(events.length, 1);
  // changed in between, and put in another calendar
  const other = eventMaker();
  events = [];
  act = (k) => (k.startsWith("POST") ? "lost" : null);
  await timesOut("calendar/event", () => other(body));
  act = () => null;
  await other({ ...body, src: "b", title: "Dentist, moved" });
  assert.deepEqual(events.map((e) => [e.src, e.title]), [["b", "Dentist, moved"]]);
  // an equal one that was there before is another event: not taken for the lost one, and not changed
  const twin = eventMaker();
  events = [{ ...body, uid: "before", ref: { href: "/y" } }];
  act = (k) => (k.startsWith("POST") ? "hang" : null);
  await timesOut("calendar/event", () => twin(body));
  act = () => null;
  await twin({ ...body, title: "Dentist, second" });
  assert.deepEqual(events.map((e) => e.title), ["Dentist", "Dentist, second"]);
  // in a calendar that is switched off; then a change of it, to another day, whose answer is lost too
  const off = eventMaker(), moved = { ...body, src: "off", at: body.at + 9 * 86400_000, end: body.end + 9 * 86400_000 };
  events = [];
  act = (k) => (k.startsWith("POST") ? "lost" : null);
  await timesOut("calendar/event", () => off({ ...body, src: "off" }));
  act = () => null;
  const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { const r = await real(u, o); if (o?.method === "PUT") throw new TypeError("fetch failed"); return r; };
  try { await assert.rejects(off({ ...moved, src: "b" }), noAnswer); } finally { globalThis.fetch = real; }
  await off({ ...moved, src: "b", title: "Dentist, later" });
  assert.deepEqual(events.map((e) => [e.src, e.title, e.at]), [["b", "Dentist, later", moved.at]]);
  // changed on another device since: not written over
  const seen = eventMaker();
  events = [];
  act = (k) => (k.startsWith("POST") ? "lost" : null);
  await timesOut("calendar/event", () => seen(body));
  act = () => null;
  events[0].title = "Theirs";
  await assert.rejects(seen({ ...body, title: "Mine" }), (e) => e.data.error === "changed" && !noAnswer(e));
  assert.deepEqual(events.map((e) => e.title), ["Theirs"]);
  // never arrived: added now
  const third = eventMaker();
  events = [];
  act = (k) => (k.startsWith("POST") ? "hang" : null);
  await timesOut("calendar/event", () => third(body));
  act = () => null;
  await third(body);
  assert.equal(events.length, 1);
});

test("a new event asked for several times while the server is slow, and again after, is there once", async () => {
  const body = { src: "a", tz: "UTC", title: "Dentist", where: "", notes: "", allDay: false, at: 1_800_000_000_000, end: 1_800_003_600_000, repeat: "none" };
  events = [];
  const add = eventMaker();
  assert.deepEqual(await Promise.all([add(body), add(body), add(body)]), Array(3).fill({ uid: events[0].uid }));
  assert.deepEqual(await add(body), { uid: events[0].uid });
  assert.equal(events.length, 1);
  // one that was refused can be tried again
  const other = eventMaker();
  events = [];
  act = () => 500;
  await assert.rejects(other(body));
  act = () => null;
  await other(body);
  assert.equal(events.length, 1);
});

test("a form closed before it was saved: a pop-up says so, and opens it again with all that was in it", () => {
  noNotes();
  const draft = { mode: "new", ev: { src: "a" }, f: { title: "Dentist", where: "Room 4" }, guest: "sam@" };
  notSaved(draft);
  assert.deepEqual([notes.toasts[0].title, notes.toasts[0].message], ["The event wasn't saved", "“Dentist”"]);
  assert.equal(unfinished.value, null);
  notes.toasts[0].action.run();
  assert.deepEqual({ ...unfinished.value, id: 0 }, { ...draft, id: 0 });
  notSaved({ ...draft, mode: "edit", f: { title: " " } });
  assert.deepEqual([notes.toasts[1].title, notes.toasts[1].message], ["The changes weren't saved", undefined]);
  notSaved(draft, { data: { error: "timeout" } }, "No answer.");
  assert.deepEqual([notes.toasts[2].title, notes.toasts[2].message], ["The event may not be saved", "“Dentist”: No answer."]);
  notSaved({ ...draft, mode: "edit" }, new TypeError("fetch failed"));
  assert.equal(notes.toasts[3].title, "The changes may not be saved");
  noNotes(); unfinished.value = null;
});

test("a backup's events go into a calendar of their own, once, also after no answer", async () => {
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20270105T100000Z\r\nDTEND:20270105T110000Z\r\nSUMMARY:Walk\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const list = async () => (await call("calendar/sources")).sources.filter((s) => s.kind === "upload").map((s) => s.name);
  const add = fileAdder();
  assert.match((await add("Work", ics, "own", [])).text, /^1 event added as the calendar "Work"\./);
  const had = (await call("calendar/sources")).sources.map((s) => s.id);
  act = (k) => (k === "POST /api/calendar/upload" ? "lost" : null);
  await timesOut("calendar/upload", () => add("Home.ics", ics, "own", had));
  act = () => null;
  assert.match((await add("Home.ics", ics, "own", had)).text, /^Added as the calendar "Home"\./);
  assert.deepEqual(await list(), ["Work", "Home"]);
  // names the server cuts or empties: found again by the name it gave
  const names = ["n".repeat(58) + ".ics", "m".repeat(59) + " and more.ics", ".ics", "k".repeat(59) + "\u{1F600}.ics"];
  for (const name of names) {
    const before = (await call("calendar/sources")).sources.map((s) => s.id);
    act = (k) => (k === "POST /api/calendar/upload" ? "lost" : null);
    await timesOut("calendar/upload", () => add(name, ics, "own", before));
    act = () => null;
    assert.match((await add(name, ics, "own", before)).text, /^Added as the calendar/, name);
  }
  assert.equal((await list()).length, 2 + names.length);
});

test("events that couldn't be added are counted, so they can be tried again", async () => {
  let failed = 2;
  act = (k) => (k === "POST /api/calendar/import" ? { added: 3, existed: 0, failed, skipped: 0 } : null);
  const add = fileAdder();
  assert.deepEqual(await add("Work", "x", "cal1", []), { text: "3 added, 2 couldn't be added.", failed: 2 });
  failed = 0;
  assert.equal((await add("Work", "x", "cal1", [])).failed, 0);
  act = () => null;
});

test("a proxy's own 502 or 504 leaves it open whether it was done; Calendar's own answer doesn't", () => {
  for (const status of [502, 504]) {
    assert.equal(noAnswer({ status, data: {} }), true);
    assert.equal(whyNot({ status, data: {} }), "The calendar server isn't answering.");
    assert.equal(noAnswer({ status, data: { error: "refused" } }), false);
  }
  assert.equal(noAnswer({ status: 500, data: {} }), false);
});

test("a new event a proxy lost the answer to is there once after saving again", async () => {
  const body = { src: "a", tz: "UTC", title: "Dentist", where: "", notes: "", allDay: false, at: 1_800_000_000_000, end: 1_800_003_600_000, repeat: "none" };
  events = [];
  const add = eventMaker();
  act = (k) => (k.startsWith("POST") ? "proxy" : null);
  await assert.rejects(add(body), { status: 502 });
  act = () => null;
  assert.deepEqual(await add(body), { uid: events[0].uid });
  assert.equal(events.length, 1);
});

// a server whose answers are given by hand: sent, one entry per save it has got
function byHand() {
  const sent = [];
  return { sent, send: (patch, kept) => new Promise((ok, no) => sent.push({ patch, ok: () => ok({ ...kept, ...patch }), no: () => no(new Error()) })) };
}
const soon = () => new Promise((r) => setImmediate(r));

test("a switch pressed twice, both not saved, goes back to what the server has", async () => {
  const { sent, send } = byHand(), shown = [];
  let now = { hidden: false };
  const change = saver(send, (v, busy) => { now = v; shown.push([v.hidden, busy]); });
  const a = change({ hidden: true }, { was: now }), b = change({ hidden: false }, { was: now });
  a.catch(() => {}); b.catch(() => {});
  assert.equal(now.hidden, false);
  await soon();
  assert.equal(sent.length, 1); // one after another
  sent[0].no(); await soon();
  sent[1].no(); await soon();
  await assert.rejects(a); await assert.rejects(b);
  assert.deepEqual(shown.at(-1), [false, false]);
  // the other way round: on, then off again fails: it stays on
  const c = change({ hidden: true }, { was: now }), d = change({ hidden: false }, { was: now });
  d.catch(() => {});
  await soon(); sent[2].ok(); await c; await soon(); sent[3].no();
  await assert.rejects(d);
  assert.equal(now.hidden, true);
});

test("two of a list switched quickly are both kept, and one that fails doesn't take the other along", async () => {
  const { sent, send } = byHand();
  let now = { ids: [] };
  const change = saver(send, (v) => (now = v)), on = (id) => change(({ ids }) => ({ ids: [...ids, id] }), { was: now });
  const a = on("a"), b = on("b");
  assert.deepEqual(now.ids, ["a", "b"]);
  await soon(); sent[0].ok(); await a; await soon();
  assert.deepEqual(sent[1].patch, { ids: ["a", "b"] });
  sent[1].ok(); await b;
  const c = on("c"), d = on("d");
  c.catch(() => {});
  await soon(); sent[2].no(); await soon();
  assert.deepEqual(sent[3].patch, { ids: ["a", "b", "d"] });
  sent[3].ok(); await d;
  assert.deepEqual(now.ids, ["a", "b", "d"]);
});

test("a calendar's colour and its switch, changed together and not saved, both go back, also in a list read again", async () => {
  let list = [{ id: "s1", color: 3, hidden: false }];
  const change = sourceSaver(() => list), s = list[0];
  act = () => 500;
  const both = Promise.allSettled([change(s, { hidden: true }), change(s, { color: 5 })]);
  list = [{ id: "s1", color: 5, hidden: true }];
  assert.deepEqual((await both).map((r) => r.status), ["rejected", "rejected"]);
  assert.deepEqual(list[0], { id: "s1", color: 3, hidden: false });
  act = () => null;
});

test("reminder choices made quickly reach the server in order, each with the one before", async () => {
  act = () => null;
  await loadSettings();
  const off = (id) => saveSettings((now) => ({ off: [...now.off.filter((x) => x !== id), id] }));
  await Promise.all([saveSettings({ timed: [5] }), saveSettings({ timed: [15] }), off("x"), off("y")]);
  assert.deepEqual(settings.timed, [15]);
  assert.deepEqual(settings.off.slice(-2), ["x", "y"]);
  assert.deepEqual([remind.settings.timed, remind.settings.off], [settings.timed, settings.off]);
});

test("the same message again keeps one pop-up; one with a button is never replaced", () => {
  noNotes();
  for (let i = 0; i < 5; i++) toast("Couldn't save that change", { message: "Try again in a moment.", level: "warn" });
  assert.equal(notes.toasts.length, 1);
  toast("Couldn't save that change", { message: "Another reason.", level: "warn" });
  assert.equal(notes.toasts.length, 2);
  for (let i = 0; i < 2; i++) toast("The event wasn't saved", { action: { label: "Open again", run() {} } });
  assert.equal(notes.toasts.length, 4);
  noNotes();
});

test("something that failed on this computer doesn't blame the server", async () => {
  noNotes();
  await save(Promise.reject(new Error()), { message: "Try again in a moment." });
  assert.equal(notes.toasts[0].message, "Try again in a moment.");
  noNotes();
});

test("turning reminders off when the server can't let go of this browser: said, and they stay on", async () => {
  let gone = 0;
  const sub = { endpoint: "https://push.example/1", unsubscribe: async () => { gone++; return true; } };
  Object.defineProperty(globalThis.navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => sub } }) } });
  Object.assign(remind, { on: true, how: "push" });
  act = () => 500;
  await assert.rejects(turnOff());
  assert.deepEqual([remind.on, remind.busy, gone], [true, false, 0]);
  act = (k) => (k === "DELETE /api/reminders/push" ? { ok: true } : null);
  await turnOff();
  assert.deepEqual([remind.on, gone], [false, 1]);
  act = () => null; remind.how = "inpage";
  delete globalThis.navigator.serviceWorker;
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

test("while signed out no unsaved event is named; the same person gets it back after signing in, nobody else", async () => {
  const { session } = await import("../src/core/server.js"), { dismissToast } = await import("../src/stores/notes.js");
  const said = () => notes.toasts.map((t) => [t.title, t.message, !!t.action]);
  const neutral = ["An event wasn't saved", "Sign in to open it again.", false], named = ["The event wasn't saved", "“Walk”", true];
  const form = (title) => ({ mode: "new", ev: {}, f: { title } });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    for (const [who, before] of [["me", false], ["me", true], ["other", false], ["other", true]]) {
      notes.toasts = []; store.set("calendar:user", "me"); session.status = "in";
      toast("Planned “Secret”");
      if (before) notSaved(form("Walk")); // (its pop-up is up when the sign-in ends)
      session.status = "out";
      if (!before) notSaved(form("Walk"), Object.assign(new Error("no"), { status: 401 }), "Couldn't save it.");
      assert.deepEqual(said(), [neutral]);
      mock.timers.tick(60 * 60_000);
      assert.deepEqual(said(), [neutral]);
      if (before) dismissToast(notes.toasts[0].id); // (the note put away, the form is still there)
      store.set("calendar:user", who); session.status = "in";
      assert.deepEqual(said(), who === "me" ? [named] : []);
      if (who !== "me") continue;
      unfinished.value = null; notes.toasts[0].action.run();
      assert.equal(unfinished.value.f.title, "Walk");
    }
    // one put away before the sign-in ended doesn't come back
    notes.toasts = []; store.set("calendar:user", "me"); notSaved(form("Gone")); dismissToast(notes.toasts[0].id);
    session.status = "out"; assert.deepEqual(said(), []);
    session.status = "in"; assert.deepEqual(said(), []);
  } finally { mock.timers.reset(); session.status = "unknown"; notes.toasts = []; store.delete("calendar:user"); unfinished.value = null; }
});
