import { test } from "node:test";
import assert from "node:assert/strict";
import { useZone } from "../src/core/zone.js";

// The calendar shows a chosen time zone: the page's "local" time becomes that zone's (core/zone.js). Here the
// computer's own is UTC and the chosen one New York (5 hours behind in winter, 4 in summer).
process.env.TZ = "UTC";
const RealUTC = Date.UTC;

test("zone: a moment reads as the chosen zone's day and hour, and moments themselves stay the same", () => {
  assert.equal(useZone("America/New_York"), true);
  const t = RealUTC(2027, 0, 5, 3, 30); // 03:30 UTC = 22:30 the day before in New York
  const d = new Date(t);
  assert.equal(d.getTime(), t, "the moment is unchanged");
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes()], [2027, 0, 4, 1, 22, 30]);
  assert.equal(d.getTimezoneOffset(), 300);
  // made from a wall clock reading: that reading on New York's clock
  assert.equal(new Date(2027, 0, 5, 9).getTime(), RealUTC(2027, 0, 5, 14));
  assert.equal(new Date(2027, 6, 5, 9).getTime(), RealUTC(2027, 6, 5, 13), "summer time");
  assert.equal(new Date("2027-01-05T09:00").getTime(), RealUTC(2027, 0, 5, 14));
  assert.equal(new Date("2027-01-05T09:00Z").getTime(), RealUTC(2027, 0, 5, 9), "a time with its zone is left as it is");
  // midnight, the way the calendar finds a day's start
  const m = new Date(t); m.setHours(0, 0, 0, 0);
  assert.equal(m.getTime(), RealUTC(2027, 0, 4, 5));
  // a day added across the clock change keeps the hour
  const c = new Date(2027, 2, 13, 10); c.setDate(c.getDate() + 1);
  assert.deepEqual([c.getDate(), c.getHours()], [14, 10]);
  assert.equal(c.getTime() - new Date(2027, 2, 13, 10).getTime(), 23 * 3600e3, "that day is 23 hours long");
  // words: on the zone's clock unless another is asked for
  assert.equal(new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }), "10:30 PM");
  assert.equal(new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }), "3:30 AM");
  assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, "America/New_York");
  assert.ok(new Date() instanceof Date && Date.now() > 0 && typeof Date.UTC === "function");
});
