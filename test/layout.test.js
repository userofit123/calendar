import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Layout rules that once broke, checked so they stay fixed.
const css = fs.readFileSync(new URL("../src/styles/calendar.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (sel) => css.split("}").find((b) => b.split("{")[0].trim() === sel)?.split("{")[1] ?? "";

test("switching events keeps the calendar still: the view and the panel each have their cell of the one row", () => {
  // While one event's panel goes and the next one's comes, there are two panels; placed by themselves, the second would
  // open a second row and the calendar would jump up for a moment.
  assert.match(rule(".cal-main > .cal-view"), /grid-row:\s*1/);
  assert.match(rule(".cal-main > .cal-panel"), /grid-row:\s*1/);
  assert.match(rule(".cal-main > .cal-panel"), /grid-column:\s*-2\s*\/\s*-1/);
});

test("a done task goes after what is still to do on its day, in every list of a day", async () => {
  const { eventsOn, dayMap, fromKey } = await import("../src/lib/calendar.js");
  const d = fromKey("2027-01-05");
  const t = (title, done) => ({ title, allDay: true, day: "2027-01-05", endDay: "2027-01-06", task: true, done });
  const list = [t("A done", true), t("B open", false), { title: "Meeting", at: d + 10 * 3600e3, end: d + 11 * 3600e3 }];
  assert.deepEqual(eventsOn(list, d).map((e) => e.title), ["B open", "Meeting", "A done"]);
  assert.deepEqual(dayMap(list).get(d).map((e) => e.title), ["B open", "Meeting", "A done"]);
});
