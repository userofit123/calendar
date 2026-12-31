import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// A device whose language has a calendar of its own (core/zone.js useGregorian): the month and year named are the ones
// the grids show. Each language in a Node of its own, started as the app starts.
const names = (lang) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
  await import("./src/core/zoneStart.js");
  const { periodName } = await import("./src/lib/calendar.js"), { hebrewDate } = await import("./src/lib/hebrewDate.js");
  const d = new Date(2026, 11, 31).getTime();
  console.log(JSON.stringify({ lang: new Intl.DateTimeFormat().resolvedOptions().locale, title: periodName("month", d), day: periodName("day", d), hebrew: hebrewDate(d, "en"),
    made: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(d) }));`],
{ cwd: new URL("..", import.meta.url), env: { ...process.env, LC_ALL: lang.replace("-", "_") + ".UTF-8", TZ: "UTC" }, encoding: "utf8" }));

for (const lang of ["fa-IR", "th-TH", "ar-SA", "ar-EG", "ckb-IR", "ja-JP", "he-IL", "en-US"]) test(`${lang}: the title names the grid's month`, (t) => {
  const got = names(lang), say = (o) => new Date(Date.UTC(2026, 11, 31)).toLocaleDateString(lang, { timeZone: "UTC", calendar: "gregory", ...o });
  if (got.lang !== lang) return t.skip(`this Node has no ${lang}`);
  assert.equal(got.title, say({ month: "long", year: "numeric" }));
  assert.equal(got.made, got.title);
  assert.equal(got.day, say({ weekday: "long", month: "long", day: "numeric" }));
  assert.match(got.hebrew, /Tevet/);
});
