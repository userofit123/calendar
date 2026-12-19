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
