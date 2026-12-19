import { test } from "node:test";
import assert from "node:assert/strict";
import { candlesUrl } from "../src/lib/candles.js";

test("a place's candle-lighting link: its point, its zone, the minutes before sunset, nothing else", () => {
  const u = new URL(candlesUrl({ lat: 31.76904, lon: 35.21633, tzid: "Asia/Jerusalem", minutes: 40 }));
  assert.equal(u.origin + u.pathname, "https://www.hebcal.com/hebcal");
  assert.deepEqual(Object.fromEntries(u.searchParams), { v: "1", cfg: "ics", c: "on", b: "40", M: "on", latitude: "31.7690", longitude: "35.2163", tzid: "Asia/Jerusalem", year: "now" });
  assert.equal(new URL(candlesUrl({ lat: 1, lon: 2, tzid: "UTC", minutes: 7 })).searchParams.get("b"), "18");
});
