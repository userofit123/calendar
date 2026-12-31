// A finger's drag: the finger holds still a moment (450 ms) on the thing, and only then picks it up; a finger that
// moves before that scrolls the page as always. Once picked up (a short buzz where the phone can), the page stops
// scrolling under the finger and the long press's own menu doesn't open, until the finger lets go.
// start({ clientX, clientY }): it's picked up, where the finger is.
const HOLD = 450, SLOP = 10;
export function touchHold(e, start) {
  const id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
  let at = { clientX: x0, clientY: y0 }, live = false;
  const timer = setTimeout(() => { live = true; navigator.vibrate?.(12); start(at); }, HOLD);
  const block = (ev) => { if (live && ev.cancelable) ev.preventDefault(); };
  const menu = (ev) => { if (live || Math.hypot(at.clientX - x0, at.clientY - y0) <= SLOP) ev.preventDefault(); };
  const moved = (ev) => {
    if (ev.pointerId !== id) return;
    at = { clientX: ev.clientX, clientY: ev.clientY };
    if (!live && Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP) stop();
  };
  const ended = (ev) => { if (ev.pointerId === id) setTimeout(stop); };
  function stop() {
    clearTimeout(timer);
    removeEventListener("pointermove", moved, true);
    removeEventListener("pointerup", ended, true);
    removeEventListener("pointercancel", ended, true);
    removeEventListener("touchmove", block, true);
    removeEventListener("contextmenu", menu, true);
  }
  addEventListener("pointermove", moved, true);
  addEventListener("pointerup", ended, true);
  addEventListener("pointercancel", ended, true);
  addEventListener("touchmove", block, { capture: true, passive: false });
  addEventListener("contextmenu", menu, true);
}
// fn once the button (or finger) held down now is let go: a drag ended with Escape stays quiet until then, however long
// it is held, so letting go doesn't count as a press.
export function onRelease(fn) {
  const end = () => { removeEventListener("pointerup", end, true); removeEventListener("pointercancel", end, true); fn(); };
  addEventListener("pointerup", end, true);
  addEventListener("pointercancel", end, true);
}
// While something is dragged: the page says so (no hover marks, no text being selected, the grabbing hand).
export function dragging(on) { document.documentElement.classList.toggle("cal-dragging", on); }
export const holding = () => document.documentElement.classList.contains("cal-dragging"); // (a finger with an event isn't swiping, not pulling)
