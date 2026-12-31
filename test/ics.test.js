import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, upcoming, faulty, resolveZone, WINDOWS_ZONES } from "../server/ics.js";
import { cpuTime } from "./cpuTime.js";

// One event (lines between BEGIN/END:VEVENT) in a calendar, spread over a window given as UTC dates.
const cal = (...events) => `BEGIN:VCALENDAR\r\n${events.map((e) => `BEGIN:VEVENT\r\nUID:${e.uid ?? "x"}\r\nSUMMARY:${e.title ?? "Thing"}\r\n${e.body.trim().split("\n").map((l) => l.trim()).join("\r\n")}\r\nEND:VEVENT`).join("\r\n")}\r\nEND:VCALENDAR`;
const spread = (text, from, to) => upcoming(parseIcs(text).events, Date.parse(from), Date.parse(to));
const isoList = (list) => list.map((e) => new Date(e.at).toISOString().replace(":00.000Z", "Z"));
const dates = (list) => list.map((e) => new Date(e.at).toISOString().slice(0, 10));

test("weekdays only, as DAILY or WEEKLY with BYDAY, never on a weekend", () => {
  for (const rule of ["FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"]) {
    const list = spread(cal({ body: `DTSTART:20261201T080000Z\nDURATION:PT30M\nRRULE:${rule}` }), "2026-12-01", "2026-12-15");
    assert.deepEqual(dates(list), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-14"], rule);
    for (const e of list) assert.ok(![0, 6].includes(new Date(e.at).getUTCDay()));
  }
});

test("every other week on Monday and Wednesday", () => {
  const list = spread(cal({ body: "DTSTART:20261130T100000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" }), "2026-11-30", "2026-12-31");
  assert.deepEqual(dates(list), ["2026-11-30", "2026-12-02", "2026-12-14", "2026-12-16", "2026-12-28", "2026-12-30"]);
});

test("monthly: first Monday, last Friday, last day, last weekday (BYSETPOS), and the 31st skipping short months", () => {
  const w = ["2026-12-01", "2027-03-01"];
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261207T090000Z\nRRULE:FREQ=MONTHLY;BYDAY=1MO" }), ...w)), ["2026-12-07", "2027-01-04", "2027-02-01"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261225T090000Z\nRRULE:FREQ=MONTHLY;BYDAY=-1FR" }), ...w)), ["2026-12-25", "2027-01-29", "2027-02-26"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261231T090000Z\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1" }), ...w)), ["2026-12-31", "2027-01-31", "2027-02-28"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261231T090000Z\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1" }), ...w)), ["2026-12-31", "2027-01-29", "2027-02-26"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261231T090000Z\nRRULE:FREQ=MONTHLY" }), "2026-12-01", "2027-06-01")), ["2026-12-31", "2027-01-31", "2027-03-31", "2027-05-31"]);
  // BYMONTHDAY together with BYDAY: Friday the 13th
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261113T090000Z\nRRULE:FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13" }), "2026-11-01", "2027-12-31")), ["2026-11-13", "2027-08-13"]);
});

test("yearly: fourth Thursday of November, last Sunday of March, a birthday", () => {
  const w = ["2026-01-01", "2028-12-31"];
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261126T170000Z\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH" }), ...w)), ["2026-11-26", "2027-11-25", "2028-11-23"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20260329T010000Z\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU" }), ...w)), ["2026-03-29", "2027-03-28", "2028-03-26"]);
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20240229T120000Z\nRRULE:FREQ=YEARLY" }), "2024-01-01", "2029-01-01")), ["2024-02-29", "2028-02-29"]);
});

