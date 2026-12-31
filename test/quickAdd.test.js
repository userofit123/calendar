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

// How phrases are read, typed on the same Saturday, dates day first. Each result:
// "name | day[..end day] | from-to | place | notes ("/" between lines)"
const PHRASES = [
  ["football match tomorrow 7pm","football match | 2026-12-20 | 19:00-20:00 |  | "],
  ["marsh walk sunday","marsh walk | 2026-12-20 | - |  | "],
  ["march 5 parade","parade | 2027-3-5 | - |  | "],
  ["match 5","match 5 | - | - |  | "],
  ["janury 5"," | 2027-1-5 | - |  | "],
  ["febuary 14 dinner","dinner | 2027-2-14 | - |  | "],
  ["dinner tomorow 8pm","dinner | 2026-12-20 | 20:00-21:00 |  | "],
  ["tommorow 9am gym","gym | 2026-12-20 | 09:00-10:00 |  | "],
  ["saturdy brunch","brunch | 2026-12-19 | - |  | "],
  ["gym mondays","gym | 2026-12-21 | - |  | "],
  ["ice cream sundae","ice cream sundae | - | - |  | "],
  ["money talk at 3","money talk | 2026-12-19 | 03:00-04:00 |  | "],
  ["summer party","summer party | - | - |  | "],
  ["monthly review 24/1","monthly review | 2027-1-24 | - |  | "],
  ["mayday 5","mayday 5 | - | - |  | "],
  ["marching band 7pm","marching band | 2026-12-19 | 19:00-20:00 |  | "],
  ["call June 5pm","call June | 2026-12-19 | 17:00-18:00 |  | "],
  ["may 5 lunch","lunch | 2027-5-5 | - |  | "],
  ["june 3rd picnic","picnic | 2027-6-3 | - |  | "],
  ["lunch with August","lunch | - | - |  | With August"],
  ["room 12 at 14:20","room 12 | 2026-12-19 | 14:20-15:20 |  | "],
  ["30 feb dinner at 7pm","30 feb dinner | 2026-12-19 | 19:00-20:00 |  | "],
  ["meet 2 at 3","meet 2 | 2026-12-19 | 03:00-04:00 |  | "],
  ["for 2 people dinner at 8pm"," | 2026-12-19 | 20:00-21:00 |  | For 2 people dinner"],
  ["for 90 min call at 9","call | 2026-12-19 | 09:00-10:30 |  | "],
  ["buy 3 tickets","buy 3 tickets | - | - |  | "],
  ["dentist 12am","dentist | 2026-12-19 | 00:00-01:00 |  | "],
  ["lunch 12pm","lunch | 2026-12-19 | 12:00-13:00 |  | "],
  ["train 00:15","train | 2026-12-19 | 00:15-01:15 |  | "],
  ["closing 24:00","closing | 2026-12-19 | 00:00-01:00 |  | "],
  ["meeting 25:00","meeting 25:00 | - | - |  | "],
  ["standup 9:30","standup | 2026-12-19 | 09:30-10:30 |  | "],
  ["run 6.45am","run | 2026-12-19 | 06:45-07:45 |  | "],
  ["meeting 9am-5","meeting | 2026-12-19 | 09:00-17:00 |  | "],
  ["meeting from 10 to 2","meeting | 2026-12-19 | 10:00-14:00 |  | "],
  ["meeting 9-17","meeting 9-17 | - | - |  | "],
  ["work from 9 to 5","work | 2026-12-19 | 09:00-17:00 |  | "],
  ["from 17 to 9 on call","call | 2026-12-19..2026-12-20 | 17:00-09:00 |  | "],
  ["shift 22:00-06:00","shift | 2026-12-19..2026-12-20 | 22:00-06:00 |  | "],
  ["shift 10:00-02:00","shift | 2026-12-19..2026-12-20 | 10:00-02:00 |  | "],
  ["night shift 10pm-6","night shift | 2026-12-19..2026-12-20 | 22:00-06:00 |  | "],
  ["party 9pm to 2","party | 2026-12-19..2026-12-20 | 21:00-02:00 |  | "],
  ["meeting 11-12pm","meeting | 2026-12-19 | 11:00-12:00 |  | "],
  ["lunch 12-2pm","lunch | 2026-12-19 | 12:00-14:00 |  | "],
  ["call 11-1pm","call | 2026-12-19 | 11:00-13:00 |  | "],
  ["talk 11am to 1pm","talk | 2026-12-19 | 11:00-13:00 |  | "],
  ["party 11pm-1am","party | 2026-12-19..2026-12-20 | 23:00-01:00 |  | "],
  ["vigil 12-1am","vigil | 2026-12-19 | 00:00-01:00 |  | "],
  ["lunch from 12 to 1","lunch | 2026-12-19 | 12:00-13:00 |  | "],
  ["dinner 7-9pm","dinner | 2026-12-19 | 19:00-21:00 |  | "],
  ["call 9-11am","call | 2026-12-19 | 09:00-11:00 |  | "],
  ["class from 9 to 10:30","class | 2026-12-19 | 09:00-10:30 |  | "],
  ["Lunch 12-1","Lunch 12-1 | - | - |  | "],
  ["room 3-4 tomorrow","room 3-4 | 2026-12-20 | - |  | "],
  ["room 3 4 from 2 to 4","room 3 4 | 2026-12-19 | 02:00-04:00 |  | "],
  ["picnic at noon","picnic | 2026-12-19 | 12:00-13:00 |  | "],
  ["party at midnight","party | 2026-12-19 | 00:00-01:00 |  | "],
  ["review in 3 days","review | 2026-12-22 | - |  | "],
  ["trip in 2 weeks","trip | 2027-1-2 | - |  | "],
  ["dentist 31/12","dentist | 2026-12-31 | - |  | "],
  ["dentist 31 dec 9am","dentist | 2026-12-31 | 09:00-10:00 |  | "],
  ["exam 2/3/2027","exam | 2027-3-2 | - |  | "],
  ["concert 5/1/27 20:00","concert | 2027-1-5 | 20:00-21:00 |  | "],
  ["conf 5.1.2027 10:00","conf | 2027-1-5 | 10:00-11:00 |  | "],
  ["conf 2027-01-05 10:00","conf | 2027-1-5 | 10:00-11:00 |  | "],
  ["conf 2027/01/05","conf | 2027-1-5 | - |  | "],
  ["conf on 2027-1-5","conf | 2027-1-5 | - |  | "],
  ["ticket 2027-01","ticket 2027-01 | - | - |  | "],
  ["order 12-2027-05","order 12-2027-05 | - | - |  | "],
  ["code 2027-13-01","code 2027-13-01 | - | - |  | "],
  ["feb 29 party","feb 29 party | - | - |  | "],
  ["29/2/2028 party","party | 2028-2-29 | - |  | "],
  ["the 1st rent","rent | 2027-1-1 | - |  | "],
  ["sat 5pm"," | 2026-12-19 | 17:00-18:00 |  | "],
  ["lunch fri 1pm","lunch | 2026-12-25 | 13:00-14:00 |  | "],
  ["holiday dec 24 all day","holiday | 2026-12-24 | - allday |  | "],
  ["class 13/1 8.30","class | 2027-1-13 | 08:30-09:30 |  | "],
  ["call mom 1,5 hours","call mom 1,5 hours | - | - |  | "],
  ["Frida's recital, dec 28, 6pm","Frida's recital | 2026-12-28 | 18:00-19:00 |  | "],
  ["pick up milk, eggs","pick up milk | - | - |  | Eggs"],
  ["drinks, fri, room 4 at 8pm","drinks | 2026-12-25 | 20:00-21:00 | room 4 | "],
  ["party sat 8pm, room 2 at 9","party | 2026-12-19 | 20:00-21:00 |  | Room 2 at 9"],
  ["Dentist tomorow at 9am in the mall with Casey","Dentist | 2026-12-20 | 09:00-10:00 | the mall | With Casey"],
  ["laser tag at fun park in springfield, janury 1st, for sams birthday.","laser tag | 2027-1-1 | - | fun park, springfield | For sams birthday"],
  ["conf 2027-1-5 9am","conf | 2027-1-5 | 09:00-10:00 |  | "],
  ["app 1.2.3 notes","app 1.2.3 notes | - | - |  | "],
  ["2027-01-05 planning","planning | 2027-1-5 | - |  | "],
  ["dentist tmrw at 8am","dentist | 2026-12-20 | 08:00-09:00 |  | "],
  ["lunch tonight 9pm","lunch | 2026-12-19 | 21:00-22:00 |  | "],
  ["call 9 to 5","call 9 to 5 | - | - |  | "],
  ["standup at 9 o'clock","standup | 2026-12-19 | 09:00-10:00 |  | "],
  ["meeting from 9am to 12","meeting | 2026-12-19 | 09:00-12:00 |  | "],
  ["shift 14-22","shift 14-22 | - | - |  | "],
  ["fair from 10:00 to 2:00","fair | 2026-12-19 | 10:00-14:00 |  | "],
  // other date orders, as other languages write them
  ["vet 1/5", "vet | 2027-1-5 | - |  | ", "mdy"],
  ["vet 12/31 5pm", "vet | 2026-12-31 | 17:00-18:00 |  | ", "mdy"],
  ["vet 2027-01-05", "vet | 2027-1-5 | - |  | ", "mdy"],
  ["vet 2027/1/5", "vet | 2027-1-5 | - |  | ", "ymd"],
  ["vet 2027-01-05", "vet | 2027-1-5 | - |  | ", "ymd"],
  // typos missing a last letter, from now, several days, ranges before midnight, numbers in names
  ["gym tomorro 7pm","gym | 2026-12-20 | 19:00-20:00 |  | "],
  ["lunch thursda 1pm","lunch | 2026-12-24 | 13:00-14:00 |  | "],
  ["saturda brunch","brunch | 2026-12-19 | - |  | "],
  ["party 3 decembe","party | 2027-12-3 | - |  | "],
  ["januar 5 checkup","checkup | 2027-1-5 | - |  | "],
  ["day after tomorrow dinner","dinner | 2026-12-21 | - |  | "],
  ["dinner day after tomorrow at 8","dinner | 2026-12-21 | 08:00-09:00 |  | "],
  ["call mum the day after tomorrow","call mum | 2026-12-21 | - |  | "],
  ["gym in 2 hours","gym | 2026-12-19 | 15:00-16:00 |  | "],
  ["gym in 30 minutes","gym | 2026-12-19 | 13:30-14:30 |  | "],
  ["call in an hour","call | 2026-12-19 | 14:00-15:00 |  | "],
  ["pickup run in half an hour","pickup run | 2026-12-19 | 13:30-14:30 |  | "],
  ["stretch in 1.5 hours","stretch | 2026-12-19 | 14:30-15:30 |  | "],
  ["train in 90 min for 45 min","train | 2026-12-19 | 14:30-15:15 |  | "],
  ["standup next monday 9","standup | 2026-12-21 | 09:00-10:00 |  | "],
  ["next monday 9"," | 2026-12-21 | 09:00-10:00 |  | "],
  ["dentist tomorrow 10","dentist | 2026-12-20 | 10:00-11:00 |  | "],
  ["trip 24 dec to 26 dec","trip | 2026-12-24..2026-12-26 | - allday |  | "],
  ["trip 24-26 dec","trip | 2026-12-24..2026-12-26 | - allday |  | "],
  ["trip dec 24-26","trip | 2026-12-24..2026-12-26 | - allday |  | "],
  ["fair from 24 to 26 dec","fair | 2026-12-24..2026-12-26 | - allday |  | "],
  ["camp 24/12-26/12","camp | 2026-12-24..2026-12-26 | - allday |  | "],
  ["camp 24.12 to 26.12 at 9am","camp | 2026-12-24..2026-12-26 | 09:00-10:00 |  | "],
  ["ski 29 dec to 3 jan","ski | 2026-12-29..2027-1-3 | - allday |  | "],
  ["ski 29 dec 2026 - 3 jan 2027","ski | 2026-12-29..2027-1-3 | - allday |  | "],
  ["ski 29 dec to 3 jan 2027","ski | 2026-12-29..2027-1-3 | - allday |  | "],
  ["expo 2027-01-05 to 2027-01-07","expo | 2027-1-5..2027-1-7 | - allday |  | "],
  ["conference 5 jan - 7 jan in Leeds","conference | 2027-1-5..2027-1-7 | - allday | Leeds | "],
  ["night 11-2am","night | 2026-12-19..2026-12-20 | 23:00-02:00 |  | "],
  ["party 8-12am","party | 2026-12-19..2026-12-20 | 20:00-00:00 |  | "],
  ["shift 11-1am","shift | 2026-12-19..2026-12-20 | 23:00-01:00 |  | "],
  ["brunch 11-1pm","brunch | 2026-12-19 | 11:00-13:00 |  | "],
  ["work 9-5pm","work | 2026-12-19 | 09:00-17:00 |  | "],
  ["apartment 24-26 High Street","apartment 24-26 High Street | - | - |  | "],
  ["room 24 to 26 dec","room | 2026-12-24..2026-12-26 | - allday |  | "],
  ["12 Decker Road friday at 4","12 Decker Road | 2026-12-25 | 04:00-05:00 |  | "],
  ["marathon 10k sunday","marathon 10k | 2026-12-20 | - |  | "],
  ["tickets $5-10 friday","tickets $5-10 | 2026-12-25 | - |  | "],
  ["flat 3/2 viewing tomorrow","flat 3/2 viewing | 2026-12-20 | - |  | "],
  ["may bring 2 to 3 friends","may bring 2 to 3 friends | - | - |  | "],
  ["score 3-1 march","score 3-1 march | - | - |  | "],
  ["augmented reality demo 5pm","augmented reality demo | 2026-12-19 | 17:00-18:00 |  | "],
  ["decor shopping 2 to 4","decor shopping 2 to 4 | - | - |  | "],
  ["platform 9 monday","platform 9 | 2026-12-21 | - |  | "],
  ["buy friday 3 tickets","buy 3 tickets | 2026-12-25 | - |  | "],
  ["9-11 dec"," | 2027-12-9..2027-12-11 | - allday |  | "],
  ["lunch 12-1 may","lunch 12-1 may | - | - |  | "],
  ["call 5 mins","call 5 mins | - | - |  | "],
  ["in 2 hours of nothing tomorrow","in 2 hours of nothing | 2026-12-20 | - |  | "],
  ["check in an hour before","check in an hour before | - | - |  | "],
  ["saturday market 24 High Street","market 24 High Street | 2026-12-19 | - |  | "],
  ["camp 12/24-12/26","camp | 2026-12-24..2026-12-26 | - allday |  | ","mdy"],
  ["camp dec 24 to 26","camp | 2026-12-24..2026-12-26 | - allday |  | ","mdy"],
  ["expo 2027-01-05 - 2027-01-07","expo | 2027-1-5..2027-1-7 | - allday |  | ","ymd"],
  ["expo 2027/1/5 to 2027/1/7","expo | 2027-1-5..2027-1-7 | - allday |  | ","ymd"],
  // versions and sections aren't dates, a day alone stays in its year, "of" isn't from now
  ["version 1.2-1.4","version 1.2-1.4 | - | - |  | "],
  ["section 2.1-2.3","section 2.1-2.3 | - | - |  | "],
  ["chapters 1.1-1.5","chapters 1.1-1.5 | - | - |  | "],
  ["meet 24 dec to 2 friends","meet to 2 friends | 2026-12-24 | - |  | "],
  ["in 5 minutes of fame","in 5 minutes of fame | - | - |  | "],
  ["finish in an hour of work","finish in an hour of work | - | - |  | "],
];

