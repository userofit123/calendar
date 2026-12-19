import { test } from "node:test";
import assert from "node:assert/strict";
import { quickAdd, dateOrder } from "../src/lib/quickAdd.js";

// Saturday, December 19, 2026, 13:00
const now = new Date(2026, 11, 19, 13, 0).getTime();
const day = (y, m, d) => new Date(y, m - 1, d).getTime();
const cals = [{ id: "p", name: "Personal" }, { id: "f", name: "Family" }, { id: "w", name: "Work stuff" }];
const q = (t, o = {}) => quickAdd(t, { now, calendars: cals, ...o });

test("R's example: a name, tomorrow, a 24-hour time", () => {
  const r = q("dentist appointment tomorrow at 19:00");
  assert.equal(r.title, "dentist appointment");
  assert.equal(r.day, day(2026, 12, 20));
  assert.equal(r.from, "19:00"); assert.equal(r.to, "20:00");
});

test("12-hour times, ranges and how long", () => {
  assert.deepEqual([q("gym 7pm").from, q("gym 7pm").to], ["19:00", "20:00"]);
  assert.deepEqual([q("call 9-11am").from, q("call 9-11am").to], ["09:00", "11:00"]);
  assert.deepEqual([q("meeting from 9 to 10:30").from, q("meeting from 9 to 10:30").to], ["09:00", "10:30"]);
  assert.deepEqual([q("shift 19:00-20:30").from, q("shift 19:00-20:30").to], ["19:00", "20:30"]);
  assert.equal(q("run at 6:30 for 45 min").to, "07:15");
  assert.equal(q("trip at 10 for 2.5h").to, "12:30");
});

test("days: weekdays, next, in N days, dates in your order", () => {
  assert.equal(q("lunch fri 1pm").day, day(2026, 12, 25));
  assert.equal(q("lunch sat 1pm").day, day(2026, 12, 19));
  assert.equal(q("lunch next sat").day, day(2026, 12, 26));
  assert.equal(q("review in 3 days").day, day(2026, 12, 22));
  assert.equal(q("party 24 dec").day, day(2026, 12, 24));
  assert.equal(q("party dec 31st").day, day(2026, 12, 31));
  assert.equal(q("trip 3 jan").day, day(2027, 1, 3)); // gone by this year: next year's
  assert.equal(q("vet 5/1").day, day(2027, 1, 5)); // day/month
  assert.equal(q("vet 1/5", { order: "mdy" }).day, day(2027, 1, 5)); // month/day
  assert.equal(q("exam 2/3/2027").day, day(2027, 3, 2));
  assert.equal(q("the day after tomorrow dinner").day, day(2026, 12, 21));
});

test("#calendar, a place after at, all day", () => {
  const r = q("dinner with Casey tomorrow at 8pm at Cafe Luna #fam");
  assert.equal(r.cal, "f"); assert.equal(r.where, "Cafe Luna"); assert.equal(r.title, "dinner with Casey"); assert.equal(r.from, "20:00");
  assert.equal(q("plan #stuff").cal, "w");
  assert.equal(q("plan #nothing").cal, null);
  assert.equal(q("plan #nothing").title, "plan #nothing");
  const a = q("holiday dec 24 all day");
  assert.equal(a.allDay, true); assert.equal(a.from, null); assert.equal(a.day, day(2026, 12, 24));
});

test("a number that isn't a time stays in the name; a time with no day is today", () => {
  assert.equal(q("buy 3 tickets").title, "buy 3 tickets");
  assert.equal(q("buy 3 tickets").from, null);
  const r = q("standup at 9:30");
  assert.equal(r.day, day(2026, 12, 19)); assert.equal(r.title, "standup");
  const late = q("party 23:30");
  assert.equal(late.to, "00:30"); assert.equal(late.endDay, day(2026, 12, 20));
});

test("nothing found: just the name", () => {
  assert.deepEqual(q("Call mom"), { title: "Call mom", day: null, endDay: null, from: null, to: null, allDay: false, where: null, cal: null });
});

test("the date order comes from the language", () => {
  assert.equal(dateOrder("en-US"), "mdy");
  assert.equal(dateOrder("en-GB"), "dmy");
});

test("the examples asked about: tomorrow at 9am, at 19:00, #calendar", () => {
  const now = new Date(2026, 11, 19, 17, 0).getTime(), cals = [{ id: "w", name: "Work" }, { id: "f", name: "Family" }];
  const a = quickAdd("shopping tomorrow at 9am", { now });
  assert.equal(a.title, "shopping"); assert.equal(new Date(a.day).getDate(), 20); assert.equal(a.from, "09:00"); assert.equal(a.to, "10:00");
  const b = quickAdd("dentist at 19:00", { now });
  assert.equal(b.title, "dentist"); assert.equal(new Date(b.day).getDate(), 19); assert.equal(b.from, "19:00");
  const c = quickAdd("dinner tomorrow at 20:00 #fam", { now, calendars: cals });
  assert.equal(c.title, "dinner"); assert.equal(c.cal, "f"); assert.equal(c.from, "20:00");
});
