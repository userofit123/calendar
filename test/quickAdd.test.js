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
  assert.equal(r.cal, "f"); assert.equal(r.where, "Cafe Luna"); assert.equal(r.title, "dinner"); assert.equal(r.with, "Casey"); assert.equal(r.from, "20:00");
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
  assert.deepEqual(q("Call mom"), { title: "Call mom", day: null, endDay: null, from: null, to: null, allDay: false, where: null, cal: null, with: null, notes: null });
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

// R: "Hair appointment in the mall with Alex" stayed the whole name
test("a place after 'in the', who it's with, and a calendar named by a word", () => {
  const cals = [{ id: "w", name: "Work" }, { id: "a", name: "Appointment" }];
  const r = quickAdd("Hair appointment in the mall with Alex", { calendars: cals });
  assert.deepEqual([r.title, r.where, r.with, r.cal], ["Hair appointment", "the mall", "Alex", "a"]);
  const s = quickAdd("Hair appointment with Alex in the mall tomorrow at 10am", { calendars: cals, now: new Date(2026, 11, 20, 9).getTime() });
  assert.deepEqual([s.title, s.where, s.with, s.cal, s.from], ["Hair appointment", "the mall", "Alex", "a", "10:00"]);
  assert.equal(quickAdd("meeting in Leeds").where, "Leeds");
  // "in" that isn't a place stays in the name
  assert.deepEqual([quickAdd("check in call").title, quickAdd("check in call").where], ["check in call", null]);
  assert.equal(quickAdd("plug in charger").where, null);
  // a calendar's name in plural matches too; with one calendar there's nothing to pick
  assert.equal(quickAdd("dentist appointments", { calendars: cals }).cal, "a");
  assert.equal(quickAdd("work lunch", { calendars: [{ id: "w", name: "Work" }] }).cal, null);
});

// R's own sentences, and the same with commas (R: "it should work without commas, and with them too")
test("R's sentences: the name, the place, who it's with, typos", () => {
  const cals = [{ id: "w", name: "Work" }, { id: "a", name: "Appointment" }], now = new Date(2026, 11, 20, 9).getTime(), tmw = new Date(2026, 11, 21).getTime();
  const r = quickAdd("doctros appointemnt tomorrow at 11:00 at the mall with david", { calendars: cals, now });
  assert.deepEqual([r.title, r.where, r.with, r.day, r.from, r.to, r.cal], ["doctros appointemnt", "the mall", "david", tmw, "11:00", "12:00", "a"]);
  const t = quickAdd("Dentist tomorow at 9am in the mall with Casey", { calendars: cals, now });
  assert.deepEqual([t.title, t.where, t.with, t.day, t.from], ["Dentist", "the mall", "Casey", tmw, "09:00"]);
  assert.equal(quickAdd("Dentist tommorow 9am", { now }).day, tmw);
  // commas: each part read on its own
  const c = quickAdd("Hair appointment, the mall, with Alex, tomorrow 10am", { calendars: cals, now });
  assert.deepEqual([c.title, c.where, c.with, c.day, c.from, c.cal], ["Hair appointment", "the mall", "Alex", tmw, "10:00", "a"]);
  const d = quickAdd("Lunch, with Casey and Jordan, at Cafe Luna, fri 1pm", { now });
  assert.deepEqual([d.title, d.where, d.with, d.from], ["Lunch", "Cafe Luna", "Casey and Jordan", "13:00"]);
  // a comma in a plain sentence's name doesn't break it
  assert.equal(quickAdd("Pick up milk, eggs", { now }).title, "Pick up milk");
});

// R (0.4.12): "for sams birthday" and the time went into the place, the time was lost, a comma stayed in the name, and
// any time written any way should work. Each of R's sentences, then more written the ways people do.
test("R's laser tag sentences, with and without commas", () => {
  const now = new Date(2026, 11, 20, 12).getTime(), jan1 = new Date(2027, 0, 1).getTime();
  const q = (t) => quickAdd(t, { now, calendars: [{ id: "e", name: "Events" }, { id: "a", name: "Appointment" }] });
  const a = q("laser tag at fun park in springfield, janury 1st, for sams birthday.");
  assert.deepEqual([a.title, a.where, a.day, a.from, a.notes], ["laser tag", "fun park, springfield", jan1, null, "For sams birthday"]);
  const b = q("Laser tag, january 1st, 11am, at Fun Park springfield, for sams birthday");
  assert.deepEqual([b.title, b.where, b.day, b.from, b.to, b.notes], ["Laser tag", "Fun Park springfield", jan1, "11:00", "12:00", "For sams birthday"]);
  const c = q("laser tag, fun park springfield, january 1st, at 12:00, leave the house at 11:00, for Sams birthday");
  assert.deepEqual([c.title, c.where, c.day, c.from, c.notes], ["laser tag", "fun park springfield", jan1, "12:00", "Leave the house at 11:00\nFor Sams birthday"]);
  const d = q("laser tag at fun park in springfield on january 1st at 11am for sams birthday");
  assert.deepEqual([d.title, d.where, d.day, d.from, d.notes], ["laser tag", "fun park, springfield", jan1, "11:00", "For sams birthday"]);
});