test("phrases people type", () => {
  const key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  for (const [text, want, order] of PHRASES) {
    const r = quickAdd(text, { now, order });
    const days = r.day == null ? "-" : key(r.day) + (r.endDay === r.day ? "" : `..${key(r.endDay)}`);
    const got = `${r.title} | ${days} | ${r.from ?? ""}-${r.to ?? ""}${r.allDay ? " allday" : ""} | ${r.where ?? ""} | ${(r.notes ?? "").replace(/\n/g, "/")}`;
    assert.equal(got, want, text);
  }
});

test("from now, past midnight and past the year's end", () => {
  const r = quickAdd("call in 2 hours", { now: new Date(2026, 11, 31, 23, 30).getTime() });
  assert.deepEqual([r.title, r.day, r.endDay, r.from, r.to], ["call", day(2027, 1, 1), day(2027, 1, 1), "01:30", "02:30"]);
});

test("a time with a dot after \"at\" is a time in every date order; a date with a dot stays a date", () => {
  for (const order of ["dmy", "mdy"]) {
    for (const [t, from, to] of [["dinner at 7.10", "07:10", "08:10"], ["call at 9.05", "09:05", "10:05"], ["call @ 9.05", "09:05", "10:05"], ["meet at 7.10-8.30", "07:10", "08:30"], ["dinner at 12.30", "12:30", "13:30"]]) {
      const r = q(t, { order });
      assert.deepEqual([r.day, r.from, r.to], [day(2026, 12, 19), from, to], `${order}: ${t}`);
    }
  }
  assert.deepEqual([q("party 24.12").day, q("party 24.12").from], [day(2026, 12, 24), null]);
  assert.equal(q("party at 24.12").day, day(2026, 12, 24));
  assert.equal(q("run 7.10").day, day(2027, 10, 7));
  assert.equal(q("party at 7.10.2027").day, day(2027, 10, 7));
  assert.deepEqual([q("dinner on 24.12 at 7.10").day, q("dinner on 24.12 at 7.10").from], [day(2026, 12, 24), "07:10"]);
});

test("a date only the other order can read is that date; what can be a time stays one", () => {
  for (const order of ["dmy", "mdy"]) for (const t of ["party 24.12", "party at 24.12", "party 24/12", "party 24.12.2026"]) {
    const r = q(t, { order });
    assert.deepEqual([r.day, r.from, r.title], [day(2026, 12, 24), null, "party"], `${order}: ${t}`);
  }
  assert.equal(q("party 12/24").day, day(2026, 12, 24));
  assert.deepEqual([q("trip 24.12-26.12", { order: "mdy" }).day, q("trip 24.12-26.12", { order: "mdy" }).endDay], [day(2026, 12, 24), day(2026, 12, 26)]);
  assert.equal(q("run 12.24").from, "12:24");
  assert.equal(q("run 13.25", { order: "mdy" }).from, "13:25");
  assert.equal(q("run 24.5 km", { order: "mdy" }).day, null);
  assert.equal(q("run 7.10", { order: "mdy" }).day, day(2027, 7, 10));
});
