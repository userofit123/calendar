import { test } from "node:test";
import assert from "node:assert/strict";
import { joinCalendar, splitForImport } from "../server/icsFile.js";
import { parseIcs } from "../server/ics.js";
import { cpuTime } from "./cpuTime.js";

const file = (title) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261210T080000Z\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("a long title with emoji comes out of an export and an import as it was, wherever its lines are split", () => {
  for (let n = 0; n <= 80; n++) {
    const title = "a".repeat(n) + "🎉".repeat(40);
    for (const [what, text] of [["export", joinCalendar(file(title), "Home")], ["import", splitForImport(file(title)).list[0].text]]) {
      const saved = Buffer.from(text, "utf8"); // as it is sent or saved
      assert.equal(parseIcs(saved.toString("utf8")).events[0].title, title, `${what}, after ${n} letters`);
      for (const l of saved.toString("utf8").split("\r\n")) assert.ok(Buffer.byteLength(l) <= 75, `${what}: a line of ${Buffer.byteLength(l)} bytes`);
    }
  }
});

test("a calendar's name is written so other apps read it back: backslash, comma, semicolon, line breaks", () => {
  assert.match(joinCalendar(file("x"), "Work \\ home, a;b\rc"), /^X-WR-CALNAME:Work \\\\ home\\, a\\;b\\nc\r$/m);
});

test("exporting a calendar with one very long line takes time by its length, not its square", () => {
  const t0 = cpuTime();
  joinCalendar(file("a".repeat(2_000_000)), "x");
  assert.ok(cpuTime() - t0 < 2000, `${Math.round(cpuTime() - t0)} ms`);
});

test("a big file with a long time zone is taken apart in good time", () => {
  const zone = `BEGIN:VTIMEZONE\r\nTZID:Z\r\n${"X-NOTE:a line of a zone\r\n".repeat(1500)}END:VTIMEZONE\r\n`;
  const text = `BEGIN:VCALENDAR\r\n${zone}${Array.from({ length: 1000 }, (_, i) => `BEGIN:VEVENT\r\nUID:u${i}\r\nDTSTART;TZID=Z:20270101T090000\r\nEND:VEVENT\r\n`).join("")}END:VCALENDAR`;
  const t0 = cpuTime(), { list } = splitForImport(text);
  assert.equal(list.length, 1000);
  assert.ok(list[999].text.includes(zone));
  assert.ok(cpuTime() - t0 < 1500, `${Math.round(cpuTime() - t0)} ms`);
});
