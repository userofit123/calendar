// A bottom sheet that follows the finger down and closes when let go far or fast enough (else it springs back).
// el(): the sheet. close(): what closing does. A drag down starts anywhere on the sheet while the part under the
// finger that scrolls (the sheet itself, or a list inside it) is at its top; a drag that starts inside `handle` (a
// selector, the grab bar or title) moves the sheet whatever the scroll. Typing fields never start a drag.
// handOff: the sheet leaves inside a <Transition>: closing doesn't wait for its own slide, it calls close() at once and
// the Transition takes the element away when the slide ends (so the view behind can move at the same time).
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

export function useSheetSwipe(el, close, { handle, handOff = false } = {}) {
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
      s.style.transition = "none";
    }
    start.dy = Math.max(0, dy);
    s.style.transform = `translateY(${start.dy}px)`;
    if (e.cancelable) e.preventDefault();
  }
  function onEnd() {
    const s = el(), g = start;
    start = null;
    if (!s || !g?.on) return;
    const fast = g.dy / Math.max(1, performance.now() - g.at) > 0.6;
    const ms = motionMs(220);
    if (g.dy > Math.min(120, s.offsetHeight / 3) || (fast && g.dy > 30)) {
      if (!ms) { if (!handOff) reset(s); close(); return; }
      s.style.transition = `transform ${ms}ms ${EASE.drawer}, opacity ${ms}ms ease`;
      s.style.transform = "translateY(100%)";
      // its height held, so it keeps its size if the Transition takes it out of the flow as it leaves
      if (handOff) { s.style.height = s.offsetHeight + "px"; s.style.opacity = "0"; close(); return; }
      setTimeout(() => { close(); requestAnimationFrame(() => reset(s)); }, ms);
    } else {
      s.style.transition = ms ? `transform ${ms}ms ${EASE.drawer}` : "";
      s.style.transform = "";
      setTimeout(() => { s.style.transition = ""; }, ms);
    }
  }
  return { onStart, onMove, onEnd };
}
