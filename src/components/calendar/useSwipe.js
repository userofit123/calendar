import { holding } from "../../lib/touchHold.js";

// Going back and forward by hand: a swipe over the view, or the wheel. step(1 | -1): a month, days or a day on or back.
// win.cview: the view on show; searching: the search is open; month: the month is one page of weeks; dayOpen(): a phone's
// month has a day open.
export function useSwipe({ win, searching, month, dayOpen, step }) {
  // a finger's sideways swipe over the view: the next or the last month, days, day or stretch of the list (not when it
  // starts on an event that may be dragged; the list's events can't be, so a swipe can start on them)
  let swipe = null;
  function swipeStart(e) {
    if (e.touches.length !== 1 || searching.value || e.target.closest?.(".wk-ev, .mg-ev, .cal-daylist, button:not(.mg-day *, .ca-ev)")) { swipe = null; return; }
    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function swipeEnd(e) {
    if (!swipe) return;
    if (holding()) { swipe = null; return; }
    const t = e.changedTouches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
    swipe = null;
    // (a drag down on the smaller month, a day's list under it, is monthSwipe's: the list closes as the finger goes)
    if (dy > 0 && dy > Math.abs(dx) && dayOpen()) return;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const rtl = document.documentElement.dir === "rtl";
    step((dx < 0) !== rtl ? 1 : -1);
  }

  // The mouse wheel or a touchpad over the month goes to the next or last month; a sideways swipe on a touchpad does the
  // same in the month, week and day. Small turns add up to one step, and one flick (its tail included) is one step.
  // Over the day list the wheel scrolls it; as a desktop widget the wheel stays the page's.
  let wheelSum = 0, wheelAt = 0, wheelStepAt = 0, wheelTail = false;
  function wheel(e) {
    if (e.ctrlKey || searching.value || win.cview === "agenda") return;
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    // (up and down on the page of weeks scrolls it, a week at a time with the snap; sideways still goes a month)
    if (!sideways && (win.cview !== "month" || month.value || e.target.closest?.(".cal-daylist"))) return;
    const raw = sideways ? e.deltaX : e.deltaY, d = raw * (e.deltaMode === 1 ? 19 : e.deltaMode === 2 ? 400 : 1);
    if (!d) return;
    e.preventDefault();
    const t = e.timeStamp, quiet = t - wheelAt > 160, notch = e.deltaMode !== 0 || Math.abs(d) >= 50;
    wheelAt = t;
    if (quiet) { wheelTail = false; wheelSum = 0; }
    if (Math.sign(d) !== Math.sign(wheelSum)) wheelSum = 0;
    // after a step a wheel's next notch counts again after a moment; a touchpad's tail must die down first
    if (t - wheelStepAt < 350 || (wheelTail && !notch)) return;
    wheelSum += d;
    if (Math.abs(wheelSum) < 60) return;
    wheelSum = 0; wheelStepAt = t; wheelTail = !notch;
    step(d > 0 ? 1 : -1);
  }

  return { swipeStart, swipeEnd, dropSwipe: () => { swipe = null; }, wheel };
}

// A swipe toward the edge closes the side on a narrow window; it follows the finger until then.
export function useSideSwipe({ sideEl, open, narrow }) {
  let from = null;
  const dir = () => (document.documentElement.dir === "rtl" ? -1 : 1);
  const el = () => sideEl.value;
  return {
    start(e) { from = narrow.value && open.value && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false } : null; },
    move(e) {
      if (!from) return;
      const dx = (e.touches[0].clientX - from.x) * dir(), dy = e.touches[0].clientY - from.y;
      if (!from.on && (Math.abs(dy) > Math.abs(dx) || dx > -8)) { if (Math.abs(dy) > 12) from = null; return; }
      from.on = true;
      el().classList.add("dragging");
      el().style.transform = `translateX(${Math.min(0, dx) * dir()}px)`;
    },
    end(e) {
      if (!from) return;
      const dx = ((e.changedTouches?.[0]?.clientX ?? from.x) - from.x) * dir(), was = from.on;
      from = null;
      el().classList.remove("dragging");
      el().style.transform = "";
      if (was && dx < -60) open.value = false;
    },
  };
}
