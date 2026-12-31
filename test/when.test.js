import { test } from "node:test";
import assert from "node:assert/strict";
import { ago, activeAgo } from "../src/lib/when.js";

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H, now = new Date(2026, 5, 15, 12).getTime();

test("how long ago, short and in whole words", () => {
  assert.deepEqual([20_000, 5 * MIN, 3 * H, 30 * H].map((x) => ago(now - x, now)), ["Just now", "5 min ago", "3 h ago", "Yesterday"]);
  assert.deepEqual([4 * MIN, 5 * MIN, H, 3 * H, 30 * H, 3 * DAY].map((x) => activeAgo(now - x, now)),
    ["Active now", "Active 5 minutes ago", "Active an hour ago", "Active 3 hours ago", "Active yesterday", "Active 3 days ago"]);
  assert.deepEqual([ago(0, now), activeAgo(undefined, now)], ["", ""]);
  assert.match(activeAgo(now - 60 * DAY, now), /^Active .*2026/);
});
