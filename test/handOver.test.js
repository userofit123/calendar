// An update lets the new version in (desktop/hand-over.js): the one-copy lock is let go only when the app's own server is
// gone, and after a failed install the server starts again only in the copy that has the lock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const handOver = createRequire(import.meta.url)("../desktop/hand-over.js");

async function run({ fails = false, lockBack = true } = {}) {
  const did = [];
  const r = await handOver({
    app: { releaseSingleInstanceLock: () => did.push("lock let go"), requestSingleInstanceLock: () => { did.push("lock asked"); return lockBack; } },
    local: { stop: async () => { did.push("stopping"); await new Promise((ok) => setTimeout(ok, 30)); did.push("server gone"); }, start: () => did.push("server started") },
    install: () => { did.push("install"); if (fails) throw new Error("no installer"); },
  });
  return { r, did };
}
const BEFORE = ["stopping", "server gone", "lock let go", "install"];

test("the lock is held until the server is gone", async () => {
  assert.deepEqual(await run(), { r: { ok: true }, did: BEFORE });
});
test("the install fails: the lock is taken back, then the server starts again", async () => {
  const { r, did } = await run({ fails: true });
  assert.deepEqual([r.ok, r.taken, r.error.message], [false, false, "no installer"]);
  assert.deepEqual(did, [...BEFORE, "lock asked", "server started"]);
});
test("the install fails and another copy was opened meanwhile: no second server", async () => {
  const { r, did } = await run({ fails: true, lockBack: false });
  assert.equal(r.taken, true);
  assert.deepEqual(did, [...BEFORE, "lock asked"]);
});
