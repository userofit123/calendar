// A bottom sheet that follows the finger down and closes when let go far or fast enough (else it springs back).
// el(): the sheet. close(): what closing does. A drag down starts anywhere on the sheet while the part under the
// finger that scrolls (the sheet itself, or a list inside it) is at its top; a drag that starts inside `handle` (a
// selector, the grab bar or title) moves the sheet whatever the scroll. Typing fields never start a drag.
// handOff: the sheet leaves inside a <Transition>: closing doesn't wait for its own slide, it calls close() at once and
// the Transition takes the element away when the slide ends (so the view behind can move at the same time).
// follow(dy, how): something else moves with the finger instead of the sheet (the sheet isn't moved): called with
// how "move" on every step, then "back" (let go: back to where it was) or "close" (just before close() is called), with
// the finger's speed when let go (px per ms, over its last moves). A follow that returns false on "close" finishes the
// closing itself, carrying on from where the finger left it (close() isn't called then).
import { motionMs, EASE } from "../core/motion.js";

// the nearest element from t up to the sheet s that scrolls up and down (a sideways track doesn't count)
export function scrollerIn(t, s) {
  for (let n = t; n; n = n.parentElement) {
    if (n.nodeType === 1 && n.scrollHeight > n.clientHeight + 1) {
      const oy = getComputedStyle(n).overflowY;
      if (oy === "auto" || oy === "scroll") return n;
    }
    if (n === s) break;
  }
  return null;
}

// every part from t up to the sheet s that scrolls up and down is at its top (a part of a pixel counts as the top:
// phones stop scrolls at fractions), so a pull down there can only mean the sheet (a list at its top inside a sheet
// scrolled down still scrolls the sheet back first)
export function atTop(t, s) {
  for (let n = scrollerIn(t, s); n; n = n === s ? null : scrollerIn(n.parentElement, s)) if (n.scrollTop > 1) return false;
  return true;
}

export function useSheetSwipe(el, close, { handle, handOff = false, follow } = {}) {
  let start = null;
  const reset = (s) => { s.style.transition = ""; s.style.transform = ""; };
  function onStart(e) {
    const s = el();
    start = null;
    if (!s || e.touches.length !== 1) return;
    const t = e.target;
    if (t.closest?.("input, textarea, select, [contenteditable=true], [contenteditable='']")) return;
    const onHandle = handle && t.closest?.(handle);
    if (!onHandle && !atTop(t, s)) return;
    start = { y: e.touches[0].clientY, x: e.touches[0].clientX, at: performance.now(), dy: 0, on: false };
  }
  function onMove(e) {
    const s = el();
    if (!start || !s) return;
    const dy = e.touches[0].clientY - start.y, dx = e.touches[0].clientX - start.x;
    if (!start.on) {
      // the first few pixels down are kept from the page too: once the browser starts a scroll (here only a pull at
      // the top, which goes nowhere), it no longer lets the sheet take the drag
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) { if (dy > 0 && dy >= Math.abs(dx) && e.cancelable) e.preventDefault(); return; }
      if (dy <= 0 || Math.abs(dx) > dy) { start = null; return; } // up or sideways: a scroll or another gesture
      start.on = true;
      // (counted from here: a phone sends no moves at all for the first few pixels, then one far along, and the sheet
      // jumped there at once, R: it snapped. From here it follows the finger evenly, the finger a little ahead.)
      start.base = dy > 12 ? dy - 6 : 0;
      if (!follow) s.style.transition = "none";
    }
    // the finger's speed over its last moves (for a let-go that carries on at that speed)
    // (ny: where the sheet is, counted from where it started following; the finger's own way, raw, decides the let-go)
    const now = performance.now(), ny = Math.max(0, dy - (start.base ?? 0));
    start.raw = Math.max(0, dy);
    if (start.last && now > start.last.t) start.v = 0.6 * ((ny - start.last.y) / (now - start.last.t)) + 0.4 * (start.v ?? 0);
    start.last = { t: now, y: ny };
    start.dy = ny;
    if (follow) follow(start.dy, "move");
    else s.style.transform = `translateY(${start.dy}px)`;
    if (e.cancelable) e.preventDefault();
  }
  function onEnd() {
    const s = el(), g = start;
    start = null;
    if (!s || !g?.on) return;
    const way = g.raw ?? g.dy, fast = way / Math.max(1, performance.now() - g.at) > 0.6;
    const ms = motionMs(220);
    if (way > Math.min(120, s.offsetHeight / 3) || (fast && way > 30)) {
      if (follow) { if (follow(g.dy, "close", Math.max(0, g.v ?? 0)) !== false) close(); return; }
      if (!ms) { if (!handOff) reset(s); close(); return; }
      s.style.transition = `transform ${ms}ms ${EASE.drawer}, opacity ${ms}ms ease`;
      s.style.transform = "translateY(100%)";
      // its height held, so it keeps its size if the Transition takes it out of the flow as it leaves
      if (handOff) { s.style.height = s.offsetHeight + "px"; s.style.opacity = "0"; close(); return; }
      setTimeout(() => { close(); requestAnimationFrame(() => reset(s)); }, ms);
    } else if (follow) follow(g.dy, "back");
    else {
      s.style.transition = ms ? `transform ${ms}ms ${EASE.drawer}` : "";
      s.style.transform = "";
      setTimeout(() => { s.style.transition = ""; }, ms);
    }
  }
  return { onStart, onMove, onEnd };
}
