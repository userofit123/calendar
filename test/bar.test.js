import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// RULE (from the app's owner): the top bar's Back and Forward arrows ALWAYS sit either side of the period's name,
// ‹ December 2026 ›, in every layout, never together before or after it. This has come back more than once when a
// layout change moved the arrows with CSS `order` to keep them still; keep them still by the name's width instead
// (calendar.css, .cal-name-view). e2e/smoke.cjs checks the same in a browser at a desktop and a phone width.
const vue = fs.readFileSync(new URL("../src/components/calendar/CalendarApp.vue", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../src/styles/calendar.css", import.meta.url), "utf8");

test("the bar's markup is Back, the period's name, Forward, in that order", () => {
  const bar = vue.slice(vue.indexOf('<header ref="barEl"'), vue.indexOf("</header>"));
  const items = [...bar.matchAll(/class="[^"]*\b(cal-prev|cal-title|cal-next)\b/g)].map((m) => m[1]);
  assert.deepEqual(items, ["cal-prev", "cal-title", "cal-next"]);
});

test("no style moves Back, Forward or the name out of that order", () => {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const bad = [];
  for (const m of noComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [sel, body] = [m[1].trim(), m[2]];
    if (/\.cal-(prev|next|title)\b/.test(sel) && /(^|[;\s])order\s*:/.test(body)) bad.push(sel);
  }
  assert.deepEqual(bad, [], `these rules reorder the arrows or the name: ${bad.join(" | ")}`);
});
