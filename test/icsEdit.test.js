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

// ---- Nothing is lost by a change ----
const file = (...ls) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//App//EN", ...ls, "END:VCALENDAR", ""].join("\r\n");
const Z = (s) => Date.parse(`${s}:00Z`);
const daily = (rule = "FREQ=DAILY;COUNT=10", ...more) => file("BEGIN:VEVENT", "UID:u1", "DTSTAMP:20270101T000000Z", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z", "SUMMARY:S", `RRULE:${rule}`, ...more, "END:VEVENT");
const timed = (s, e, more = {}) => ({ allDay: false, at: Z(s), end: Z(e), ...more }); // only its times: a drag
const shown = (text, from = "2027-01-01T00:00:00Z", to = "2027-06-01T00:00:00Z") => times(text, from, to).map((x) => (x.day ?? new Date(x.at).toISOString().slice(0, 16)));
const days = (text, ...r) => shown(text, ...r).map((x) => x.slice(5, 10));
const change = (text, rid, scope, e, more = {}) => changeEvent(text, { uid: "u1", rid: typeof rid === "string" && rid.length > 10 ? Z(rid) : rid, scope, e, repeat: "keep", tz: "UTC", ...more });

test("a deleted day stays deleted when the whole series moves, and a day changed on its own moves along", () => {
  const t = daily(undefined, "EXDATE:20270106T090000Z", "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270110T090000Z", "DTSTART:20270110T150000Z", "DTEND:20270110T170000Z", "SUMMARY:Own", "DESCRIPTION:own notes");
  const { text } = change(t, "2027-01-05T09:00", "all", timed("2027-01-05T09:30", "2027-01-05T10:30"));
  const l = times(text, "2027-01-01T00:00:00Z", "2027-03-01T00:00:00Z");
  assert.equal(l.length, 9);
  assert.ok(!l.some((x) => x.at === Z("2027-01-06T09:30")));
  const own = l.find((x) => x.title === "Own");
  assert.deepEqual([own.at, own.end, own.notes, own.rid], [Z("2027-01-10T15:30"), Z("2027-01-10T17:30"), "own notes", Z("2027-01-10T09:30")]);
  assert.ok(!l.some((x) => x.at === Z("2027-01-10T09:30")), "not at the usual time as well");
  // made whole-day, and on another zone's clock: the same days
  assert.deepEqual(days(change(t, "2027-01-05T09:00", "all", { allDay: true, day: "2027-01-05", endDay: "2027-01-06" }).text), days(t));
  const zoned = change(t, "2027-01-05T09:00", "all", timed("2027-01-05T14:00", "2027-01-05T15:00", { zone: "America/New_York" })).text;
  assert.deepEqual(days(zoned), days(t));
});

test("opened at a time changed on its own, a change of every time moves nothing it didn't say", () => {
  const t = daily(undefined, "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270110T090000Z", "DTSTART:20270110T150000Z", "DTEND:20270110T170000Z", "SUMMARY:Own");
  const { text } = change(t, "2027-01-10T09:00", "all", timed("2027-01-10T15:00", "2027-01-10T17:00", { title: "New" }));
  assert.deepEqual(shown(text), shown(t));
  assert.ok(times(text, "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z").every((x) => x.title === "New"));
});

test("this and following: deleted days and days changed on their own go on in the new series", () => {
  const t = daily(undefined, "EXDATE:20270105T090000Z,20270111T090000Z", "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270110T090000Z", "DTSTART:20270110T150000Z", "DTEND:20270110T160000Z", "SUMMARY:Own");
  const out = change(t, "2027-01-08T09:00", "following", timed("2027-01-08T09:00", "2027-01-08T10:00", { title: "New" }));
  assert.deepEqual([...shown(out.text), ...shown(out.next.text)], shown(t));
  assert.deepEqual(times(out.next.text, "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z").map((x) => x.title), ["New", "New", "Own", "New", "New"]);
  assert.ok(parseIcs(out.next.text).events.every((x) => x.uid === out.next.uid));
  // the same change of the same file is the same new series (tried again after a failure)
  assert.equal(change(t, "2027-01-08T09:00", "following", timed("2027-01-08T09:00", "2027-01-08T10:00")).next.uid, out.next.uid);
});

test("a day changed on its own that no longer fits the new pattern stays, at its own time", () => {
  const t = daily("FREQ=DAILY", "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270106T090000Z", "DTSTART:20270106T150000Z", "DTEND:20270106T160000Z", "SUMMARY:Own");
  const { text } = change(t, "2027-01-04T09:00", "all", timed("2027-01-04T09:00", "2027-01-04T10:00"), { repeat: "weekly" });
  assert.deepEqual(shown(text, "2027-01-01T00:00:00Z", "2027-01-20T00:00:00Z"), ["2027-01-04T09:00", "2027-01-06T15:00", "2027-01-11T09:00", "2027-01-18T09:00"]);
  assert.match(text, /RDATE:20270106T090000Z/, "and it is one of the series' days for every other app");
  // a monthly series moved over the end of a month: the deleted and changed times are the series' own next ones
  const m = file("BEGIN:VEVENT", "UID:u1", "DTSTART:20270130T090000Z", "DTEND:20270130T100000Z", "RRULE:FREQ=MONTHLY", "EXDATE:20270430T090000Z", "END:VEVENT",
    "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270630T090000Z", "DTSTART:20270630T120000Z", "DTEND:20270630T130000Z", "END:VEVENT");
  assert.deepEqual(shown(change(m, "2027-01-30T09:00", "all", timed("2027-02-01T09:00", "2027-02-01T10:00")).text, "2027-01-01T00:00:00Z", "2027-08-02T00:00:00Z"),
    ["2027-02-01T09:00", "2027-03-01T09:00", "2027-04-01T09:00", "2027-06-01T09:00", "2027-07-01T12:00", "2027-08-01T09:00"]);
});

test("this and following of a rule from another app: the times that are left, and its reminders once", () => {
  const t = daily("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "END:VALARM");
  const out = change(t, "2027-01-13T09:00", "following", timed("2027-01-13T09:00", "2027-01-13T10:00"));
  assert.deepEqual([shown(out.text).length, shown(out.next.text).length], [3, 3]);
  assert.deepEqual(out.next.text.match(/TRIGGER.*/g).map((x) => x.trim()), ["TRIGGER:-PT15M"]);
  const set = change(t, "2027-01-13T09:00", "following", timed("2027-01-13T09:00", "2027-01-13T10:00", { alarms: [30] }));
  assert.deepEqual(set.next.text.match(/TRIGGER.*/g).map((x) => x.trim()), ["TRIGGER:-PT30M"]);
});

test("a series with an end keeps its last time when it moves, or becomes whole-day", () => {
  assert.equal(shown(change(daily("FREQ=DAILY;UNTIL=20270108T090000Z"), "2027-01-04T09:00", "all", timed("2027-01-04T10:00", "2027-01-04T11:00")).text).length, 5);
  assert.equal(shown(change(daily("FREQ=DAILY;UNTIL=20270108T090000Z"), "2027-01-04T09:00", "all", timed("2027-01-04T07:00", "2027-01-04T08:00")).text).length, 5);
  for (const [hour, until] of [["090000", "20270107T200000Z"], ["150000", "20270108T020000Z"], ["150000", "20270108T105959Z"]]) {
    const t = file("BEGIN:VEVENT", "UID:u1", `DTSTART;TZID=Pacific/Auckland:20270104T${hour}`, "DURATION:PT1H", `RRULE:FREQ=DAILY;UNTIL=${until}`, "END:VEVENT");
    assert.equal(shown(t).length, 5);
    const rid = times(t, "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z")[0].rid;
    assert.deepEqual(shown(changeEvent(t, { uid: "u1", rid, scope: "all", e: { allDay: true, day: "2027-01-04", endDay: "2027-01-05" }, repeat: "keep", tz: "Pacific/Auckland" }).text),
      ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"], `${hour} ${until}`);
  }
});

test("moving a series by a day moves every weekday it is on; a rule whose days can't move is refused", () => {
  const two = (...r) => days(...r);
  assert.deepEqual(two(change(daily("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5"), "2027-01-04T09:00", "all", timed("2027-01-05T09:00", "2027-01-05T10:00")).text), ["01-05", "01-07", "01-12", "01-14", "01-19"]);
  // from its second day, back over the weekend, every two weeks: each time a day (or four) earlier
  const odd = daily("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,SU;COUNT=7"), back = (n) => days(odd).map((d) => new Date(Date.parse(`2027-${d}`) - n * 86400_000).toISOString().slice(5, 10));
  assert.deepEqual(two(change(odd, "2027-01-06T09:00", "all", timed("2027-01-05T09:00", "2027-01-05T10:00")).text, "2026-12-01T00:00:00Z"), back(1));
  assert.deepEqual(two(change(odd, "2027-01-06T09:00", "all", timed("2027-01-02T09:00", "2027-01-02T10:00")).text, "2026-12-01T00:00:00Z"), back(4));
  // a plain monthly one follows its start, and so do set days of the month
  assert.deepEqual(two(change(daily("FREQ=MONTHLY;COUNT=2"), "2027-01-04T09:00", "all", timed("2027-01-06T09:00", "2027-01-06T10:00")).text), ["01-06", "02-06"]);
  assert.deepEqual(two(change(daily("FREQ=MONTHLY;BYMONTHDAY=4,15;COUNT=3"), "2027-01-04T09:00", "all", timed("2027-01-05T09:00", "2027-01-05T10:00")).text), ["01-05", "01-16", "02-05"]);
  const first = daily("FREQ=MONTHLY;BYDAY=1MO");
  for (const scope of ["all", "following"]) assert.throws(() => change(first, "2027-02-01T09:00", scope, timed("2027-02-02T09:00", "2027-02-02T10:00")), (e) => e.bad && e.say === "repeats");
  assert.deepEqual(two(change(first, "2027-01-04T09:00", "all", timed("2027-01-04T11:00", "2027-01-04T12:00")).text, "2027-01-01T00:00:00Z", "2027-02-15T00:00:00Z"), ["01-04", "02-01"], "another hour is fine");
});

test("this and following with separately added dates: they leave the old series, and go on in the new one", () => {
  const t = daily(undefined, "RDATE:20270106T120000Z,20270120T090000Z", "RDATE:20270125T090000Z"), rid = Z("2027-01-08T09:00");
  const gone = removeEvent(t, { uid: "u1", rid, scope: "following" }).text;
  assert.deepEqual(days(gone), ["01-04", "01-05", "01-06", "01-06", "01-07"]);
  const out = change(t, "2027-01-08T09:00", "following", timed("2027-01-08T10:00", "2027-01-08T11:00"));
  assert.deepEqual(days(out.text), days(gone));
  assert.deepEqual(shown(out.next.text).slice(-3), ["2027-01-13T10:00", "2027-01-20T10:00", "2027-01-25T10:00"]);
  const only = file("BEGIN:VEVENT", "UID:u1", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z", "RDATE:20270105T090000Z,20270106T090000Z", "END:VEVENT");
  assert.deepEqual(days(removeEvent(only, { uid: "u1", rid: Z("2027-01-05T09:00"), scope: "following" }).text), ["01-04"]);
  const o = change(only, "2027-01-05T09:00", "following", timed("2027-01-05T09:00", "2027-01-05T10:00", { title: "x" }));
  assert.deepEqual([days(o.text), days(o.next.text)], [["01-04"], ["01-05", "01-06"]]);
});

// An event as other apps write them, with everything Calendar doesn't show.
const LONG = "word ".repeat(1500) + "THE-END";
const ZONE = ["BEGIN:VTIMEZONE", "TZID:Office", "X-LIC-LOCATION:Europe/Helsinki", "BEGIN:STANDARD", "DTSTART:19701025T040000", "TZOFFSETFROM:+0300", "TZOFFSETTO:+0200", "END:STANDARD", "END:VTIMEZONE"];
const EXTRA = ["CLASS:PRIVATE", "TRANSP:TRANSPARENT", "CATEGORIES:one,two", "GEO:60.1;24.9", "X-OTHER;Y=1:kept", "ORGANIZER;CN=Bo:mailto:bo@x.test",
  "ATTENDEE;RSVP=TRUE;CUTYPE=INDIVIDUAL;CN=\"A, B\";PARTSTAT=ACCEPTED:mailto:a@x.test", "ATTENDEE;PARTSTAT=DECLINED;X-N=2:mailto:c@x.test", "ATTACH;FMTTYPE=application/pdf:https://x.test/a.pdf", "URL:https://x.test/e"];
const ALARM = ["BEGIN:VALARM", "ACTION:EMAIL", "ATTENDEE:mailto:q@x.test", "SUMMARY:al", "DESCRIPTION:d", "TRIGGER:-PT5M", "X-A:1", "END:VALARM"];
const WORDS = ["SUMMARY;LANGUAGE=en:A name", `LOCATION:${"far ".repeat(1200)}`, `DESCRIPTION;ALTREP="cid:1":${LONG}`];
const full = () => file(...ZONE, "BEGIN:VEVENT", "UID:u1", "DTSTAMP:20270101T000000Z", "CREATED:20260101T000000Z", "SEQUENCE:4", "DTSTART;TZID=Office:20270104T090000", "DURATION:PT1H",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;WKST=SU", "EXDATE;TZID=Office:20270106T090000,20270118T090000", ...WORDS, ...EXTRA, ...ALARM, "END:VEVENT",
  "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID;TZID=Office:20270120T090000", "DTSTART;TZID=Office:20270120T120000", "DTEND;TZID=Office:20270120T130000", "SUMMARY:Own", "DESCRIPTION:MY OWN", "X-OWN:1", ...EXTRA, ...ALARM, "END:VEVENT");
// a file's events, each as its own lines without the ones a change is allowed to touch
const parts = (text) => { const ls = text.replace(/\r\n[ \t]/g, "").split("\r\n"), out = [];
  for (const l of ls) { if (l === "BEGIN:VEVENT") out.push([]); else if (l === "END:VEVENT") out.at(-1).done = true; else if (out.length && !out.at(-1).done) out.at(-1).push(l); } return out; };
const without = (ls, re) => ls.filter((l) => !re.test(l)).sort();

test("after every kind of change, everything it didn't say is as it was, line by line", () => {
  const t = full(), [series, own] = parts(t), at9 = "2027-01-11T07:00", FREE = /^(DTSTAMP|LAST-MODIFIED|SEQUENCE|DTSTART|DTEND|DURATION|RRULE|EXDATE|RECURRENCE-ID|UID)[:;]/;
  const zone = (x) => assert.ok(x.replace(/\r\n[ \t]/g, "").includes(ZONE.join("\r\n")), "its zone");
  const later = (h) => timed(at9, "2027-01-11T08:00", { at: Z(at9) + h * 3600_000, end: Z(at9) + (h + 1) * 3600_000 });
  // what an earlier version of the app sends: every text, as far as it was shown it
  const sent = times(t).find((x) => x.rid === Z(at9)), old = { title: sent.title, where: sent.where.trim(), notes: sent.notes };
  assert.deepEqual([sent.notes.length, sent.cut], [4000, ["where", "notes"]]);
  for (const texts of [{}, old]) {
    for (const [name, e] of [["dragged", later(3)], ["resized", timed(at9, "2027-01-11T10:00")], ["saved as it is", later(0)]]) {
      const one = change(t, at9, "one", { ...e, ...texts }).text, all = change(t, at9, "all", { ...e, ...texts }).text, fol = change(t, at9, "following", { ...e, ...texts });
      assert.deepEqual(without(parts(one)[0], /^$/), without(series, /^$/), `${name}, one: the series`);
      for (const [w, p] of [["one", parts(one)[1]], ["all", parts(all)[0]], ["following, before", parts(fol.text)[0]], ["following, after", parts(fol.next.text)[0]]]) assert.deepEqual(without(p, FREE), without(series, FREE), `${name}, ${w}`);
      for (const [w, p] of [["one", parts(one)[2]], ["all", parts(all)[1]], ["following", parts(fol.next.text)[1]]]) assert.deepEqual(without(p, FREE), without(own, FREE), `${name}, ${w}: the time changed on its own`);
      for (const x of [one, all, fol.text, fol.next.text]) zone(x);
      if (name === "saved as it is") assert.deepEqual(without(parts(all)[0], /^(DTSTAMP|LAST-MODIFIED|SEQUENCE)/), without(series, /^(DTSTAMP|LAST-MODIFIED|SEQUENCE)/), "its times and rule too");
    }
  }
  // the time changed on its own, dragged: its own texts stay
  const mine = change(t, "2027-01-20T07:00", "one", { ...timed("2027-01-20T12:00", "2027-01-20T13:00"), title: "Own", where: "", notes: "MY OWN" }).text;
  assert.deepEqual([without(parts(mine)[0], /^$/), without(parts(mine)[1], FREE)], [without(series, /^$/), without(own, FREE)]);
  // only the name changed, or a guest added: only those lines
  const named = change(t, at9, "all", { ...later(0), ...old, title: "New" }).text;
  assert.deepEqual(without(parts(named)[0], /^(SUMMARY|DTSTAMP|LAST-MODIFIED|SEQUENCE)[:;]/).concat("SUMMARY:New").sort(), without([...series.filter((l) => !/^(SUMMARY[;:]A?|DTSTAMP|SEQUENCE)/.test(l) && !/^SUMMARY;LANG/.test(l)), "SUMMARY:New"], /^(SUMMARY:al)$/).sort());
  const asked = change(t, at9, "all", { ...later(0), guests: [...sent.guests.map((g) => ({ ...g })), { email: "new@x.test", name: null, status: "needs-action" }] }).text;
  for (const l of EXTRA) assert.ok(parts(asked)[0].includes(l), l);
  assert.match(asked, /new@x\.test/);
  // one of its days deleted: only that is added
  assert.deepEqual(without(parts(removeEvent(t, { uid: "u1", rid: Z(at9), scope: "one" }).text)[0], /^(DTSTAMP|LAST-MODIFIED|SEQUENCE|EXDATE;TZID=Office:20270111T090000$)/), without(series, /^(DTSTAMP|SEQUENCE)/));
});

test("a text Calendar only shows the beginning of can't be written over", () => {
  const e = timed("2027-01-11T07:00", "2027-01-11T08:00", { notes: "word ".repeat(700) });
  for (const scope of ["one", "following", "all"]) assert.throws(() => change(full(), "2027-01-11T07:00", scope, e), (x) => x.bad && x.say === "too-long");
});

test("a time changed on its own whose long notes differ only near the end keeps them when the series' notes change", () => {
  const t = daily(undefined, `DESCRIPTION:${LONG}`, "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270106T090000Z", "DTSTART:20270106T150000Z", "DTEND:20270106T160000Z", "SUMMARY:S", `DESCRIPTION:${LONG} (its own)`,
    "END:VEVENT", "BEGIN:VEVENT", "UID:u1", "RECURRENCE-ID:20270108T090000Z", "DTSTART:20270108T150000Z", "DTEND:20270108T160000Z", "SUMMARY:S", "DESCRIPTION:short");
  const { text } = change(t, "2027-01-08T09:00", "all", timed("2027-01-08T15:00", "2027-01-08T16:00", { notes: "for everyone" }));
  assert.deepEqual(parseIcs(text, Infinity).events.map((e) => e.notes), ["for everyone", `${LONG} (its own)`, "for everyone"]);
});

test("a name with quotes in it keeps its spaces", () => {
  const t = newEvent("q", { ...ev("x", "2026-12-10T10:00:00Z", "2026-12-10T11:00:00Z"), guests: [{ email: "a@x.test", name: 'Ann "Bob" Lee' }, { email: "b@x.test", name: "Cy\tDee" }] });
  assert.deepEqual(parseIcs(t).events[0].guests.map((g) => g.name), ["Ann Bob Lee", "Cy Dee"]);
});

test("splitting from an extra date after the rule's own times are over adds no new days", () => {
  for (const rule of ["FREQ=DAILY;COUNT=3", "FREQ=DAILY;UNTIL=20270106T090000Z", "FREQ=DAILY;UNTIL=20270106"]) {
    const t = daily(rule, "RDATE:20270106T190000Z,20270120T090000Z,20270125T090000Z"), rid = Z("2027-01-20T09:00");
    assert.deepEqual(days(removeEvent(t, { uid: "u1", rid, scope: "following" }).text), ["01-04", "01-05", "01-06", "01-06"], rule);
    const out = change(t, "2027-01-20T09:00", "following", timed("2027-01-20T09:00", "2027-01-20T10:00", { title: "New" }));
    assert.deepEqual([days(out.text), days(out.next.text)], [["01-04", "01-05", "01-06", "01-06"], ["01-20", "01-25"]], rule);
  }
});

test("every event a change writes again gets a newer version, once; a change another app made from a time on stays one", () => {
  const now = Z("2027-02-01T00:00"), own = ["END:VEVENT", "BEGIN:VEVENT", "UID:u1", "DTSTAMP:20270101T000000Z", "SEQUENCE:7", "RECURRENCE-ID;RANGE=THISANDFUTURE:20270110T090000Z", "DTSTART:20270110T150000Z", "DTEND:20270110T160000Z", "SUMMARY:Own"];
  const t = daily(undefined, "SEQUENCE:4", ...own), of = (text) => parts(text).map((p) => ["SEQUENCE", "DTSTAMP"].map((n) => p.filter((l) => l.startsWith(n + ":")).map((l) => l.slice(n.length + 1)).join())), NEW = "20270201T000000Z";
  const all = change(t, "2027-01-05T09:00", "all", timed("2027-01-05T10:00", "2027-01-05T11:00"), { now }).text;
  assert.deepEqual(of(all), [["5", NEW], ["8", NEW]]);
  assert.match(all, /RECURRENCE-ID;RANGE=THISANDFUTURE:20270110T100000Z/);
  const split = change(t, "2027-01-08T09:00", "following", timed("2027-01-08T10:00", "2027-01-08T11:00"), { now });
  assert.deepEqual([of(split.text)[0], of(split.next.text)[1]], [["5", NEW], ["8", NEW]]);
  assert.match(split.next.text, /RANGE=THISANDFUTURE:20270110T100000Z/);
  assert.deepEqual(of(removeEvent(t, { uid: "u1", rid: Z("2027-01-08T09:00"), scope: "following", now }).text), [["5", NEW]]);
  // one that a change doesn't touch isn't written again
  assert.deepEqual(of(change(t, "2027-01-05T09:00", "all", timed("2027-01-05T09:00", "2027-01-05T10:00", { title: "New" }), { now }).text), [["5", NEW], ["7", "20270101T000000Z"]]);
});
