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

// dayMap (every day's events in one pass) gives each day exactly what eventsOn gives it, in the same order:
// timed, overnight, ending at midnight, zero-length, whole-day and many-day events, across a clock change.
test("dayMap matches eventsOn day by day", async () => {
  const { dayMap, eventsOn, addDays, startOfDay, dayKey } = await import("../src/lib/calendar.js");
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const from = startOfDay(new Date(2026, 2, 1).getTime()), days = 90, list = [];
  for (let i = 0; i < 400; i++) {
    const d = addDays(from, Math.floor(rnd() * days) - 10), kind = i % 6;
    if (kind === 0) list.push({ allDay: true, day: dayKey(d), endDay: dayKey(addDays(d, 1 + (i % 4))), at: d, title: "Whole " + i, so: i % 3, pri: i % 4 });
    else if (kind === 1) { const at = d + 22 * 3600_000; list.push({ at, end: at + 5 * 3600_000, title: "Night " + i }); }
    else if (kind === 2) { const at = d + 23 * 3600_000; list.push({ at, end: addDays(d, 1), title: "To midnight " + i }); }
    else if (kind === 3) { const at = d + 9 * 3600_000; list.push({ at, end: at, title: "Moment " + i }); }
    else if (kind === 4) { const at = d + 8 * 3600_000; list.push({ at, end: at + 3 * 86_400_000, title: "Trip " + i }); }
    else { const at = d + Math.floor(rnd() * 20) * 3600_000; list.push({ at, end: at + 3600_000, title: (i % 2 ? "B" : "A") + " meeting" }); }
  }
  const to = addDays(from, days), map = dayMap(list, from, to);
  for (let d = from; d < to; d = addDays(d, 1)) assert.deepEqual((map.get(d) ?? []).map((e) => e.title), eventsOn(list, d).map((e) => e.title), new Date(d).toDateString());
  assert.equal([...map.keys()].some((d) => d < from || d >= to), false);
});
