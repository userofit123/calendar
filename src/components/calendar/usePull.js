import { computed, reactive, ref, watch } from "vue";
import { animate, moves, EASE } from "../../core/motion.js";
import { refreshUpdate } from "../../core/update.js";
import { holding } from "../../lib/touchHold.js";

// Pull to refresh (touch): a finger's pull down over the app (its top bar, or the view where it can't scroll up any
// further) draws the whole app down after it, bar, views and calendar as one, and the refresh icon fades in in the room
// it leaves at the top, turning as it comes. Let go far enough and the app springs back up while the icon comes to rest
// over the top of the calendar and spins until every calendar is in again; short of that, it all goes
// back. Not on the smaller month while a day's list is under it: there, a swipe down closes the list.
// cal: what useEvents gives; root, viewEl, barEl: the whole calendar, its view and its top bar; dayOpen(): a phone's month
// has a day open; begun(): it is a pull (so not a swipe).
export function usePull({ cal, root, viewEl, barEl, dayOpen, begun }) {
  const { sources, refreshing, refreshAsked } = cal;
  const pullEl = ref(null);
  const PULL_AT = 64; // how far the view must come down to refresh
  const pull = reactive({ y: 0, on: false, held: false, at: 16, low: 0, turn: 0 }); // the app's drop, a finger pulling, the icon kept while refreshing (and where)
  let pullFrom = null; // { x, y, scroller } while a touch may become a pull
  function scrollerOf(t) {
    for (let e = t; e && e !== root.value; e = e.parentElement) {
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    }
    return null;
  }
  function pullStart(e) {
    pullFrom = null;
    if (e.touches.length !== 1 || !sources.value?.length || e.target.closest?.(".wk-ev, .mg-ev, .cal-daylist, .cal-first, .cal-q")) return;
    // (a day open: from the top bar or the weekday names, R; a drag down on the days closes the day's list)
    if (dayOpen() && !e.target.closest?.(".cal-bar, .mg-head")) return;
    const sc = scrollerOf(e.target);
    if (sc && sc.scrollTop > 0) return;
    pullFrom = { x: e.touches[0].clientX, y: e.touches[0].clientY, sc };
  }
  function pullMove(e) {
    if (!pullFrom) return;
    if (holding()) { pullFrom = null; if (pull.on) pullEnd(); return; }
    const t = e.touches[0], dx = t.clientX - pullFrom.x, dy = t.clientY - pullFrom.y;
    if (!pull.on) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      // only a pull straight down, from the top of whatever scrolls under the finger
      if (dy <= 0 || dy < Math.abs(dx) * 1.2 || (pullFrom.sc && pullFrom.sc.scrollTop > 0)) { pullFrom = null; return; }
      pull.on = true; pull.low = 0; begun();
      // where the icon rests while it spins: over the middle of the calendar's top edge
      const v = viewEl.value.getBoundingClientRect(), m = root.value.getBoundingClientRect();
      pull.at = Math.round(v.top - m.top + 12);
      if (pullEl.value) pullEl.value.style.left = `${v.left - m.left + v.width / 2}px`;
      pullFrom.y = t.clientY; // the pull counts from here, so it starts without a jump
      return;
    }
    e.preventDefault(); // the view comes down, not a scroll or the page's own bounce
    const d = Math.max(0, t.clientY - pullFrom.y);
    pull.y = Math.round(d < PULL_AT * 1.5 ? d * 0.55 : PULL_AT * 0.825 + (d - PULL_AT * 1.5) * 0.25); // heavier the further it goes
    pull.low = Math.max(pull.low, pullIconY(pull.y));
  }
  function pullEnd() {
    if (!pull.on) { pullFrom = null; return; }
    const go = pull.y >= PULL_AT * 0.75, from = pull.y;
    pull.turn = Math.round(from * 4); // (the icon goes on turning from where the finger left it: the same angle, not one turn less, or it would wind back to it, R)
    pull.on = false; pullFrom = null; pull.y = 0;
    // the app springs back up from where the finger left it
    if (moves()) for (const el of [barEl.value, root.value?.querySelector(".cal-body > .cal-main")]) animate(el, [{ transform: `translateY(${from}px)` }, { transform: "none" }], { duration: 320, easing: EASE.drawer });
    if (go) holdPull();
  }
  // the icon spins until the refresh is done (one already under way counts), and long enough to be seen turning
  async function holdPull() {
    if (pull.held) return;
    pull.held = true;
    const t0 = Date.now();
    try {
      if (refreshing.value) { refreshUpdate().catch(() => {}); await new Promise((res) => { const stop = watch(refreshing, (v) => { if (!v) { stop(); res(); } }); }); }
      else await refreshAsked();
    } finally {
      setTimeout(() => (pull.held = false), Math.max(0, 700 - (Date.now() - t0)));
    }
  }
  // the icon's place while pulling: half way down the room the app leaves above it
  const pullIconY = (y) => y / 2 - 19;
  const pullStyle = computed(() => {
    const k = Math.min(1, pull.y / (PULL_AT * 0.75));
    // (in the room above the app as it comes down: half way down that room)
    if (pull.on) return { opacity: k, transform: `translate(-50%, ${pullIconY(pull.y)}px) rotate(${Math.round(pull.y * 4)}deg) scale(${0.6 + 0.4 * k})`, transition: "none" };
    // let go, it spins where it is, or higher up: never lower than the finger took it (R)
    // and turns on from the angle it had when let go, with no jump back
    return pull.held ? { opacity: 1, transform: `translate(-50%, ${Math.min(pull.at, pull.low)}px) rotate(${pull.turn}deg)` } : { opacity: 0, transform: `translate(-50%, -19px) rotate(${pull.turn}deg) scale(.6)` };
  });
  const appShift = computed(() => (pull.y ? { transform: `translateY(${pull.y}px)` } : null));

  return { pull, pullEl, pullStyle, appShift, pullStart, pullMove, pullEnd };
}