test("a daily event that started in 2008 still shows today; COUNT is counted from the start", () => {
  const old = spread(cal({ body: "DTSTART:20080101T080000Z\nDURATION:PT1H\nRRULE:FREQ=DAILY" }), "2026-12-01", "2026-12-08");
  assert.deepEqual(isoList(old), ["2026-12-01T08:00Z", "2026-12-02T08:00Z", "2026-12-03T08:00Z", "2026-12-04T08:00Z", "2026-12-05T08:00Z", "2026-12-06T08:00Z", "2026-12-07T08:00Z"]);
  const weekly = spread(cal({ body: "DTSTART;TZID=Europe/Berlin:20080107T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO" }), "2026-12-01", "2026-12-15");
  assert.deepEqual(isoList(weekly), ["2026-12-07T08:00Z", "2026-12-14T08:00Z"]);
  // 340 days from Jan 1st ends on Dec 6th
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20260101T080000Z\nRRULE:FREQ=DAILY;COUNT=340" }), "2026-12-01", "2026-12-31")),
    ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  assert.equal(spread(cal({ body: "DTSTART:20080101T080000Z\nRRULE:FREQ=DAILY;COUNT=10" }), "2026-12-01", "2026-12-31").length, 0);
  // COUNT with BYDAY counts occurrences, not weeks
  assert.deepEqual(dates(spread(cal({ body: "DTSTART:20261201T090000Z\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=3" }), "2026-12-01", "2026-12-31")), ["2026-12-01", "2026-12-03", "2026-12-08"]);
});

