// The event form: the end follows the start, and quick add leaves alone what was changed by hand (src/lib/eventForm.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formHand, fillForm, movedTo, setStart } from "../src/lib/eventForm.js";
import { quickAdd } from "../src/lib/quickAdd.js";

const x = (day, from, endDay, to, more = {}) => ({ title: "", src: "p", where: "", notes: "", allDay: false, day, from, endDay, to, ...more });
const ends = (r) => `${r.day} ${r.from} > ${r.endDay} ${r.to}`;

test("the end follows the start: later, earlier, over midnight, whole days", () => {
  const hour = x("2026-12-31", "09:00", "2026-12-31", "10:00");
  assert.equal(ends(movedTo(hour, { day: "2026-12-28" })), "2026-12-28 09:00 > 2026-12-28 10:00");
  assert.equal(ends(movedTo(hour, { from: "15:00" })), "2026-12-31 15:00 > 2026-12-31 16:00");
  assert.equal(ends(movedTo(hour, { from: "23:30" })), "2026-12-31 23:30 > 2027-01-01 00:30");
  const night = x("2026-12-31", "21:00", "2027-01-01", "02:00");
  assert.equal(ends(movedTo(night, { from: "18:00" })), "2026-12-31 18:00 > 2026-12-31 23:00");
  assert.equal(ends(movedTo(night, { day: "2027-01-05" })), "2027-01-05 21:00 > 2027-01-06 02:00");
  const days = x("2026-12-30", "09:00", "2027-01-02", "08:00", { allDay: true });
  assert.equal(ends(movedTo(days, { day: "2027-03-26" })), "2027-03-26 09:00 > 2027-03-29 08:00"); // (over a clock change too)
});

test("an end that is before the start isn't pushed further back", () => {
  const wrong = x("2026-12-31", "10:00", "2026-12-31", "09:00");
  assert.equal(ends(movedTo(wrong, { from: "08:00" })), "2026-12-31 08:00 > 2026-12-31 09:00");
  assert.equal(ends(movedTo(wrong, { day: "2027-01-03" })), "2027-01-03 10:00 > 2027-01-03 09:00");
});

const now = new Date(2026, 11, 19, 13).getTime();
function form(f = x("2026-12-19", "14:00", "2026-12-19", "15:00")) {
  const h = formHand(f);
  return { f, h, say: (t) => fillForm(f, h, quickAdd(t, { now, calendars: [{ id: "p", name: "Personal" }, { id: "w", name: "Work" }] })) };
}

test("quick add keeps the name, the place and the end set by hand", () => {
  const a = form();
  a.f.title = "Doctor visit";
  for (const t of ["t", "tomorrow", "tomorrow at 4pm"]) a.say(t);
  assert.equal(a.f.title, "Doctor visit");
  assert.equal(ends(a.f), "2026-12-20 16:00 > 2026-12-20 17:00");
  const b = form();
  b.say("lunch tomorrow at 1pm #work");
  b.f.where = "Cafe"; b.f.to = "16:00"; b.f.src = "p";
  b.say("lunch tomorrow at 1pm #work"); // (Enter reads the same sentence again)
  assert.deepEqual([b.f.title, b.f.where, b.f.src, ends(b.f)], ["lunch", "Cafe", "p", "2026-12-20 13:00 > 2026-12-20 16:00"]);
  b.say("late lunch monday at 2pm");
  assert.deepEqual([b.f.title, ends(b.f)], ["late lunch", "2026-12-21 14:00 > 2026-12-21 16:00"]);
});

test("quick add: a start set by hand stays and takes the sentence's length along, an end set before it too", () => {
  const a = form();
  setStart(a.f, a.h, { from: "18:00" });
  a.say("gym monday 7am for 2h");
  assert.equal(ends(a.f), "2026-12-21 18:00 > 2026-12-21 20:00");
  const b = form();
  b.say("lunch tomorrow at 1pm");
  b.f.to = "16:00";
  setStart(b.f, b.h, { from: "11:00" }); // (three hours long, moved: the end is again what the sentence said)
  b.say("lunch tomorrow at 1pm!");
  assert.equal(ends(b.f), "2026-12-20 11:00 > 2026-12-20 14:00");
});

test("quick add: what the sentence no longer says goes, an emptied name is filled again, and a day alone keeps the length", () => {
  const a = form(x("2026-12-19", "23:00", "2026-12-20", "00:00"));
  a.say("call tomorrow");
  assert.equal(ends(a.f), "2026-12-20 23:00 > 2026-12-21 00:00");
  a.f.title = "";
  a.say("dentist");
  a.say("dentist x");
  assert.deepEqual([a.f.title, ends(a.f)], ["dentist x", "2026-12-19 23:00 > 2026-12-20 00:00"]);
});
