// A sheet dragged down closes; it starts only where the part under the finger is scrolled to its top.
import test from "node:test";
import assert from "node:assert/strict";

// a small stand-in for the browser: no motion (so a close happens at once), no timers left running
const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
const { setInterval: realInterval, setTimeout: realTimeout } = globalThis;
globalThis.setInterval = globalThis.setTimeout = () => 0;
globalThis.performance ??= { now: () => Date.now() };
// anything else the theme touches as it starts (the page, its root's style) quietly takes it
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : nothing), apply: () => nothing, set: () => true });
globalThis.document = nothing; globalThis.window = nothing;
const { theme } = await import("../src/core/theme.js");
const { useSheetSwipe, scrollerIn, atTop } = await import("../src/lib/sheetSwipe.js");
globalThis.setInterval = realInterval; globalThis.setTimeout = realTimeout;
theme.motion = "off";

const styles = new Map();
globalThis.getComputedStyle = (n) => ({ overflowY: styles.get(n) ?? "visible" });
function node(parent, { scrollH = 100, clientH = 100, top = 0, overflow, cls = "" } = {}) {
  const n = { nodeType: 1, parentElement: parent, scrollHeight: scrollH, clientHeight: clientH, scrollTop: top, offsetHeight: clientH, style: {}, cls,
    closest(sel) { for (let x = this; x; x = x.parentElement) if (sel.split(",").some((s) => s.trim() === "." + x.cls)) return x; return null; } };
  if (overflow) styles.set(n, overflow);
  return n;
}
const touch = (target, y, x = 0) => ({ target, touches: [{ clientY: y, clientX: x }], cancelable: true, prevented: false, preventDefault() { this.prevented = true; } });
function drag(sw, target, dy) {
  sw.onStart(touch(target, 0));
  const first = touch(target, 3), last = touch(target, dy);
  sw.onMove(first); sw.onMove(touch(target, dy / 2)); sw.onMove(last);
  sw.onEnd();
  return first.prevented;
}

test("the scroller under the finger is the nearest one that scrolls up and down", () => {
  const sheet = node(null, { overflow: "auto", scrollH: 900, clientH: 400 });
  const tabs = node(sheet, { overflow: "auto" }); // a sideways track: no height to scroll
  const btn = node(tabs);
  assert.equal(scrollerIn(btn, sheet), sheet);
  const list = node(sheet, { overflow: "auto", scrollH: 600, clientH: 200 });
  assert.equal(scrollerIn(node(list), sheet), list);
});

test("a pull counts as the sheet's only when every scroller up to the sheet is at its top (M-21)", () => {
  const sheet = node(null, { overflow: "auto", scrollH: 900, clientH: 400, top: 120 });
  const notes = node(sheet, { overflow: "auto", scrollH: 600, clientH: 200 });
  const line = node(notes);
  assert.equal(atTop(line, sheet), false); // notes at top, sheet scrolled down: scroll the sheet back first
  sheet.scrollTop = 0;
  assert.equal(atTop(line, sheet), true);
  notes.scrollTop = 30;
  assert.equal(atTop(line, sheet), false);
});

test("a drag down closes the sheet when what is under the finger is at its top, and not when it is scrolled", () => {
  const sheet = node(null, { clientH: 500 });
  const body = node(sheet, { overflow: "auto", scrollH: 900, clientH: 400, cls: "body" });
  const row = node(body);
  let closed = 0;
  const sw = useSheetSwipe(() => sheet, () => closed++, { handle: ".head" });
  assert.equal(drag(sw, row, 200), true, "the first pixels down are kept from the page's own scroll");
  assert.equal(closed, 1);
  body.scrollTop = 120;
  drag(sw, row, 200);
  assert.equal(closed, 1, "scrolled down: the drag is the list's scroll");
  body.scrollTop = 0.4; // a scroll that stopped at a part of a pixel is at the top
  drag(sw, row, 200);
  assert.equal(closed, 2);
  body.scrollTop = 300;
  const head = node(sheet, { cls: "head" });
  drag(sw, head, 200);
  assert.equal(closed, 3, "the title bar drags the sheet whatever the scroll");
});

test("a short drag springs back, and typing fields never start one", () => {
  const sheet = node(null, { clientH: 500 });
  const field = node(sheet, { cls: "input" });
  field.closest = (sel) => (sel.includes("input") ? field : null);
  let closed = 0;
  const sw = useSheetSwipe(() => sheet, () => closed++);
  drag(sw, node(sheet), 20);
  assert.equal(closed, 0);
  drag(sw, field, 300);
  assert.equal(closed, 0);
});

test("with follow, the finger moves something else and the sheet stays put", () => {
  const sheet = node(null, { clientH: 500 });
  const seen = [];
  let closed = 0;
  const sw = useSheetSwipe(() => sheet, () => closed++, { handOff: true, follow: (dy, how) => seen.push([how, dy]) });
  drag(sw, node(sheet), 20); // short, and not past the fast-flick floor
  assert.deepEqual(seen.at(-1), ["back", 20]);
  assert.ok(seen.some(([h, d]) => h === "move" && d === 10));
  assert.equal(sheet.style.transform, undefined, "the sheet itself isn't moved");
  assert.equal(closed, 0);
  seen.length = 0;
  drag(sw, node(sheet), 200);
  // (its first move far along: followed from there, 6px in, so the last move is 106 on; the let-go goes by the 200)
  assert.deepEqual(seen.at(-1), ["close", 106]);
  assert.equal(closed, 1);
});

test("a first move far along (a phone sends none for the first few pixels) is counted from, not jumped to", () => {
  const sheet = node(null, { clientH: 500 });
  const seen = [];
  const sw = useSheetSwipe(() => sheet, () => {}, { handOff: true, follow: (dy, how) => seen.push([how, dy]) });
  const t = node(sheet), at = (y) => ({ touches: [{ clientX: 0, clientY: y }], target: t, cancelable: true, preventDefault() {} });
  sw.onStart(at(100)); sw.onMove(at(116)); sw.onMove(at(118)); sw.onMove(at(120));
  assert.deepEqual(seen.filter(([h]) => h === "move").map(([, d]) => d), [6, 8, 10]);
});
