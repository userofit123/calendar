// A bottom sheet that follows the finger down and closes when let go far or fast enough (else it springs back).
// el(): the sheet. close(): what closing does. handle: a selector; when given, only a drag that starts inside it moves
// the sheet (for a sheet whose own content scrolls elsewhere). Without it, a drag anywhere moves the sheet while its
// content is scrolled to the top. Typing fields never start a drag.
import { motionMs, EASE } from "../core/motion.js";

export function useSheetSwipe(el, close, { handle } = {}) {
  let start = null;
  const reset = (s) => { s.style.transition = ""; s.style.transform = ""; };
  function onStart(e) {
    const s = el();
    start = null;
    if (!s || e.touches.length !== 1) return;
    const t = e.target;
    if (t.closest?.("input, textarea, select, [contenteditable=true]")) return;
    if (handle ? !t.closest?.(handle) : s.scrollTop > 0) return;
    start = { y: e.touches[0].clientY, x: e.touches[0].clientX, at: performance.now(), dy: 0, on: false };
  }
  function onMove(e) {
    const s = el();
    if (!start || !s) return;
    const dy = e.touches[0].clientY - start.y, dx = e.touches[0].clientX - start.x;
    if (!start.on) {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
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
      if (!ms) { reset(s); close(); return; }
      s.style.transition = `transform ${ms}ms ${EASE.drawer}`;
      s.style.transform = "translateY(100%)";
      setTimeout(() => { close(); requestAnimationFrame(() => reset(s)); }, ms);
    } else {
      s.style.transition = ms ? `transform ${ms}ms ${EASE.drawer}` : "";
      s.style.transform = "";
      setTimeout(() => { s.style.transition = ""; }, ms);
    }
  }
  return { onStart, onMove, onEnd };
}
