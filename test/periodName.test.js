import { test } from "node:test";
import assert from "node:assert/strict";
import { periodName, timeOn, timesOn, whenText, noPlaceText, fromKey, atTime, timeOf } from "../src/lib/calendar.js";

const now = atTime("2026-12-31", "10:00"), day = (k) => fromKey(k);
const say = (t, o) => new Date(t).toLocaleDateString(undefined, o);

test("the bar's name of a day has its year when it isn't this one, in every form", () => {
  for (const f of [0, 1, 2, 3]) {
    assert.match(periodName("day", day("2028-01-01"), 1, f, now), /2028/);
    assert.doesNotMatch(periodName("day", day("2026-01-01"), 1, f, now), /2026/);
  }
});

test("no form of the bar's name is longer than the one before, and the last is shorter, on two lines", () => {
  const longest = (s) => Math.max(...s.split("\n").map((x) => x.length));
  for (const [view, from, days] of [["month", "2026-09-01", 1], ["day", "2026-09-30", 1], ["day", "2027-09-29", 1], ["week", "2026-09-28", 7], ["week", "2027-09-30", 3]]) {
    const [a, b, c] = [0, 1, 2].map((f) => periodName(view, day(from), days, f, now));
    assert.ok(longest(a) >= longest(b) && longest(b) > longest(c), `${a} | ${b} | ${c}`);
    assert.equal(c.split("\n").length, 2);
  }
});

test("where short months are long, the narrowest name says its days in numbers, the year still there", () => {
  const n = { month: "numeric", day: "numeric" };
  assert.equal(periodName("week", day("2027-12-30"), 7, 3, now), `${say(day("2027-12-30"), n)} –\n${say(day("2028-01-05"), { ...n, year: "numeric" })}`);
  assert.equal(periodName("day", day("2028-01-01"), 1, 3, now), `${say(day("2028-01-01"), n)}\n2028`);
  assert.equal(periodName("month", day("2026-09-01"), 1, 3, now), periodName("month", day("2026-09-01"), 1, 2, now));
});

test("a range within one month is named as its month, one across two with both days", () => {
  assert.equal(periodName("week", day("2026-12-07"), 7, 0, now), periodName("month", day("2026-12-01"), 1, 0, now));
  const o = { month: "short", day: "numeric" };
  assert.equal(periodName("week", day("2026-12-31"), 3, 1, now), `${say(day("2026-12-31"), o)} – ${say(day("2027-01-02"), o)}`);
  assert.match(periodName("week", day("2027-12-30"), 3, 1, now), /2028/); // (none of it in this year)
});

test("an event past midnight says when it begins on its first day and when it ends on the next", () => {
  const party = { at: atTime("2026-12-31", "21:00"), end: atTime("2027-01-01", "02:00") }, a = day("2026-12-31"), b = day("2027-01-01");
  assert.equal(timeOn(party, a), timeOf(party.at));
  assert.equal(timeOn(party, b), `Until ${timeOf(party.end)}`);
  assert.equal(timesOn(party, a), `${timeOf(party.at)} – ${timeOf(party.end)}`);
  assert.equal(timesOn(party, b), `Until ${timeOf(party.end)}`);
  assert.equal(timesOn({ at: party.at, end: party.at }, a), timeOf(party.at));
});

test("an event in another year is said with its year", () => {
  const y = new Date().getFullYear(), e = (n) => ({ at: new Date(y + n, 4, 5, 9).getTime(), end: new Date(y + n, 4, 5, 10).getTime() });
  assert.ok(whenText(e(1)).includes(String(y + 1)));
  assert.ok(!whenText(e(0)).includes(String(y)));
  assert.ok(whenText({ allDay: true, day: `${y + 1}-05-05`, endDay: `${y + 1}-05-06` }).includes(String(y + 1)));
});

test("New event with no calendars asks for one, and only says read only when there are some", () => {
  assert.doesNotMatch(Object.values(noPlaceText([])).join(" "), /read only/);
  assert.match(noPlaceText([{ id: "a", writable: false }]).message, /read only/);
  assert.doesNotMatch(Object.values(noPlaceText(null)).join(" "), /read only|don't have/);
});
