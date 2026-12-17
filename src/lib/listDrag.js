import { nextTick, onBeforeUnmount, ref } from "vue";
import { motionMs, EASE } from "../core/motion.js";

// Dragging a row of a list into another place, lifted off the page: a copy of the row comes up off the
// page (tilted, a deep shadow, a solid fill) and follows the pointer; the row leaves its place and a dashed slot opens
// where it would go. Letting go, the copy glides into the slot and the list takes the new order; Esc puts it back.
// Mouse and pen only (a finger scrolls). rows(): the list's row elements in order (each with data-id);
// drop(id, index): the row with that id goes to index (counted among the other rows).
export function useListDrag({ rows, drop }) {
  const drag = ref(null); // { id, index } while dragging
  let start = null, ghost = null, gliding = null, mids = [], quietUntil = 0;

  function down(id, e) {
    if (e.button !== 0 || e.pointerType === "touch" || gliding) return;
    start = { id, x: e.clientX, y: e.clientY, el: e.currentTarget };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }
  function lift(s, e) {
    const r = s.el.getBoundingClientRect();
    s.ox = e.clientX - r.left; s.oy = e.clientY - r.top; s.h = r.height;
    s.home = rows().findIndex((el) => el.dataset.id === s.id); // its own place, to go back to
    // where the other rows are, measured once (their middles decide the slot)
    mids = rows().filter((el) => el.dataset.id !== s.id).map((el) => { const q = el.getBoundingClientRect(); return q.top + q.height / 2; });
    const el = s.el.cloneNode(true);
    el.setAttribute("aria-hidden", "true");
    el.inert = true;
    Object.assign(el.style, { position: "fixed", zIndex: "4700", pointerEvents: "none", margin: "0", boxSizing: "border-box", cursor: "grabbing",
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, rotate: "-2deg",
      background: "var(--bg)", borderRadius: "8px", boxShadow: "0 16px 48px rgb(0 0 0 / .45)" });
    document.body.appendChild(el);
    ghost = el;
    window.addEventListener("keydown", esc, true);
  }
  function move(e) {
    const s = start;
    if (!s) return;
    if (!drag.value) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return;
      lift(s, e);
    }
    e.preventDefault();
    ghost.style.left = `${e.clientX - s.ox}px`;
    ghost.style.top = `${e.clientY - s.oy}px`;
    // measured against where the rows were before the slot opened: the slot's own height is taken into account
    const y = e.clientY;
    drag.value = { id: s.id, index: mids.filter((m) => m < y).length };
  }
  const esc = (e) => { if (e.key === "Escape" && drag.value) { e.stopPropagation(); land(false); } };
  async function land(ok) {
    const s = start, el = ghost;
    off();
    if (!drag.value || !el) { reset(); return; }
    if (!ok) { drag.value = { ...drag.value, index: s.home }; await nextTick(); } // the slot goes back first
    const x = drag.value;
    start = null;
    quietUntil = Date.now() + 400; // the click that ends a drag doesn't toggle the row
    const slot = document.querySelector("[data-list-slot]")?.getBoundingClientRect();
    const ms = slot ? motionMs(180) : 0;
    const done = () => { gliding = null; reset(); if (ok) drop(x.id, x.index); };
    if (!ms) { done(); return; }
    el.style.transition = `left ${ms}ms ${EASE.out}, top ${ms}ms ${EASE.out}, rotate ${ms}ms ${EASE.out}, box-shadow ${ms}ms ${EASE.out}`;
    Object.assign(el.style, { left: `${slot.left}px`, top: `${slot.top}px`, rotate: "0deg", boxShadow: "none" });
    gliding = setTimeout(done, ms);
  }
  const cancel = () => land(false);
  const up = () => land(true);
  function off() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", esc, true);
  }
  function reset() { ghost?.remove(); ghost = null; drag.value = null; start = null; off(); }
  onBeforeUnmount(() => { clearTimeout(gliding); gliding = null; reset(); });
  return { drag, down, quiet: () => Date.now() < quietUntil };
}
