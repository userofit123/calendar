import { onUnmounted, ref, watch } from "vue";

// Where a popup stands that opens at something on the page (its anchor): the form fields' (fields/FieldPop.vue), the
// date picker's, Quick settings', a Priore task's choices. Under the anchor, or over it where it doesn't fit and there
// is more room above; 8px inside the screen; and no taller than the room it has (--fp-room, base.css: .pop-fit), so on a
// low window it scrolls inside. On a phone that room ends at the bar under the app, or the on-screen keyboard.
// It stays on its anchor: the anchor can move with nothing to tell (the page scrolls, the window or keyboard changes,
// something above it loads and pushes it down), so its place is checked every frame while it is open and redone when
// the anchor or the screen has moved.
// pop: the popup's element (a ref; it is placed whenever there is one). of(): { anchor, width: at least this wide,
// exact: just that wide, side: what it lines up with, the anchor's "start" (its end when that runs off the screen, as
// the browser's menus do), "center" or "end"; key: what else places it again when it changes, as choices read late }. Gives back whether it stands over its anchor (a ref).
export function usePlace(pop, of) {
  const up = ref(false);
  let frame = 0, was = "";
  function place() {
    const { anchor, width = 0, exact, side = "start" } = of(), a = anchor?.getBoundingClientRect(), el = pop.value;
    if (!a || !el) return;
    const seen = visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight;
    const floor = Math.min(seen, document.querySelector(".m-nav")?.getBoundingClientRect().top ?? seen);
    const below = floor - a.bottom - 14, above = a.top - 14;
    const kept = el.scrollTop; // without the room limit for a moment it may not scroll: where its list was is put back after
    // its natural height (without the room limit of the last placing) decides above or under
    el.style.removeProperty("--fp-room");
    el.style[exact ? "width" : "minWidth"] = Math.min(exact ? width : Math.max(width, a.width), innerWidth - 16) + "px";
    up.value = el.offsetHeight > below && above > below;
    // (right to left: the same, mirrored)
    const W = el.offsetWidth, rtl = getComputedStyle(anchor).direction === "rtl";
    const start = rtl ? a.right - W : a.left, end = rtl ? a.left : a.right - W, fits = (x) => x >= 8 && x + W <= innerWidth - 8;
    const at = side === "center" ? a.left + a.width / 2 - W / 2 : side === "end" ? end : fits(start) || !fits(end) ? start : end;
    const x = Math.max(8, Math.min(at, innerWidth - W - 8));
    el.style.setProperty("--fp-ox", a.left + a.width / 2 - x + "px"); // it grows out of its anchor (emil-design-eng: origin-aware)
    Object.assign(el.style, { left: x + "px",
      top: up.value ? "" : a.bottom + 6 + "px", bottom: up.value ? innerHeight - a.top + 6 + "px" : "" });
    el.style.setProperty("--fp-room", (up.value ? above : below) + "px");
    el.scrollTop = kept;
  }
  // where the anchor and the screen were when it was last placed; any change places it again
  function follow() {
    const a = of().anchor?.getBoundingClientRect(), v = visualViewport;
    const now = a ? [a.left, a.top, a.width, a.height, innerWidth, innerHeight, v?.offsetTop, v?.height, of().key].join() : "";
    if (now !== was) { was = now; place(); }
    frame = requestAnimationFrame(follow);
  }
  const stop = () => { cancelAnimationFrame(frame); was = ""; };
  // (sync: placed as soon as it is there, before anything in it takes the focus)
  watch(pop, (el) => { stop(); if (el) follow(); }, { flush: "sync" });
  onUnmounted(stop);
  return up;
}
