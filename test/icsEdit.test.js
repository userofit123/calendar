import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, upcoming } from "../server/ics.js";
import { newEvent, changeEvent, removeEvent, repeatOf } from "../server/icsEdit.js";

const TZ = "Europe/Helsinki";
const at = (s) => Date.parse(s); // with an offset
const times = (text, from = "2026-12-01T00:00:00Z", to = "2027-01-31T00:00:00Z") => upcoming(parseIcs(text).events, at(from), at(to));
// A weekly meeting, Tuesdays 10:00-11:00 Helsinki, from 1 Dec 2026, with a reminder.
const weekly = () => newEvent("w1", { title: "Standup", where: "", notes: "", allDay: false, at: at("2026-12-01T10:00:00+02:00"), end: at("2026-12-01T11:00:00+02:00") }, { repeat: "weekly", tz: TZ })
  .replace("END:VEVENT", "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\nEND:VEVENT");
const ev = (title, s, e) => ({ title, where: "", notes: "", allDay: false, at: at(s), end: at(e) });

test("a new repeating event is written on the person's clock", () => {
  const t = weekly();
  assert.match(t, /DTSTART;TZID=Europe\/Helsinki:20261201T100000/);
  assert.match(t, /RRULE:FREQ=WEEKLY/);
  assert.deepEqual(repeatOf(parseIcs(t).events[0]), { kind: "weekly", every: 1 });
  assert.equal(times(t).length, 9);
});

test("one time: its own copy, the rest unchanged; then deleting it", () => {
  const rid = at("2026-12-08T10:00:00+02:00");
  const { text } = changeEvent(weekly(), { uid: "w1", rid, scope: "one", e: ev("Moved", "2026-12-09T15:00:00+02:00", "2026-12-09T16:00:00+02:00"), tz: TZ });
  assert.match(text, /RECURRENCE-ID;TZID=Europe\/Helsinki:20261208T100000/);
  const list = times(text);
  assert.equal(list.length, 9);
  assert.ok(list.some((x) => x.title === "Moved" && x.at === at("2026-12-09T15:00:00+02:00") && x.rid === rid));
  assert.ok(!list.some((x) => x.at === rid));
  // the copy changed again, then deleted: the time is gone for good (EXDATE), not back at 10:00
  const again = changeEvent(text, { uid: "w1", rid, scope: "one", e: ev("Moved twice", "2026-12-09T17:00:00+02:00", "2026-12-09T18:00:00+02:00"), tz: TZ }).text;
  assert.equal((again.match(/BEGIN:VEVENT/g) ?? []).length, 2);
  const gone = removeEvent(again, { uid: "w1", rid, scope: "one" }).text;
  assert.equal(times(gone).length, 8);
  assert.match(gone, /EXDATE;TZID=Europe\/Helsinki:20261208T100000/);
  assert.match(gone, /TRIGGER:-PT10M/);
});

test("this and following: the series ends, a new one starts", () => {
  const rid = at("2026-12-15T10:00:00+02:00");
  const out = changeEvent(weekly(), { uid: "w1", rid, scope: "following", e: ev("Standup v2", "2026-12-15T09:00:00+02:00", "2026-12-15T09:30:00+02:00"), tz: TZ });
  const old = times(out.text), next = times(out.next.text);
  assert.equal(old.length, 2);
  assert.ok(next.every((x) => x.title === "Standup v2" && new Date(x.at).getUTCHours() === 7));
  assert.equal(next.length, 7);
  assert.match(out.next.text, /TRIGGER:-PT10M/);
  assert.notEqual(parseIcs(out.next.text).events[0].uid, "w1");
  // deleting from a time on
  assert.equal(times(removeEvent(weekly(), { uid: "w1", rid, scope: "following" }).text).length, 2);
  // from the first time on is the whole series
  assert.deepEqual(removeEvent(weekly(), { uid: "w1", rid: at("2026-12-01T10:00:00+02:00"), scope: "following" }), { gone: true });
});

