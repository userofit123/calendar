import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// The time now is one clock (src/core/today.js), which also moves on when the app comes back after sleep.
test("a past event dims as soon as the app comes back, not a minute later", async (t) => {
  t.after(() => { delete globalThis.localStorage; delete globalThis.addEventListener; delete globalThis.document; });
  await import("vue"); // (before there is a document: it looks for a real one)
  const heard = {};
  globalThis.localStorage = { getItem: (k) => (k === "calendar:dim-past" ? "on" : null) };
  globalThis.addEventListener = (what, f) => (heard[what] = f);
  globalThis.document = { addEventListener() {} };
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: Date.UTC(2026, 5, 15, 12) });
  const { dimmed } = await import("../src/core/viewPrefs.js");
  const end = Date.now() + 3600_000;
  assert.equal(dimmed(end), false);
  t.mock.timers.setTime(end + 1); // (asleep: no timer ran)
  heard.focus();
  assert.equal(dimmed(end), true);
});

test("nothing else keeps a clock of its own", () => {
  const src = new URL("../src/", import.meta.url);
  const own = fs.readdirSync(src, { recursive: true }).filter((f) => /\.(js|vue)$/.test(f) && /setInterval\([^\n]*, 60_000\)/.test(fs.readFileSync(new URL(f, src), "utf8")));
  assert.deepEqual(own.map((f) => f.replaceAll("\\", "/")), ["core/today.js"]);
});
