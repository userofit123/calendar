import { test } from "node:test";
import assert from "node:assert/strict";
import { justSaved, toShow, unread, withSaved } from "../src/lib/reading.js";

const ev = (src, uid, at, title = uid, rid) => ({ src, uid, at, end: at + 1, title, rid });
const says = (l) => l.map((e) => `${e.src} ${e.title} ${e.at}`);
const days = { from: 0, to: 100 }, later = () => performance.now() + 1;
const show = (got, shown, behind, more = {}) => says(toShow(got, [shown, []], new Set(behind), { ...days, asked: later(), ...more }));

test("a calendar being read, or that can't be read, is unread; one with too much to show is read", () => {
  assert.deepEqual([...unread([{ pending: ["a"], failed: [{ id: "b", error: "timeout", stale: true }] }, { failed: [{ id: "c", error: "too-big", part: true }, { id: "d", error: "key" }] }])], ["a", "b", "d"]);
});

test("a change saved here is laid over every answer until its calendar is read, and then what was read counts", () => {
  const old = [ev("home", "dentist", 14, "Dentist", 14), ev("work", "call", 15)];
  justSaved(ev("home", "dentist", 14, "Dentist", 14), { title: "Dentist, moved", at: 16, end: 17 });
  for (let i = 0; i < 3; i++) assert.deepEqual(show(old, old, ["home"]), ["work call 15", "home Dentist, moved 16"]);
  assert.deepEqual(says(withSaved(old)), ["home Dentist, moved 16", "work call 15"]);
  // an answer asked for before the change says nothing about it
  assert.deepEqual(show(old, old, [], { asked: -1 }), ["work call 15", "home Dentist, moved 16"]);
  // changed elsewhere since
  assert.deepEqual(show([ev("home", "dentist", 18, "Dentist, elsewhere", 18)], old, []), ["home Dentist, elsewhere 18"]);
  assert.deepEqual(show(old, [], ["home"]), ["home Dentist 14", "work call 15"], "and the change isn't laid over anything any more");
});

test("deleted elsewhere: gone once its calendar is read", () => {
  const old = [ev("home", "gone", 14)];
  justSaved(old[0], { at: 16, end: 17 });
  assert.deepEqual(show(old, old, ["home"]), ["home gone 16"]);
  assert.deepEqual(show([], [ev("home", "gone", 16)], []), []);
});

test("the last of two changes counts, only that time of a repeating event moves, and one moved to other days goes", () => {
  const got = [1, 2, 3].map((d) => ev("home", "run", d, "run", `r${d}`));
  justSaved(got[1], { at: 5, end: 6 }); justSaved(got[1], { at: 7, end: 8 });
  assert.deepEqual(show(got, got, ["home"]), ["home run 1", "home run 3", "home run 7"]);
  justSaved(got[1], { at: 200, end: 201 });
  assert.deepEqual(show(got, got, ["home"]), ["home run 1", "home run 3"]);
  assert.deepEqual(show(got, [], []), ["home run 1", "home run 2", "home run 3"]);
});

test("events of a calendar not in the answer yet stay, each once, also two with the same name and start", () => {
  const twins = [ev("link", "x", 1, "A", 1), ev("link", "x", 1, "B", 1)];
  const both = (got, lists) => says(toShow(got, lists, new Set(["link"]), { ...days, asked: later() }));
  assert.deepEqual(both([], [twins, twins.map((e) => ({ ...e }))]), ["link A 1", "link B 1"]);
  assert.deepEqual(both(twins, [twins, twins]), ["link A 1", "link B 1"]);
  assert.deepEqual(both([ev("work", "call", 0)], [[...twins, ev("link", "far", 300)], []]), ["work call 0", "link A 1", "link B 1"]);
  const a = ev("link", undefined, 1, "A"), b = ev("link", undefined, 2, "A");
  assert.equal(both([a, b], [[{ ...a }], []]).length, 2);
});
