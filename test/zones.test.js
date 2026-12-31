// Time zones: ones only a file describes, Outlook's names, and the hours the clocks change in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, upcoming, toMoment, wallOf, resolveZone, WINDOWS_ZONES } from "../server/ics.js";
import { changeEvent } from "../server/icsEdit.js";
import { cpuTime } from "./cpuTime.js";

const NY = `BEGIN:STANDARD\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:-0400\r\nTZOFFSETTO:-0500\r\nRRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\nRRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3\r\nEND:DAYLIGHT\r\n`;
const file = (zone, rules, start, more = "") => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTIMEZONE\r\nTZID:${zone}\r\n${rules}END:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:A\r\nDTSTART;TZID="${zone}":${start}\r\n${more}END:VEVENT\r\nEND:VCALENDAR\r\n`;
const at = (text) => new Date(parseIcs(text).events[0].start.at).toISOString().slice(0, 16);

test("a time zone with a name nobody knows goes by the hours its file gives, summer and winter", () => {
  for (const z of ["Customized Time Zone", "tzone://Microsoft/Custom", "(UTC-05:00) Eastern Time (US & Canada)", "Eastern Time", "(UTC+03:30) Office"]) {
    assert.equal(at(file(z, NY, "20270705T090000")), "2027-07-05T13:00", z);
    assert.equal(at(file(z, NY, "20270105T090000")), "2027-01-05T14:00", z);
  }
  // a zone everyone knows goes by what everyone knows, whatever the file says
  assert.equal(at(file("Europe/Berlin", NY, "20270705T090000")), "2027-07-05T07:00");
  // no description at all: the offset in its name, as before
  assert.equal(resolveZone("(UTC-05:00) Eastern Time (US & Canada)"), "Etc/GMT+5");
});

test("a described zone: one that never changes, rules that ended, single changes, and before the first one", () => {
  const std = (from, to, start, more = "") => `BEGIN:STANDARD\r\nDTSTART:${start}\r\nTZOFFSETFROM:${from}\r\nTZOFFSETTO:${to}\r\n${more}END:STANDARD\r\n`;
  assert.equal(at(file("Here", std("+0545", "+0545", "16010101T000000"), "20270705T090000")), "2027-07-05T03:15");
  // summer time until 2006 only (its last change included: it ends as a moment, 01:00 UTC, on a 03:00 clock)
  const old = std("+0200", "+0100", "19961027T030000", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10;UNTIL=20061029T010000Z\r\n") + std("+0100", "+0200", "19970330T020000", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3;UNTIL=20060326T010000Z\r\n");
  assert.equal(at(file("Here", old, "20060705T090000")), "2006-07-05T07:00");
  assert.equal(at(file("Here", old, "20061205T090000")), "2006-12-05T08:00");
  assert.equal(at(file("Here", old, "20270705T090000")), "2027-07-05T08:00");
  const once = std("+0300", "+0400", "20270601T000000", "RDATE:20280601T000000\r\n") + std("+0400", "+0300", "20271001T000000");
  assert.deepEqual(["20270501T090000", "20270701T090000", "20271101T090000", "20280701T090000"].map((t) => at(file("Here", once, t))),
    ["2027-05-01T06:00", "2027-07-01T05:00", "2027-11-01T06:00", "2028-07-01T05:00"]);
});

test("a repeating event in a described zone keeps its hour over the change, doesn't name the zone to the page, and is changed in its own zone", () => {
  const text = file("Customized Time Zone", NY, "20270301T090000", "DTEND;TZID=\"Customized Time Zone\":20270301T100000\r\nRRULE:FREQ=WEEKLY\r\n");
  const list = upcoming(parseIcs(text).events, Date.UTC(2027, 2, 1), Date.UTC(2027, 2, 24));
  assert.deepEqual(list.map((e) => new Date(e.at).toISOString().slice(5, 16)), ["03-01T14:00", "03-08T14:00", "03-15T13:00", "03-22T13:00"]);
  assert.ok(list.every((e) => e.zone === undefined));
  const out = changeEvent(text, { uid: "1", scope: "all", rid: list[0].rid, e: { title: "A", allDay: false, at: list[0].at + 3600_000, end: list[0].end + 3600_000 }, repeat: "keep" });
  assert.match(out.text, /DTSTART;TZID="?Customized Time Zone"?:20270301T100000/);
});

test("described zones made to be slow are read in good time", () => {
  const days = "BYDAY=" + ["SU", "MO", "TU", "WE", "TH", "FR", "SA"].join(",");
  const heavy = `BEGIN:STANDARD\r\nDTSTART:00010101T000000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;${days};COUNT=99999999\r\nEND:STANDARD\r\n`.repeat(3);
  const text = `BEGIN:VCALENDAR\r\n${Array.from({ length: 5000 }, (_, i) => `BEGIN:VTIMEZONE\r\nTZID:z${i}\r\n${heavy}END:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:${i}\r\nDTSTART;TZID=z${i}:20270105T090000\r\nEND:VEVENT\r\n`).join("")}END:VCALENDAR`;
  const t0 = cpuTime();
  assert.equal(parseIcs(text).events.length, 5000);
  assert.ok(cpuTime() - t0 < 4000, `${Math.round(cpuTime() - t0)} ms`);
});

test("Outlook's names for zones are all known", () => {
  for (const [win, iana] of Object.entries({ "Omsk Standard Time": "Asia/Omsk", "Line Islands Standard Time": "Pacific/Kiritimati", "Cuba Standard Time": "America/Havana" })) assert.equal(resolveZone(win), iana);
  assert.ok(Object.keys(WINDOWS_ZONES).length > 130);
});

test("the hours the clocks change in: a skipped time is an hour on, a doubled one is the first", () => {
  const t = (tz, ...w) => new Date(toMoment(...w, 0, tz)).toISOString().slice(0, 16);
  assert.equal(t("America/New_York", 2027, 2, 14, 2, 30), "2027-03-14T07:30"); // 3:30 summer time
  assert.deepEqual(wallOf(toMoment(2027, 2, 14, 2, 30, 0, "America/New_York"), "America/New_York").slice(3, 5), [3, 30]);
  assert.equal(t("America/New_York", 2027, 10, 7, 1, 30), "2027-11-07T05:30"); // still summer time
  assert.equal(t("Pacific/Auckland", 2027, 8, 26, 2, 30), "2027-09-25T14:30");
  assert.deepEqual(wallOf(toMoment(2027, 8, 26, 2, 30, 0, "Pacific/Auckland"), "Pacific/Auckland").slice(3, 5), [3, 30]);
  assert.equal(t("Pacific/Auckland", 2027, 3, 4, 2, 30), "2027-04-03T13:30");
  assert.equal(t("Europe/Berlin", 2027, 6, 5, 9, 0), "2027-07-05T07:00");
});
