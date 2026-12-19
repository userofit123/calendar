import { test } from "node:test";
import assert from "node:assert/strict";
import { motusInfo } from "../src/lib/motus.js";

test("a Motus workout: how long and how many sets", () => {
  assert.deepEqual(motusInfo({ uid: "workout-1@motus", notes: "1 h 5 min · 12 sets" }), { kind: "workout", length: "1 h 5 min", sets: 12, steps: null, going: false });
  assert.equal(motusInfo({ uid: "workout-2@motus", notes: "20 min · 4 sets · in progress" }).going, true);
});
test("a walk or hike: how long and the steps", () => {
  assert.deepEqual(motusInfo({ uid: "activity-9@motus", notes: "45 min · 8432 steps" }), { kind: "activity", length: "45 min", sets: null, steps: 8432, going: false });
});
test("a plan", () => assert.deepEqual(motusInfo({ uid: "plan-s1-2026-12-20@motus", notes: "Planned in Motus" }), { kind: "plan" }));
test("anything else is not Motus's", () => {
  assert.equal(motusInfo({ uid: "abc@google.com", notes: "45 min · 12 sets" }), null);
  assert.equal(motusInfo({}), null);
});
