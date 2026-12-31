import { test } from "node:test";
import assert from "node:assert/strict";

// Refresh after the server was updated (src/core/stale.js), with a browser's parts made up: the page is loaded again only
// once the new build's service worker is in charge, or it would come from the old one's copy.
const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
const did = [];
def("addEventListener", () => {});
def("location", { reload: () => did.push("reload") });
let reg;
def("navigator", { serviceWorker: { getRegistration: async () => reg } });
const { reloadNew } = await import("../src/core/stale.js");
const worker = (state) => Object.assign(new EventTarget(), { state, become(s) { this.state = s; this.dispatchEvent(new Event("statechange")); } });
const turn = () => new Promise((r) => setImmediate(r));

test("the page waits for the new build's worker, then loads again, once", async () => {
  did.length = 0;
  const w = worker("installing");
  reg = { update: async () => { did.push("asked"); reg.installing = w; } };
  const done = reloadNew(2000);
  await turn();
  w.become("installed"); await turn();
  assert.deepEqual(did, ["asked"]);
  w.become("activated"); await done;
  assert.deepEqual(did, ["asked", "reload"]);
});

test("nothing newer, no worker, a failed download or one that never ends: it loads again all the same", async () => {
  const gone = worker("installing");
  for (const r of [{ update: async () => {} }, undefined, { update: async () => { throw new Error("no network"); } }, { update: async () => { reg.installing = gone; gone.state = "redundant"; } },
    { update: async () => { reg.installing = worker("installing"); } }]) {
    did.length = 0; reg = r;
    await reloadNew(20);
    assert.deepEqual(did, ["reload"]);
  }
});