test("all: moved from the time it was changed on, kept across the clock change", () => {
  const rid = at("2026-12-15T10:00:00+02:00");
  const { text } = changeEvent(weekly(), { uid: "w1", rid, scope: "all", e: ev("Standup", "2026-12-16T12:00:00+02:00", "2026-12-16T12:15:00+02:00"), repeat: "keep", tz: TZ });
  const list = times(text, "2026-12-01T00:00:00Z", "2027-07-01T00:00:00Z");
  assert.equal(list[0].at, at("2026-12-02T12:00:00+02:00")); // a Wednesday now, from the series' own first week
  assert.ok(list.every((x) => new Date(x.at).getUTCDay() === 3 && x.end - x.at === 15 * 60_000));
  assert.ok(list.some((x) => x.at === at("2027-06-02T12:00:00+03:00"))); // summer time: still 12:00 on the clock
  // a series that stops repeating
  const single = changeEvent(weekly(), { uid: "w1", rid, scope: "all", e: ev("Once", "2026-12-15T10:00:00+02:00", "2026-12-15T11:00:00+02:00"), repeat: "none", tz: TZ }).text;
  assert.doesNotMatch(single, /RRULE/);
  assert.equal(times(single).length, 1);
  // renaming every time carries over to a time changed on its own that still had the old name
  const one = changeEvent(weekly(), { uid: "w1", rid, scope: "one", e: ev("Standup", "2026-12-15T11:00:00+02:00", "2026-12-15T12:00:00+02:00"), tz: TZ }).text;
  const renamed = changeEvent(one, { uid: "w1", rid: at("2026-12-01T10:00:00+02:00"), scope: "all", e: ev("Daily sync", "2026-12-01T10:00:00+02:00", "2026-12-01T11:00:00+02:00"), tz: TZ }).text;
  const rl = times(renamed);
  assert.ok(rl.every((x) => x.title === "Daily sync"));
  assert.ok(rl.some((x) => x.at === at("2026-12-15T11:00:00+02:00")));
});

test("yearly whole-day events (birthdays) and making a single event repeat", () => {
  const bday = newEvent("b1", { title: "Casey", where: "", notes: "", allDay: true, day: "2026-12-20", endDay: "2026-12-21" }, { repeat: "yearly" });
  const { text } = changeEvent(bday, { uid: "b1", rid: "2027-12-20", scope: "one", e: { title: "Casey (party)", where: "", notes: "", allDay: true, day: "2027-12-18", endDay: "2027-12-19" } });
  assert.match(text, /RECURRENCE-ID;VALUE=DATE:20271220/);
  const l = upcoming(parseIcs(text).events, at("2026-01-01T00:00:00Z"), at("2028-12-31T00:00:00Z"));
  assert.deepEqual(l.map((x) => [x.day, x.title]), [["2026-12-20", "Casey"], ["2027-12-18", "Casey (party)"], ["2028-12-20", "Casey"]]);
  const once = newEvent("s1", ev("Gym", "2026-12-01T18:00:00+02:00", "2026-12-01T19:00:00+02:00"));
  const rep = changeEvent(once, { scope: "all", e: ev("Gym", "2026-12-01T18:00:00+02:00", "2026-12-01T19:00:00+02:00"), repeat: "weekdays", tz: TZ }).text;
  assert.match(rep, /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR/);
  assert.match(rep, /DTSTART;TZID=Europe\/Helsinki:20261201T180000/);
  assert.deepEqual(removeEvent(once, {}), { gone: true });
});

// R's Jamie bd (KashCal): the whole yearly series saved as a changed time (RECURRENCE-ID), with no series beside it
const jamie = () => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\nBEGIN:VEVENT\r\nUID:jb@kashcal\r\nRECURRENCE-ID;VALUE=DATE:20251127\r\n" +
  "DTSTART;VALUE=DATE:20251127\r\nDTEND;VALUE=DATE:20251128\r\nDTSTAMP:20260304T172523Z\r\nRRULE:FREQ=YEARLY\r\nSEQUENCE:1\r\nSUMMARY:Jamie bd\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

