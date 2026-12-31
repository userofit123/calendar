// Dragging in the week and the day: where an event, or a Priore task, is let go.
import test from "node:test";
import assert from "node:assert/strict";
import "vue"; // (before the stand-ins below: it looks at the page as it loads)

const DAY = 86400_000;
const el = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { remove() {}, add() {}, contains: () => true, toggle() {} }, setPointerCapture() {}, setAttribute() {}, removeAttribute() {},
  remove() {}, cloneNode: el, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 20 }) });
const heard = {};
globalThis.addEventListener = (t, f) => (heard[t] ??= new Set()).add(f);
globalThis.removeEventListener = (t, f) => heard[t]?.delete(f);
globalThis.window = globalThis;
const realTimeout = globalThis.setTimeout;
globalThis.setInterval = globalThis.setTimeout = () => 0; // (the clock runs for as long as the page is open: here that is never done)
globalThis.document = { querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, head: { appendChild() {}, append() {} }, body: { appendChild() {} }, documentElement: el() };
globalThis.getComputedStyle = () => ({});
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} }); // reduced motion: no glide to wait for
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { useDayDrag } = await import("../src/lib/dayDrag.js");
globalThis.setTimeout = realTimeout;
const warn = console.warn; console.warn = () => {}; // (outside a component: Vue warns, nothing else)

// a page: x picks the day (100 px each), y under 100 is the all-day row, below it the hours (1 px a minute)
function page() {
  const got = [];
  const d = useDayDrag({ can: () => true, dayAt: (x) => Math.floor(x / 100) * DAY, timeAt: (x, y) => (y < 100 ? null : y - 100),
    drop: (ev, days) => got.push(["drop", ev.id, days]), place: (ev, day, minute) => got.push(["place", ev.id, day / DAY, minute]), slotAt: () => null });
  return { d, got };
}
const at = (x, y, pointerType = "mouse") => ({ clientX: x, clientY: y, pointerId: 1, button: 0, pointerType, currentTarget: el() });
const settle = () => new Promise((r) => setTimeout(r, 250));

test("a task let go over the hours is planned there, on the day under the pointer", () => {
  const { d, got } = page();
  d.down({ id: "t" }, 0, at(10, 10)); d.move(at(20, 300)); d.move(at(220, 700)); d.up();
  assert.deepEqual(got, [["place", "t", 2, 600]]);
  assert.equal(d.drag.value, null);
});

test("a finger that holds still first plans it too", async () => {
  const { d, got } = page();
  d.down({ id: "t" }, 0, at(10, 10, "touch"));
  await new Promise((r) => setTimeout(r, 500));
  d.move(at(120, 640, "touch")); d.up();
  assert.deepEqual(got, [["place", "t", 1, 540]]);
});

test("let go in the all-day row it moves to that day; where it was, or with Escape, nothing happens", async () => {
  const a = page();
  a.d.down({ id: "t" }, 0, at(10, 10)); a.d.move(at(320, 20)); a.d.up(); await settle();
  assert.deepEqual(a.got, [["drop", "t", 3]]);
  const b = page();
  b.d.down({ id: "t" }, 0, at(10, 10)); b.d.move(at(30, 20)); b.d.up(); await settle();
  b.d.down({ id: "t" }, 0, at(10, 10)); b.d.move(at(20, 500));
  heard.keydown.forEach((f) => f({ key: "Escape", stopPropagation() {} })); await settle();
  assert.deepEqual(b.got, []);
  console.warn = warn;
});

test("other days shown while it is held: it is let go of, nothing moves, and the release opens nothing", async () => {
  const { d, got } = page();
  d.down({ id: "t" }, 0, at(10, 10)); d.move(at(220, 20)); d.letGo();
  assert.deepEqual([d.drag.value, d.quiet()], [null, true]);
  d.move(at(320, 20)); d.up(); await settle();
  // a finger still waiting for its hold picks nothing up
  d.down({ id: "t" }, 0, at(10, 10, "touch")); d.letGo(); await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual([d.drag.value, got], [null, []]);
});
