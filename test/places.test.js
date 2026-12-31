import test from "node:test";
import assert from "node:assert/strict";

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const { placeOf, rememberPlace, tilesFor } = await import("../src/core/places.js");

test("a place looked up before shows at once, however it's typed", () => {
  assert.equal(placeOf("Main St 1, Town"), undefined);
  rememberPlace("Main St 1, Town", { lat: 1, lon: 2, label: "x" }, 1000);
  const k = placeOf("  main st 1,   town ", 2000);
  assert.deepEqual(k.found, { lat: 1, lon: 2, label: "x" });
  assert.equal(k.fresh, true);
  assert.equal(placeOf("Main St 1, Town", 1000 + 31 * 86400_000).fresh, false);
});
test("not on the map is asked again after a day", () => {
  rememberPlace("Nowhere", null, 0);
  assert.equal(placeOf("Nowhere", 1000).found, null);
  assert.equal(placeOf("Nowhere", 1000).fresh, true);
  assert.equal(placeOf("Nowhere", 2 * 86400_000).fresh, false);
});
test("the map's pictures: OpenStreetMap's own, no key", () => {
  assert.equal(tilesFor().url, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
  assert.doesNotMatch(tilesFor().url, /key|carto/i);
  assert.match(tilesFor().opts.attribution, /href="https:\/\/www\.openstreetmap\.org\/copyright"/);
  // OpenStreetMap is told which site asks, and no more; an Android app must not say one
  assert.equal(tilesFor().opts.referrerPolicy, "strict-origin");
  globalThis.window = { calendarApp: { android: true } };
  try { assert.equal(tilesFor().opts.referrerPolicy, "no-referrer"); } finally { delete globalThis.window; }
});
