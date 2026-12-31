import { onBeforeUnmount, ref } from "vue";
import { motionMs, EASE } from "../core/motion.js";
import { touchHold, dragging, onRelease } from "./touchHold.js";

// Dragging an event to another day (the month, the week's all-day row), lifted off the page: a copy of
// it comes up off the page (tilted, with a deep shadow, on a solid fill) and follows the pointer; the event stays faint
// where it was, and the day it would land on shows the dashed drop slot. Letting go, the copy glides into that slot and
// the event moves there; Esc, or letting go where it was, glides it back. A finger holds it still a moment first
// (lib/touchHold.js): until then it scrolls the page as always.
// can(ev): may it move; dayAt(x, y): the day under the pointer, or null; drop(ev, days);
// slotAt(day): where on screen the event lands on that day ({ left, top }), for the glide.
// Planning (the day planner): timeAt(x, y, ev): the minute of the day under the pointer when it can be planned there
// (a Priore task over the hours), else null; place(ev, day, minute): letting go there.
export function useDayDrag({ can, dayAt, drop, slotAt, timeAt, place }) {
  const drag = ref(null); // { ev, from, to } while dragging
  let start = null, ghost = null, gliding = null, finish = null, turn = 0, quietUntil = 0;
  const esc = (e) => { if (e.key === "Escape" && drag.value) { e.stopPropagation(); land(false); quietUntil = Infinity; onRelease(() => (quietUntil = Date.now() + 400)); } };

  // el: the event's own element, when the press came to something around it (a phone's month day)
  function down(ev, day, e, el = e.currentTarget) {
    if (e.button !== 0 || gliding || !can(ev)) return;
    const s = { ev, day, x: e.clientX, y: e.clientY, el, id: e.pointerId };
    if (e.pointerType !== "touch") { start = s; try { s.el.setPointerCapture(s.id); } catch {} return; } // (its moves come here even off it)
    // a finger: only once it has held still (else the page scrolls as usual)
    const mine = turn;
    touchHold(e, (at) => { if (mine !== turn) return; start = s; lift(s, at); follow(at); });
  }
  function lift(s, e) {
    const r = s.el.getBoundingClientRect(), cs = getComputedStyle(s.el);
    s.ox = e.clientX - r.left; s.oy = e.clientY - r.top; s.rect = r;
    const el = s.el.cloneNode(true);
    el.removeAttribute("id");
    el.setAttribute("aria-hidden", "true");
    el.inert = true;
    el.classList.remove("lifted", "cont", "goes");
    el.classList.add("day-ghost");
    // its own look, measured (the copy sits outside the calendar, where the calendar's rules don't reach it)
    for (const k of ["display", "alignItems", "gap", "fontSize", "fontWeight", "color"]) el.style[k] = cs[k];
    el.style.padding = "0 8px"; // a thin bar (a narrow month) lifts as a readable chip
    // placed here, not by the stylesheet: an event's own rule (all: unset) would put it back in the page's flow
    const task = el.classList.contains("task");
    Object.assign(el.style, { position: "fixed", zIndex: "4700", pointerEvents: "none", margin: "0", boxSizing: "border-box", cursor: "grabbing",
      borderRadius: "6px", rotate: "-2deg", background: "color-mix(in srgb, var(--c) 28%, var(--bg))",
      boxShadow: `${task ? "" : "inset 3px 0 0 var(--c), "}0 16px 48px rgb(0 0 0 / .45)`, left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${Math.max(r.height, 22)}px` });
    document.body.appendChild(el);
    ghost = el;
    dragging(true);
    try { s.el.setPointerCapture(s.id); } catch {}
    window.addEventListener("keydown", esc, true);
  }
  function move(e) {
    const s = start;
    if (!s) return;
    if (!drag.value) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 5) return;
      lift(s, e);
    }
    follow(e);
  }
  function follow(e) {
    const s = start;
    if (!s || !ghost) return;
    ghost.style.left = `${e.clientX - s.ox}px`;
    ghost.style.top = `${e.clientY - s.oy}px`;
    drag.value = { ev: s.ev, from: s.day, to: dayAt(e.clientX, e.clientY) ?? drag.value?.to ?? s.day, at: timeAt?.(e.clientX, e.clientY, s.ev) ?? null };
  }
  // The copy glides to where it lands (or back), then the move is made and the event shows there.
  function land(ok) {
    if (gliding) return; // (Escape has let it go already: it is on its way back, and the release isn't a drop)
    const x = drag.value, s = start, el = ghost;
    window.removeEventListener("keydown", esc, true);
    start = null;
    if (!x || !el) { reset(); return; }
    quietUntil = Date.now() + 400; // the click that ends a drag doesn't open the event
    if (ok && x.at != null && place) { reset(); place(x.ev, x.to, x.at); return; }
    const days = ok ? Math.round((x.to - x.from) / 86400_000) : 0;
    const to = (days && slotAt?.(x.to, s)) || (days ? null : { left: s.rect.left, top: s.rect.top });
    const ms = to ? motionMs(180) : 0;
    const done = finish = () => { gliding = null; reset(); if (days) drop(x.ev, days); };
    if (!ms) { done(); return; }
    el.style.transition = `left ${ms}ms ${EASE.out}, top ${ms}ms ${EASE.out}, rotate ${ms}ms ${EASE.out}, box-shadow ${ms}ms ${EASE.out}`;
    Object.assign(el.style, { left: `${to.left}px`, top: `${to.top}px`, rotate: "0deg", boxShadow: "none" });
    gliding = setTimeout(done, ms);
  }
  function reset() { if (ghost) dragging(false); ghost?.remove(); ghost = null; drag.value = null; start = null; window.removeEventListener("keydown", esc, true); }
  function up() { land(true); }
  function cancel() { land(false); }
  // The view goes, or shows other days (a key): a drop still gliding is made at once, a drag still held is let go of, and
  // letting go of the button then opens nothing.
  function letGo() {
    turn++;
    if (gliding) { clearTimeout(gliding); finish(); return; }
    if (drag.value) { quietUntil = Infinity; onRelease(() => (quietUntil = Date.now() + 400)); }
    reset();
  }
  onBeforeUnmount(letGo);
  return { drag, down, move, up, cancel, letGo, quiet: () => Date.now() < quietUntil };
}
