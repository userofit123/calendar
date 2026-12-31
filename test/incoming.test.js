import { test } from "node:test";
import assert from "node:assert/strict";
import { understand } from "../src/core/incoming.js";

// Calendar opened from elsewhere (src/core/incoming.js): what each kind of address or file asks for.
const ICS = (n) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${Array.from({ length: n }, (_, i) => `BEGIN:VEVENT\r\nUID:e${i}@x\r\nDTSTART:2027010${i + 1}T090000Z\r\nDTEND:2027010${i + 1}T100000Z\r\nSUMMARY:Dentist ${i}\r\nLOCATION:Main St\r\nDESCRIPTION:Bring the card\r\nEND:VEVENT\r\n`).join("")}END:VCALENDAR\r\n`;
const b64 = (s) => Buffer.from(s).toString("base64url");

test("incoming: one event in a file opens the New event form with it filled in", () => {
  const w = understand({ ics: ICS(1) });
  assert.equal(w.kind, "new");
  assert.deepEqual([w.ev.title, w.ev.where, w.ev.notes, w.ev.at, w.ev.end, w.ev.allDay], ["Dentist 0", "Main St", "Bring the card", Date.UTC(2027, 0, 1, 9), Date.UTC(2027, 0, 1, 10), false]);
  assert.equal(understand("calendar://ics?data=" + b64(ICS(1))).ev.title, "Dentist 0", "the same from Android's address");
});

test("incoming: several events are offered to add all at once", () => {
  assert.deepEqual(Object.entries(understand({ ics: ICS(3) })).filter(([k]) => k !== "ics"), [["kind", "many"], ["count", 3]]);
});

test("incoming: another app's Add to calendar, a webcal link, and what isn't Calendar's", () => {
  const w = understand("calendar://new?title=Lunch&start=1798790400000&end=1798794000000&where=Cafe&allDay=false");
  assert.deepEqual([w.kind, w.ev.title, w.ev.at, w.ev.end, w.ev.where], ["new", "Lunch", 1798790400000, 1798794000000, "Cafe"]);
  assert.deepEqual(understand("webcal://example.com/cal.ics"), { kind: "link", url: "https://example.com/cal.ics" });
  assert.equal(understand("https://example.com/"), null);
  assert.equal(understand({ ics: "not a calendar" }), null);
});

test("incoming: one event with a text too long for the form is added as it is, not cut", () => {
  const text = ICS(1).replace("SUMMARY:", `DESCRIPTION:${"a".repeat(5000)}\r\nSUMMARY:`).replace("DESCRIPTION:Bring the card", "X-A:1"), w = understand({ ics: text });
  assert.deepEqual([w.kind, w.count, w.ics], ["many", 1, text]);
});
