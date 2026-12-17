// Back like an app: what is open closes first, then Back goes through the places you were on; Escape only closes.
import test from "node:test";
import assert from "node:assert/strict";
import { ref, nextTick } from "vue";

// A small stand-in for the browser's history and events.
const listeners = {};
globalThis.addEventListener = (t, f) => (listeners[t] ??= []).push(f);
const fire = (t, e = {}) => (listeners[t] ?? []).forEach((f) => f(e));
const entries = [{ state: null }];
let at = 0;
globalThis.history = {
  get state() { return entries[at].state; },
  pushState(state) { entries.splice(at + 1); entries.push({ state }); at++; },
  back() { if (at > 0) { at--; setTimeout(() => fire("popstate"), 0); } },
};
const settle = () => new Promise((r) => setTimeout(r, 5)).then(nextTick);
const pressBack = async () => { history.back(); await settle(); };
const quiet = console.warn; console.warn = () => {}; // useBack outside a component: Vue warns, nothing else
const { useBack, useBackTrail } = await import("../src/core/back.js");

test("Back closes the open event first, then steps back through the views and days", async () => {
  const view = ref("month|1");
  useBackTrail(() => view.value, () => view.value, (v) => (view.value = v), { low: true });
  view.value = "month|2"; await settle();
  view.value = "week|2"; await settle();
  const open = ref(true);
  useBack(() => open.value, () => (open.value = false));
  await settle();
  view.value = "day|3"; await settle(); // a change while the event stays open
  await pressBack();
  assert.equal(open.value, false, "the event closes first");
  assert.equal(view.value, "day|3");
  await pressBack(); assert.equal(view.value, "week|2");
  await pressBack(); assert.equal(view.value, "month|2");
  await pressBack(); assert.equal(view.value, "month|1");
  await pressBack(); assert.equal(view.value, "month|1", "nothing left: Back leaves the page, the view stays");
});

test("Escape closes what is open but never goes to another view", async () => {
  const view = ref("a");
  useBackTrail(() => view.value, () => view.value, (v) => (view.value = v), { low: true });
  view.value = "b"; await settle();
  const open = ref(true);
  useBack(() => open.value, () => (open.value = false));
  await settle();
  fire("keydown", { key: "Escape", preventDefault() {} });
  assert.equal(open.value, false);
  fire("keydown", { key: "Escape", preventDefault() {} });
  await settle();
  assert.equal(view.value, "b");
  console.warn = quiet;
});