test("a series saved as a changed time, with no series beside it, shows every year (R's Jamie bd)", () => {
  for (const y of [2025, 2026, 2030]) {
    const l = times(jamie(), `${y}-11-01T00:00:00Z`, `${y}-12-01T00:00:00Z`);
    assert.deepEqual(l.map((x) => [x.title, x.day, x.rid]), [["Jamie bd", `${y}-11-27`, `${y}-11-27`]], `in ${y}`);
  }
  // a real changed time beside its series stays one time only
  const both = jamie().replace("BEGIN:VEVENT\r\nUID:jb@kashcal\r\nRECURRENCE-ID;VALUE=DATE:20251127\r\n", "BEGIN:VEVENT\r\nUID:jb@kashcal\r\nRECURRENCE-ID;VALUE=DATE:20261127\r\n").replace("DTSTART;VALUE=DATE:20251127\r\nDTEND;VALUE=DATE:20251128\r\nDTSTAMP", "DTSTART;VALUE=DATE:20261128\r\nDTEND;VALUE=DATE:20261129\r\nDTSTAMP").replace("RRULE:FREQ=YEARLY\r\nSEQUENCE", "SEQUENCE")
    .replace("END:VCALENDAR", "BEGIN:VEVENT\r\nUID:jb@kashcal\r\nDTSTART;VALUE=DATE:20251127\r\nDTEND;VALUE=DATE:20251128\r\nRRULE:FREQ=YEARLY\r\nSUMMARY:Jamie bd\r\nEND:VEVENT\r\nEND:VCALENDAR");
  assert.deepEqual(times(both, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z").map((x) => x.day), ["2026-11-28"]);
});

test("such a series can be changed: one time, or every time (which puts it right)", () => {
  const one = changeEvent(jamie(), { uid: "jb@kashcal", rid: "2026-11-27", scope: "one", e: { title: "Jamie bd (party)", where: "", notes: "", allDay: true, day: "2026-11-28", endDay: "2026-11-29" } }).text;
  const y26 = times(one, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z").map((x) => [x.title, x.day]);
  assert.deepEqual(y26, [["Jamie bd (party)", "2026-11-28"]]);
  assert.deepEqual(times(one, "2027-11-01T00:00:00Z", "2027-12-01T00:00:00Z").map((x) => x.day), ["2027-11-27"]);
  const all = changeEvent(jamie(), { uid: "jb@kashcal", rid: "2026-11-27", scope: "all", repeat: "yearly", e: { title: "Jamie's birthday", where: "", notes: "", allDay: true, day: "2025-11-27", endDay: "2025-11-28" } }).text;
  assert.doesNotMatch(all, /RECURRENCE-ID/);
  assert.deepEqual(times(all, "2028-11-01T00:00:00Z", "2028-12-01T00:00:00Z").map((x) => [x.title, x.day]), [["Jamie's birthday", "2028-11-27"]]);
  const gone = removeEvent(jamie(), { uid: "jb@kashcal", rid: "2026-11-27", scope: "one" }).text;
  assert.equal(times(gone, "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z").length, 0);
  assert.equal(times(gone, "2027-11-01T00:00:00Z", "2027-12-01T00:00:00Z").length, 1);
});

test("a line break of any kind in any text of an event stays text: it never starts a field of its own", () => {
  const base = { title: "Lunch", where: "Here", notes: "Note", allDay: false, at: at("2026-12-10T10:00:00Z"), end: at("2026-12-10T11:00:00Z") };
  for (const br of ["\r", "\n", "\r\n", "\v", "\f", "\x85", "\u2028", "\u2029"]) {
    const x = `a${br}ATTENDEE:mailto:x@example.com`, name = `br ${JSON.stringify(br)}`;
    const e = { ...base, title: x, where: x, notes: x, alarms: [10], guests: [{ email: "g@example.com", name: x }] };
    const made = newEvent(`u${br}ATTENDEE:mailto:x@example.com`, e);
    const changed = changeEvent(newEvent("u", { ...base, guests: [] }), { scope: "all", e }).text;
    for (const text of [made, changed]) {
      assert.doesNotMatch(text.replace(/\r\n/g, ""), /[\r\n\v\f\x85\u2028\u2029]/, name);
      const { events } = parseIcs(text);
      assert.equal(events.length, 1, name);
      for (const k of ["title", "where", "notes"]) assert.equal(events[0][k], "a\nATTENDEE:mailto:x@example.com", `${name} ${k}`);
      assert.deepEqual(events[0].guests.map((g) => g.email), ["g@example.com"], name);
    }
  }
  assert.equal(parseIcs(newEvent("u", { ...base, notes: "a\tb\0c" })).events[0].notes, "a\tbc", "a tab stays, other control characters go");
});