test("UNTIL as a plain date includes that last day", () => {
  const list = spread(cal({ body: "DTSTART;TZID=Europe/Berlin:20261201T090000\nRRULE:FREQ=DAILY;UNTIL=20261205" }), "2026-11-30", "2026-12-31");
  assert.deepEqual(dates(list), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  const utc = spread(cal({ body: "DTSTART;TZID=Europe/Berlin:20261201T090000\nRRULE:FREQ=DAILY;UNTIL=20261203T080000Z" }), "2026-11-30", "2026-12-31");
  assert.deepEqual(dates(utc), ["2026-12-01", "2026-12-02", "2026-12-03"]);
});

test("repeats stay at 09:00 Berlin time across the end of March, and EXDATE still matches after the change", () => {
  const body = "DTSTART;TZID=Europe/Berlin:20270315T090000\nDTEND;TZID=Europe/Berlin:20270315T100000\nRRULE:FREQ=WEEKLY";
  const list = spread(cal({ body }), "2027-03-14", "2027-04-20");
  // Clocks go forward on March 28th 2027: 08:00 UTC before, 07:00 UTC after
  assert.deepEqual(isoList(list), ["2027-03-15T08:00Z", "2027-03-22T08:00Z", "2027-03-29T07:00Z", "2027-04-05T07:00Z", "2027-04-12T07:00Z", "2027-04-19T07:00Z"]);
  for (const e of list) assert.equal(e.end - e.at, 3600_000);
  const skipped = spread(cal({ body: body + "\nEXDATE;TZID=Europe/Berlin:20270405T090000\nEXDATE:20270412T070000Z" }), "2027-03-14", "2027-04-20");
  assert.deepEqual(isoList(skipped), ["2027-03-15T08:00Z", "2027-03-22T08:00Z", "2027-03-29T07:00Z", "2027-04-19T07:00Z"]);
  // and back in late October
  const autumn = spread(cal({ body: "DTSTART;TZID=Europe/Berlin:20261019T090000\nRRULE:FREQ=WEEKLY" }), "2026-10-18", "2026-11-03");
  assert.deepEqual(isoList(autumn), ["2026-10-19T07:00Z", "2026-10-26T08:00Z", "2026-11-02T08:00Z"]);
});

test("Windows (Outlook) and odd time zone names", () => {
  const at = (tzid, time = "20261210T120000") => isoList(spread(cal({ body: `DTSTART;TZID=${tzid}:${time}` }), "2026-12-01", "2026-12-31"))[0];
  assert.equal(at("W. Europe Standard Time"), "2026-12-10T11:00Z");
  assert.equal(at('"W. Europe Standard Time"'), "2026-12-10T11:00Z");
  assert.equal(at("Pacific Standard Time", "20261210T090000"), "2026-12-10T17:00Z");
  assert.equal(at("Tokyo Standard Time", "20261210T090000"), "2026-12-10T00:00Z");
  assert.equal(at("/mozilla.org/20050126_1/Europe/Berlin"), "2026-12-10T11:00Z");
  assert.equal(at("/citadel.org/20190914_1/America/New_York"), "2026-12-10T17:00Z");
  for (const [win, iana] of Object.entries(WINDOWS_ZONES)) assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: iana }), win);
  assert.equal(resolveZone("Europe/Berlin"), "Europe/Berlin");
  assert.equal(resolveZone("Not a zone"), null);
  // A custom TZID explained by its VTIMEZONE's X-LIC-LOCATION
  const text = `BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:My Office\r\nX-LIC-LOCATION:Asia/Tokyo\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:o\r\nDTSTART;TZID=My Office:20261210T090000\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  assert.deepEqual(isoList(spread(text, "2026-12-01", "2026-12-31")), ["2026-12-10T00:00Z"]);
  // Weekly in a Windows zone keeps its wall time across the US change (Nov 1st 2026)
  const us = spread(cal({ body: "DTSTART;TZID=Pacific Standard Time:20261026T090000\nRRULE:FREQ=WEEKLY" }), "2026-10-25", "2026-11-03");
  assert.deepEqual(isoList(us), ["2026-10-26T16:00Z", "2026-11-02T17:00Z"]);
});

test("whole-day events are dates, not moments", () => {
  const list = spread(cal({ title: "Holiday", body: "DTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261226" }), "2026-12-01", "2026-12-31");
  assert.equal(list.length, 1);
  assert.equal(list[0].allDay, true);
  assert.equal(list[0].day, "2026-12-24");
  assert.equal(list[0].endDay, "2026-12-26");
  assert.equal(list[0].at, Date.UTC(2026, 11, 24)); // the same whatever the server's own time zone is
  const yearly = spread(cal({ title: "Birthday", body: "DTSTART;VALUE=DATE:19900105\nRRULE:FREQ=YEARLY" }), "2027-01-01", "2027-01-31");
  assert.deepEqual(yearly.map((e) => [e.day, e.endDay]), [["2027-01-05", "2027-01-06"]]);
  const skipped = spread(cal({ body: "DTSTART;VALUE=DATE:20261201\nRRULE:FREQ=DAILY;COUNT=3\nEXDATE;VALUE=DATE:20261202" }), "2026-11-30", "2026-12-31");
  assert.deepEqual(skipped.map((e) => e.day), ["2026-12-01", "2026-12-03"]);
});

test("a moved or cancelled single repeat replaces the usual one (RECURRENCE-ID)", () => {
  const text = cal(
    { uid: "m", title: "Standup", body: "DTSTART;TZID=Europe/Berlin:20270322T090000\nDURATION:PT15M\nRRULE:FREQ=WEEKLY;COUNT=4" },
    { uid: "m", title: "Standup (moved)", body: "RECURRENCE-ID;TZID=Europe/Berlin:20270329T090000\nDTSTART;TZID=Europe/Berlin:20270330T140000\nDURATION:PT15M" },
    { uid: "m", title: "Standup", body: "RECURRENCE-ID:20270405T070000Z\nDTSTART;TZID=Europe/Berlin:20270405T090000\nSTATUS:CANCELLED" },
  );
  const list = spread(text, "2027-03-20", "2027-04-30");
  assert.deepEqual(list.map((e) => [new Date(e.at).toISOString().replace(":00.000Z", "Z"), e.title]), [
    ["2027-03-22T08:00Z", "Standup"], ["2027-03-30T12:00Z", "Standup (moved)"], ["2027-04-12T07:00Z", "Standup"]]);
});

test("RDATE adds extra times", () => {
  const list = spread(cal({ body: "DTSTART:20261201T090000Z\nRRULE:FREQ=WEEKLY;COUNT=2\nRDATE:20261203T150000Z" }), "2026-11-30", "2026-12-31");
  assert.deepEqual(isoList(list), ["2026-12-01T09:00Z", "2026-12-03T15:00Z", "2026-12-08T09:00Z"]);
});

// Work that grows with the file, not with its square: each of these took from 5 seconds to minutes.
test("a file made to be slow is worked out in good time", () => {
  const stampOf = (i) => new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const many = (n, one) => Array(n).fill(one).join(",");
  const quick = (what, text, count) => {
    const t0 = cpuTime(), list = spread(text, "2026-12-01", "2027-03-31");
    assert.ok(cpuTime() - t0 < 2000, `${what}: ${Math.round(cpuTime() - t0)} ms`);
    assert.equal(list.length, count, what);
  };
  quick("changed times of one event, with no series", `BEGIN:VCALENDAR\r\n${Array.from({ length: 36_000 }, (_, i) => `BEGIN:VEVENT\r\nUID:x\r\nRECURRENCE-ID:${stampOf(i)}\r\nDTSTART:${stampOf(i)}\r\nEND:VEVENT\r\n`).join("")}END:VCALENDAR`, 36_000);
  // the first Monday of each month, said 100,000 times, is still one a month (and the start)
  quick("a long BYDAY", cal({ body: `DTSTART:20261201T080000Z\nRRULE:FREQ=MONTHLY;BYDAY=${many(100_000, "1MO")}` }), 5);
  quick("a long BYDAY and BYMONTHDAY", cal({ body: `DTSTART:20261113T080000Z\nRRULE:FREQ=MONTHLY;BYDAY=${many(100_000, "FR")};BYMONTHDAY=${many(100_000, "13")}` }), 0);
  quick("a long BYMONTH and BYSETPOS", cal({ body: `DTSTART:20261201T080000Z\nRRULE:FREQ=YEARLY;BYMONTH=${many(100_000, "1")};BYDAY=MO;BYSETPOS=${many(100_000, "-1")}` }), 2);
  quick("150,000 left-out times", cal({ body: `DTSTART:20261201T080000Z\nRRULE:FREQ=DAILY;COUNT=5\nEXDATE:${many(150_000, "20261202T080000Z")}` }), 4);
});

test("the time limit is kept by rules whose periods hold no days", () => {
  const events = parseIcs(cal(...Array.from({ length: 4000 }, (_, i) => ({ uid: `u${i}`, body: "DTSTART:19000101T080000Z\nRRULE:FREQ=YEARLY;COUNT=9;BYMONTH=2;BYMONTHDAY=30,31;BYDAY=MO,TU,WE,1MO,2TU" })))).events;
  const t0 = cpuTime();
  upcoming(events, Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1), { left: 1e9, until: Date.now() + 50 });
  assert.ok(cpuTime() - t0 < 500, `${Math.round(cpuTime() - t0)} ms`);
});

test("an event whose times make no sense is left out, and the others show", () => {
  const good = { uid: "good", title: "Good", body: "DTSTART:20261210T080000Z" };
  for (const body of ["DTSTART;VALUE=DATE:20261210\nDURATION:P99999999999W", "DTSTART:20261210T080000Z\nDURATION:P99999999999W", "DTSTART:20261210T080000Z\nDURATION:P" + "9".repeat(400) + "W", "DTSTART:soon"]) {
    const text = cal(good, { uid: "bad", body });
    assert.deepEqual(spread(text, "2026-12-01", "2026-12-31").map((e) => e.title), ["Good"], body.slice(0, 60));
    assert.deepEqual(parseIcs(text).events.map(faulty), [false, true], body.slice(0, 60));
  }
  // not faulty: no length, an end before the start, one that never ends in practice, a cancelled time without a start
  for (const body of ["DTSTART:20261210T080000Z", "DTSTART:20261210T080000Z\nDTEND:20261209T080000Z", "DTSTART:20261210T080000Z\nDTEND:99991231T235959Z", "RECURRENCE-ID:20261210T080000Z\nSTATUS:CANCELLED"])
    assert.equal(faulty(parseIcs(cal({ body })).events[0]), false, body);
  // a time zone named like something every object has
  for (const zone of ["constructor", "__proto__", "toString"])
    assert.equal(spread(cal(good, { uid: "z", title: "Zone", body: `DTSTART;TZID=${zone}:20261211T080000` }), "2026-12-01", "2026-12-31").length, 2, zone);
});

test("a backslash before an n stays a backslash, and a text cut short never ends in half an emoji", () => {
  const read = (v) => parseIcs(`BEGIN:VEVENT\r\nDESCRIPTION:${v}\r\nEND:VEVENT`).events[0].notes;
  assert.equal(read("C:\\\\new\\nline\\, two\\;\\N\\\\\\n"), "C:\\new\nline, two;\n\\\n");
  assert.equal(read("a".repeat(3999) + "🎉🎉"), "a".repeat(3999));
  assert.equal(read("a".repeat(3998) + "🎉🎉"), "a".repeat(3998) + "🎉");
});

test("a time zone's name of any length, named by many dates, is read in good time", () => {
  const t0 = cpuTime(), zone = "x/".repeat(500_000);
  parseIcs(`BEGIN:VEVENT\r\nDTSTART;TZID=${zone}:20270101T090000\r\nEXDATE;TZID=${zone}:${"20270101T090000,".repeat(50_000)}\r\nEND:VEVENT`);
  assert.ok(cpuTime() - t0 < 2000, `${Math.round(cpuTime() - t0)} ms`);
});