test("a time written any way, anywhere in the sentence", () => {
  const t = (s) => quickAdd(s, { now: new Date(2026, 11, 20, 8).getTime() }).from;
  assert.equal(t("party 12am"), "00:00");
  assert.equal(t("lunch 12pm"), "12:00");
  assert.equal(t("brunch 11am"), "11:00");
  assert.equal(t("class 2pm"), "14:00");
  assert.equal(t("call 2:30pm"), "14:30");
  assert.equal(t("meeting 12:00"), "12:00");
  assert.equal(t("meeting 14:20"), "14:20");
  assert.equal(t("meeting at 14:20"), "14:20");
  assert.equal(t("14:20 meeting"), "14:20");
  assert.equal(t("at 14:20 team sync tomorrow"), "14:20");
  assert.equal(t("picnic at noon"), "12:00");
  assert.equal(t("call mom at 7"), "07:00");
  assert.equal(t("bus 11 am"), "11:00");
});

test("more sentences, the ways people type them", () => {
  const now = new Date(2026, 11, 20, 8).getTime(), q = (s) => quickAdd(s, { now });
  const day = (m, d) => new Date(m === 1 ? 2027 : 2026, m - 1, d).getTime();
  let r = q("Dinner with Alex at 20:30 tomorrow at Cafe Luna");
  assert.deepEqual([r.title, r.with, r.where, r.from, r.day, r.notes], ["Dinner", "Alex", "Cafe Luna", "20:30", day(12, 21), "With Alex"]);
  r = q("Meeting 14:20 to 15:00 at the office");
  assert.deepEqual([r.title, r.from, r.to, r.where], ["Meeting", "14:20", "15:00", "the office"]);
  r = q("Doctor tomorow 9:15am in the clinic");
  assert.deepEqual([r.title, r.from, r.day, r.where], ["Doctor", "09:15", day(12, 21), "the clinic"]);
  r = q("Haircut, friday, 2:30pm, at Barber Shop");
  assert.deepEqual([r.title, r.from, r.day, r.where], ["Haircut", "14:30", day(12, 25), "Barber Shop"]);
  r = q("Flight at 06:05 on jan 3 for 3h");
  assert.deepEqual([r.title, r.from, r.to, r.day], ["Flight", "06:05", "09:05", day(1, 3)]);
  r = q("Party at Casey's place, sat, 8pm, with Jordan, bring snacks");
  assert.deepEqual([r.title, r.where, r.from, r.day, r.notes], ["Party", "Casey's place", "20:00", day(12, 26), "With Jordan\nBring snacks"]);
  r = q("check in at Hotel Dan, tomorrow 3pm");
  assert.deepEqual([r.title, r.where, r.from], ["check in", "Hotel Dan", "15:00"]);
  r = q("Sam's birthday party, the 1st, 5pm, in Leeds");
  assert.deepEqual([r.title, r.where, r.from, r.day], ["Sam's birthday party", "Leeds", "17:00", day(1, 1)]);
  r = q("Swimming for 1h at 7am");
  assert.deepEqual([r.title, r.from, r.to, r.notes], ["Swimming", "07:00", "08:00", null]);
  r = q("Frida's recital, dec 28, 6pm");
  assert.deepEqual([r.title, r.day, r.from], ["Frida's recital", day(12, 28), "18:00"]);
  r = q("pick up milk, eggs");
  assert.deepEqual([r.title, r.where, r.notes], ["pick up milk", null, "Eggs"]);
  r = q("Gym 7am.");
  assert.deepEqual([r.title, r.from], ["Gym", "07:00"]);
});
