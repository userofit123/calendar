// Moving an event to another day by dragging it (src/lib/calendarMove.js): what the screen shows, and what is saved.
process.env.TZ = "America/New_York"; // (a place whose clock changes)
import { test } from "node:test";
import assert from "node:assert/strict";
import "vue"; // (before the stand-ins below: it looks at the page as it loads)

const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
def("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
def("window", globalThis);
def("location", { href: "http://calendar.local/" });
def("document", { hidden: false, addEventListener() {}, createElement: () => ({}) });
def("addEventListener", () => {}); def("dispatchEvent", () => {});
let sent = [], answer = [200, {}], onAsk = () => {};
def("fetch", async (url, o) => { sent.push([o.method, url, JSON.parse(o.body)]); onAsk(); return new Response(JSON.stringify(answer[1]), { status: answer[0] }); });
const { canShift, shiftEvent, shiftedDays } = await import("../src/lib/calendarMove.js");

const SOURCES = [{ id: "home", kind: "dav", writable: true }, { id: "link", kind: "ics" }, { id: "tasks", kind: "focus" }];
const at = (m, d, h = 0) => new Date(2027, m - 1, d, h).getTime();
const walk = (more) => ({ src: "home", ref: "/a.ics", uid: "a", title: "Walk", at: at(3, 13, 10), end: at(3, 13, 11), ...more });
const task = () => ({ src: "tasks", uid: "focus-t1", task: true, title: "Send it", allDay: true, day: "2027-03-13", endDay: "2027-03-14", at: at(3, 13), end: at(3, 14) });
function reset(code = 200, body = {}) { sent = []; answer = [code, body]; onAsk = () => {}; }

test("only what can be changed can be dragged", () => {
  assert.equal(canShift(walk(), SOURCES), true);
  assert.equal(canShift(task(), SOURCES), true);
  assert.equal(canShift(walk({ src: "link" }), SOURCES), false, "a web link is read only");
  assert.equal(canShift(walk({ src: "gone" }), SOURCES), false);
  assert.equal(canShift(walk({ ref: null }), SOURCES), false, "not in the calendar yet");
});

test("the days it would cover are marked while it is dragged", () => {
  assert.deepEqual(shiftedDays(walk(), 2), [at(3, 15)]);
  assert.deepEqual(shiftedDays(walk({ at: at(3, 12, 22), end: at(3, 13, 2) }), 1), [at(3, 13), at(3, 14)], "past midnight: two days");
});

test("an event keeps its time on the clock, also over a clock change, and shows on its new day before the answer is in", async () => {
  reset();
  const ev = walk(); let shown = null;
  onAsk = () => (shown = ev.at);
  await shiftEvent(ev, 1, SOURCES);
  assert.equal(shown, at(3, 14, 10));
  assert.deepEqual([ev.at, ev.end], [at(3, 14, 10), at(3, 14, 11)]);
  const [method, url, body] = sent[0];
  assert.deepEqual([method, url, body.ref, body.at, body.end, body.scope], ["PUT", "api/calendar/event", "/a.ics", at(3, 14, 10), at(3, 14, 11), "all"]);
});

test("a whole-day event moves by its days; of a repeating one, just that time", async () => {
  reset();
  const ev = walk({ allDay: true, day: "2027-03-30", endDay: "2027-04-01", at: at(3, 30), end: at(4, 1), rep: true, rid: "x" });
  await shiftEvent(ev, -3, SOURCES);
  assert.deepEqual([ev.day, ev.endDay], ["2027-03-27", "2027-03-29"]);
  const { day, endDay, scope, rid, repeat } = sent[0][2];
  assert.deepEqual([day, endDay, scope, rid, repeat], ["2027-03-27", "2027-03-29", "one", "x", "keep"], "and it goes on repeating");
});

test("a move that isn't saved goes back, and says why", async () => {
  for (const [code, error, why] of [[409, "changed", /changed somewhere else/], [404, "not-found", /isn't there any more/], [502, "login", /refused the password/]]) {
    reset(code, { error });
    const ev = walk(), was = { ...ev };
    await assert.rejects(shiftEvent(ev, 5, SOURCES), { message: why });
    assert.deepEqual(ev, { ...was, day: undefined, endDay: undefined }, error);
  }
});

test("a Priore task's due day is changed in Priore, or it goes back", async () => {
  reset();
  await shiftEvent(task(), 2, SOURCES);
  assert.deepEqual(sent, [["PATCH", "api/calendar/priore-task", { src: "tasks", id: "t1", due: at(3, 15) }]]);
  reset(403, { error: "read-only" });
  const ev = task();
  await assert.rejects(shiftEvent(ev, 2, SOURCES), { message: "Priore doesn't let this task's date change." });
  assert.deepEqual([ev.day, ev.at], ["2027-03-13", at(3, 13)]);
});
