import { test } from "node:test";
import assert from "node:assert/strict";
import { weekReview, reviewDay } from "../src/lib/weekReview.js";

const from = new Date(2026, 11, 20).getTime(); // a Sunday
const at = (d, h, m = 0) => new Date(2026, 11, 20 + d, h, m).getTime();
const ev = (title, d, h1, h2) => ({ title, at: at(d, h1), end: at(d, h2) });

test("the week's events, its busiest day and its clashes", () => {
  const list = [ev("Gym", 2, 18, 19), { title: "Planning", at: at(2, 18), end: at(2, 18, 30) }, ev("Dinner", 2, 20, 21), ev("Dentist", 4, 9, 10),
    { title: "Trip", allDay: true, at: at(5, 0), end: at(7, 0) }, { title: "Task", task: true, at: at(1, 0), end: at(1, 0) }, ev("Last week", -3, 9, 10)];
  const r = weekReview(list, from);
  assert.equal(r.count, 5);
  assert.equal(r.tasks, 1);
  assert.equal(r.busiest.n, 3);
  assert.equal(r.busiest.day, new Date(2026, 11, 22).getTime());
  assert.deepEqual(r.clashes.map(([a, b]) => [a.title, b.title]), [["Planning", "Gym"]]);
});
test("events that only touch don't clash; only an empty week has no busiest day", () => {
  const r = weekReview([ev("A", 1, 9, 10), ev("B", 1, 10, 11)], from);
  assert.equal(r.clashes.length, 0);
  assert.equal(weekReview([ev("A", 1, 9, 10)], from).busiest.n, 1);
  assert.equal(weekReview([], from).busiest, null);
});
// R: 1 event and 6 tasks, 4 of them on one day, showed no busiest day (only timed events counted, 2 or more)
test("the busiest day counts events and tasks together, and on a tie the hours planned", () => {
  const task = (d) => ({ title: "T", task: true, at: at(d, 0), end: at(d, 0) });
  const r = weekReview([ev("Call", 1, 9, 10), task(3), task(3), task(3), task(3), task(4), task(5)], from);
  assert.deepEqual([r.busiest.day, r.busiest.events, r.busiest.tasks, r.busiest.n], [at(3, 0), 0, 4, 4]);
  const tie = weekReview([ev("Short", 1, 9, 10), ev("Long", 2, 9, 13)], from);
  assert.equal(tie.busiest.day, at(2, 0));
  assert.equal(weekReview([{ title: "Trip", allDay: true, at: at(2, 0), end: at(3, 0) }], from).busiest.events, 1);
});

test("free time: each day's hours from 8 to 20 that no event takes", () => {
  const r = weekReview([ev("A", 0, 9, 11), ev("B", 0, 10, 12), ev("C", 1, 7, 9)], from);
  // day 0: 12h less 9-12 (3h) = 9h; day 1: 12h less 8-9 (1h) = 11h; five free days of 12h
  assert.equal(r.free.minutes, (9 + 11 + 5 * 12) * 60);
  assert.equal(r.free.freest.minutes, 12 * 60);
});

test("the review's note comes on the week's first day as set (and the day after), not always Sunday", () => {
  const sun = new Date(2026, 11, 20), mon = new Date(2026, 11, 21), tue = new Date(2026, 11, 22), sat = new Date(2026, 11, 19);
  assert.equal(reviewDay(sun, 0), true); assert.equal(reviewDay(mon, 0), true); assert.equal(reviewDay(tue, 0), false);
  assert.equal(reviewDay(sun, 1), false); assert.equal(reviewDay(mon, 1), true); assert.equal(reviewDay(tue, 1), true);
  assert.equal(reviewDay(sat, 6), true); assert.equal(reviewDay(sun, 6), true); assert.equal(reviewDay(mon, 6), false);
});
