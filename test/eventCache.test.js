import { test } from "node:test";
import assert from "node:assert/strict";
import { eventCache } from "../src/lib/eventCache.js";

const DAY = 86_400_000, ev = (d) => ({ src: "a", uid: `e${d}`, title: `e${d}`, at: d * DAY + 1000, end: d * DAY + 2000 });

test("what was read lately: given back only when every day asked for was read", () => {
  const c = eventCache(() => [0, 40 * DAY]);
  c.put(0, 10 * DAY, [ev(2), ev(8)]);
  assert.equal(c.get(5 * DAY, 15 * DAY), null);
  c.put(10 * DAY, 20 * DAY, [ev(12)]);
  assert.deepEqual(c.get(5 * DAY, 15 * DAY).map((e) => e.uid), ["e8", "e12"]);
  c.put(0, 20 * DAY, [ev(9)]); // read again: it takes the place of what it covers
  assert.deepEqual(c.get(0, 20 * DAY).map((e) => e.uid), ["e9"]);
  c.clear();
  assert.equal(c.get(0, DAY), null);
});

test("what is far from what is on screen is let go of", () => {
  let near = [0, 40 * DAY];
  const c = eventCache(() => near);
  c.put(0, 10 * DAY, [ev(2)]);
  near = [400 * DAY, 440 * DAY];
  c.put(400 * DAY, 440 * DAY, [ev(410)]);
  assert.equal(c.get(0, 10 * DAY), null);
  assert.equal(c.get(400 * DAY, 440 * DAY).length, 1);
});
