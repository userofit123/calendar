import { test } from "node:test";
import assert from "node:assert/strict";
import { rangePieces, joinPieces, RANGE_MAX, dayOfSpan, atTime, openAt } from "../src/lib/calendar.js";

test("a long range is asked for in pieces the server takes whole", () => {
  const day = 86400_000, from = 0, to = 549 * day;
  const ps = rangePieces(from, to);
  assert.equal(ps[0][0], from);
  assert.equal(ps.at(-1)[1], to);
  for (const [a, b] of ps) assert.ok(b - a <= RANGE_MAX && b > a);
  for (let i = 1; i < ps.length; i++) assert.equal(ps[i][0], ps[i - 1][1]);
  assert.deepEqual(rangePieces(5, 5), []);
});

test("an event that crosses a cut is kept once", () => {
  const a = { src: "w", uid: "x", at: 10 }, b = { src: "w", uid: "x", at: 20 }, c = { src: "p", uid: "d", day: "2026-12-01" };
  assert.deepEqual(joinPieces([[a, c], [{ ...a }, b], [{ ...c }], null]), [a, c, b]);
});

test("which day of a long event a day is", () => {
  const trip = { allDay: true, day: "2026-12-26", endDay: "2026-12-28" }; // Sat and Sun
  assert.deepEqual(dayOfSpan(trip, atTime("2026-12-26")), [1, 2]);
  assert.deepEqual(dayOfSpan(trip, atTime("2026-12-27")), [2, 2]);
  assert.deepEqual(dayOfSpan({ allDay: true, day: "2026-12-26" }, atTime("2026-12-26")), [1, 1]);
  const timed = { at: atTime("2026-03-27", "20:00"), end: atTime("2026-03-30", "08:00") };
  assert.deepEqual(dayOfSpan(timed, atTime("2026-03-29")), [3, 4]);
});

test("a day grid never opens with an event cut at the top (D-21)", () => {
  assert.equal(openAt([], 800), 800);
  assert.equal(openAt([{ top: 750, height: 60 }], 800), 750); // lunch 12:30-13:30, opening at 13:20
  assert.equal(openAt([{ top: 700, height: 70 }, { top: 750, height: 60 }], 800), 700); // and one under it
  assert.equal(openAt([{ top: 900, height: 60 }], 800), 800);
  assert.equal(openAt([{ top: 800, height: 60 }], 800), 800); // starting right there isn't cut
  // a long or overnight event doesn't take the view more than `reach` up: it stays cut
  assert.equal(openAt([{ top: 0, height: 900 }], 800, 600), 800);
  assert.equal(openAt([{ top: 480, height: 600 }], 800, 240), 800); // 8:00-18:00 at 13:20, a 4h screen
  assert.equal(openAt([{ top: 750, height: 60 }, { top: 0, height: 900 }], 800, 600), 750);
});
