import { ref, watch, nextTick } from "vue";
import { animate, motionMs, moves, EASE } from "../../core/motion.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";

// A phone's month with a day open: the month gets smaller and the day's events are listed under it. This is how it opens
// and closes: by a drag, by Hide or Back, the month growing and shrinking with it (MonthGrid.vue: morphStart, settle).
// small: the view is narrow. monthRef: the month (MonthGrid); dayListEl: the list under it.
export function useMonthDay({ win, small }) {
  const monthRef = ref(null), dayListEl = ref(null);
  const dayShown = ref(false);
  const dayOpen = () => small.value && dayShown.value && win.cview === "month";
  watch(() => win.cview, (v) => { if (v !== "month") dayShown.value = false; }); // (the day picked there isn't open on coming back)
  // A drag down on the day's list (while it's scrolled to its top) takes it away like a sheet: the month grows with the
  // finger (the list gives up the room from its top, so nothing opens between them); let go far enough and the month
  // grows on to the whole screen, else it goes back.
  let listFrom = 0, listTo = 0; // the month's height when the drag began, and its whole-screen height (never past it)
  function followDay(dy, how, speed) {
    const el = monthBody();
    if (!el) return;
    // let go far enough by a finger: the month grows on from right where it is, at the finger's speed (R: before, the
    // weeks jumped to their full size at the let-go and the rest glided on its own timing, a small jump)
    if (how === "close" && speed !== undefined && small.value && moves() && listTo - listFrom > 2) {
      const left = Math.max(0, listTo - listFrom - dy);
      // as long as a curve starting at the finger's speed needs (its start is 2.25 times its average speed at most), up to
      // 420ms: a slow finger's month speeds up a little on its way, a fast one's slows down
      const most = motionMs(420);
      const ms = Math.round(Math.min(most, Math.max(140, speed > 0.05 ? (2.25 * left) / speed : most)));
      glideClose(dy, ms, speed);
      return false;
    }
    const grid = el.parentElement;
    if (how === "move") {
      if (!el.style.height) {
        stopMorph();
        listFrom = el.getBoundingClientRect().height;
        listTo = Math.max(listFrom, grid.parentElement.getBoundingClientRect().bottom - 2 - el.getBoundingClientRect().top);
        // (each day's dots turn into its event rows as the month grows, R: MonthGrid morphStart)
        morphing = !!monthRef.value?.morphStart?.();
      }
      const h = Math.min(listTo, listFrom + Math.max(0, dy)), k = (h - listFrom) / Math.max(1, listTo - listFrom);
      el.style.height = `${h}px`;
      // (a finger: with the days' own height; on its own (Hide, a let-go), glideClose sets it by the time instead)
      if (morphing && !morphTimed) monthRef.value.morphSet(k);
      // (no turning into rows here: the days' dots fade as the month grows, so the rows come in without a jump)
      else grid.style.setProperty("--pip-o", Math.max(0, 1 - k / 0.6).toFixed(3));
      return;
    }
    const now = el.getBoundingClientRect().height;
    el.style.height = "";
    grid.style.removeProperty("--pip-o");
    if (how === "close") {
      if (morphing) monthRef.value?.morphSet?.(1);
      // the list is already dragged out of sight: it goes at once, not with its own fade from where it last stood
      const list = dayListEl.value;
      if (list) list.style.visibility = "hidden";
      grownFrom = now; // the watch below glides on from here
      return;
    }
    if (moves()) animate(el, [{ height: `${now}px` }, { height: `${listFrom}px` }], { duration: 220, easing: EASE.drawer });
    // (let go too soon: the rows turn back into dots as the month goes back)
    if (morphing) runMorph((now - listFrom) / Math.max(1, listTo - listFrom), 0, moves() ? 220 : 0);
  }
  // The days' dots and rows changing into each other (MonthGrid morphStart) on a timer, from k0 to k1 over ms, along the
  // same curve as the month's height (EASE.drawer), then back to how each look is drawn by itself
  let morphing = false, morphRaf = 0, morphT = 0, morphTimed = false;
  function stopMorph() { cancelAnimationFrame(morphRaf); morphRaf = 0; clearTimeout(morphT); if (morphing) monthRef.value?.morphEnd?.(); morphing = false; }
  function runMorph(k0, k1, ms) {
    cancelAnimationFrame(morphRaf);
    const t0 = performance.now(), m = monthRef.value;
    const frame = (now) => {
      const t = ms ? Math.min(1, (now - t0) / ms) : 1;
      m?.morphSet?.(k0 + (k1 - k0) * t * t * (3 - 2 * t));
      if (t < 1) morphRaf = requestAnimationFrame(frame); else stopMorph();
    };
    frame(t0);
  }
  const dayListSwipe = useSheetSwipe(() => dayListEl.value, () => (dayShown.value = false), { handle: "header", handOff: true, follow: followDay });
  // The same drag, started on the month above the list (R: a swipe down there closed the list in another way, out of step)
  const monthSwipe = useSheetSwipe(() => (dayOpen() ? dayListEl.value : null), () => (dayShown.value = false), { handle: ".mg", handOff: true, follow: followDay });
  // Hide (and Back): the list closes exactly as a finger's drag down on it does, the drag played by itself: the month grows
  // down over the list, its dots fade as it grows, then the bars come in. Before, Hide took the list away and grew the
  // month with two timings of their own, the month's bigger box first, so the days filled in ahead of their own growing
  // (R: "something in the calendar opens or extends before the calendar even extended").
  const drawerEase = (() => {
    // EASE.day, cubic-bezier(.4, 0, .2, 1): x(t) solved for t, then y(t)
    const [x1, y1, x2, y2] = [0.4, 0, 0.2, 1];
    const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
    return (x) => { let lo = 0, hi = 1; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (at(x1, x2, m) < x) lo = m; else hi = m; } return at(y1, y2, (lo + hi) / 2); };
  })();
  let closing = 0;
  function closeDay() {
    if (!dayShown.value) return;
    const ms = motionMs(320), el = monthBody();
    if (!small.value || win.cview !== "month" || !dayListEl.value || !el || !ms) { dayShown.value = false; return; }
    followDay(0, "move"); // (where the drag starts and how far the month can grow)
    glideClose(0, ms);
  }
  // the month grows from `from` (px past where it began) to the whole screen over ms, then the list is closed. After a
  // finger (speed: px per ms when let go) it starts at exactly the finger's speed, so nothing jumps ahead or waits at the
  // let-go (R): a curve that leaves at that speed and comes to rest at the end (a cubic, its start's slope set).
  function glideClose(from, ms, speed) {
    cancelAnimationFrame(closing);
    const span = Math.max(0, listTo - listFrom), left = Math.max(0, span - from), t0 = performance.now();
    const m0 = speed === undefined || !left ? null : Math.min(2.25, (speed * ms) / left);
    const curve = m0 === null ? drawerEase : (k) => (k ** 3 - 2 * k * k + k) * m0 + (3 * k * k - 2 * k ** 3);
    // (the dots' change goes by the time, evenly, not with the days' height: the height's curve is quick at first, and
    // the dots' move into their stack was over in a frame or two, too quick to see, R)
    const m0k = span ? Math.min(1, from / span) : 0;
    morphTimed = morphing;
    const frame = (now) => {
      const k = Math.max(0, Math.min(1, (now - t0) / Math.max(1, ms))), dy = from + left * curve(k);
      if (!dayShown.value) { morphTimed = false; return; }
      followDay(dy, "move");
      // (the dots and rows along the same curve as the height: R saw two parts, the dots done before the days were)
      if (morphing) monthRef.value?.morphSet?.(m0k + (1 - m0k) * curve(k));
      if (k < 1) { closing = requestAnimationFrame(frame); return; }
      morphTimed = false;
      followDay(dy, "close");
      // (the list is already out of sight: no second move of its own, R saw it come back up and go again)
      dayListEl.value?.classList.add("dl-gone");
      dayShown.value = false;
    };
    frame(t0);
  }
  // On a phone, the whole-screen month shrinks to make room for the picked day's list (which slides up, see .dl-* in
  // calendar.css), and grows back when the list closes: its height glides from the old size to the new one.
  let monthFrom = 0, grownFrom = 0;
  // the days' bars (or dots) fade in as the month changes size (.mg.swap-in, .mg.swap-grow in calendar.css): set on the
  // grid itself, not through Vue, so nothing is redrawn while it glides
  const swapOn = (cls) => { const g = monthRef.value?.$el; if (!g) return; g.classList.remove("swap-in", "swap-grow"); g.classList.add(...cls); clearTimeout(swapT); swapT = setTimeout(() => g.classList.remove("swap-in", "swap-grow"), 600); };
  let swapT = 0;
  const monthBody = () => monthRef.value?.$el?.querySelector?.(".mg-body");
  let grownBy = false;
  watch(dayShown, () => { grownBy = !!grownFrom; monthFrom = grownFrom || (monthBody()?.getBoundingClientRect().height ?? 0); grownFrom = 0; }, { flush: "pre" });
  watch(dayShown, async () => {
    // (the month holds its top week while it changes size, and lets go when told: at once if nothing glides)
    const settle = () => monthRef.value?.settle?.();
    if (!monthFrom || !small.value || !moves()) return nextTick(settle);
    await nextTick();
    // (after the change: closing a day's list brings back the page of weeks, a new grid, and that is the one that grows)
    const el = monthBody();
    if (!el) return settle();
    const to = el.getBoundingClientRect().height;
    if (Math.abs(to - monthFrom) < 2) {
      // (grown by a finger or the Hide button, its dots already turned into the rows on the way: nothing comes in late)
      if (morphing) stopMorph(); else if (!dayShown.value) swapOn(["swap-in"]);
      return settle();
    }
    monthRef.value?.sized?.(to);
    // the rows turn into each day's dots as it shrinks, and back as it grows (MonthGrid morphStart); where that can't be
    // done, they fade in once the days are nearly their full height (R). (Grown by a finger or Hide, the dots already
    // turned into the rows on the way: the last bit of height glides with nothing played again, R: dots came back.)
    const already = grownBy && morphing;
    stopMorph();
    morphing = !already && !!monthRef.value?.morphStart?.();
    if (morphing) { monthRef.value.morphPlay(to > monthFrom ? 1 : 0, 320, EASE.day); clearTimeout(morphT); morphT = setTimeout(stopMorph, 340); }
    else if (!already) swapOn(to > monthFrom ? ["swap-in", "swap-grow"] : ["swap-in"]);
    el.style.height = `${monthFrom}px`; // (held at its old size while the days are filled for the new one, then the glide)
    await nextTick(); el.style.height = "";
    // the same grid, its weeks sharing the height as it changes (calendar.css: .mg.dotted rows are 1fr)
    const glide = animate(el, [{ height: `${monthFrom}px` }, { height: `${to}px` }], { duration: 320, easing: EASE.day });
    if (glide) glide.finished.then(settle, settle); else settle();
  });

  return { monthRef, dayListEl, dayShown, dayOpen, closeDay, dayListSwipe, monthSwipe };
}
