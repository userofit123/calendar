import { test } from "node:test";
import assert from "node:assert/strict";
import { createCache } from "../server/calendarCache.js";

// After a change made here, what is kept is from before it: a read that fails or takes too long doesn't make it count as read
const gone = () => Object.assign(new Error("no"), { reason: "unreachable" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function calendar() {
  const cache = createCache({ sourceMs: 60 }), it = { read: async () => "old" };
  it.look = async () => { const c = cache.keep("me:a:", 60_000, () => it.read()); await c.job; return { value: c.value, old: c.stale, failed: !!c.error }; };
  it.changed = () => cache.stale("me:a:");
  return it;
}

test("a failed read after a change: still to be read, then told as failing, never as read", async () => {
  const cal = calendar();
  assert.deepEqual(await cal.look(), { value: "old", old: false, failed: false });
  cal.changed(); cal.read = async () => { throw gone(); };
  assert.deepEqual(await cal.look(), { value: "old", old: true, failed: false });
  assert.deepEqual(await cal.look(), { value: "old", old: false, failed: true });
  cal.changed(); cal.read = async () => "new";
  assert.deepEqual(await cal.look(), { value: "new", old: false, failed: false });
});

test("a read after a change that takes too long: still to be read until its answer is in", async () => {
  const cal = calendar();
  await cal.look();
  cal.changed(); cal.read = async () => { await wait(90); return "new"; };
  assert.deepEqual(await cal.look(), { value: "old", old: true, failed: false });
  assert.deepEqual(await cal.look(), { value: "new", old: false, failed: false });
});

test("with nothing changed, one missed read isn't told and doesn't count as old", async () => {
  const cache = createCache({ sourceMs: 60 });
  let fail = false;
  const look = async () => { const c = cache.keep("me:a:", 1, async () => { if (fail) throw gone(); return "kept"; }); await c.job; return [c.value, c.stale, !!c.error]; };
  await look(); fail = true; await wait(5);
  assert.deepEqual(await look(), ["kept", false, false]);
});
