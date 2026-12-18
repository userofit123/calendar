import { test } from "node:test";
import assert from "node:assert/strict";
import { rangePieces, joinPieces, RANGE_MAX } from "../src/lib/calendar.js";

test("a long range is asked for in pieces the server takes whole", () => {
  const day = 86400_000, from = 0, to = 549 * day;
  const ps = rangePieces(from, to);
  assert.equal(ps[0][0], from);
  assert.equal(ps.at(-1)[1], to);
  for (const [a, b] of ps) assert.ok(b - a <= RANGE_MAX && b > a);
  for (let i = 1; i < ps.length; i++) assert.equal(ps[i][0], ps[i - 1][1]);
  assert.deepEqual(rangePieces(5, 5), []);
});

test("an event that crosses a cut is kept once", () => {
  const a = { src: "w", uid: "x", at: 10 }, b = { src: "w", uid: "x", at: 20 }, c = { src: "p", uid: "d", day: "2026-12-01" };
  assert.deepEqual(joinPieces([[a, c], [{ ...a }, b], [{ ...c }], null]), [a, c, b]);
});
