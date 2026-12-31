import { test } from "node:test";
import assert from "node:assert/strict";
import { kept, keptJson, keep } from "../src/lib/storage.js";

test("what this device keeps: read back, taken away when empty, and never in the way when storage is refused", (t) => {
  t.after(() => delete globalThis.localStorage);
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  assert.deepEqual([kept("a"), kept("a", "auto"), keptJson("a"), keptJson("a", [])], ["", "auto", null, []]);
  keep("a", "on"); keep("b", '{"x":1}'); keep("c", "{half");
  assert.deepEqual([kept("a", "auto"), keptJson("b"), keptJson("c", {})], ["on", { x: 1 }, {}]);
  keep("a", ""); keep("b", null);
  assert.deepEqual([...store.keys()], ["c"]);
  const no = () => { throw new Error("refused"); };
  globalThis.localStorage = { getItem: no, setItem: no, removeItem: no };
  keep("a", "on"); keep("a", null);
  assert.deepEqual([kept("a", "auto"), keptJson("a", {})], ["auto", {}]);
});
