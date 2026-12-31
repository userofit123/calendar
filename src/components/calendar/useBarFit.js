import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { addDays, addMonths, periodName, yearOf } from "../../lib/calendar.js";

// The top bar's fit: one line or two, the period's name in the longest form that fits, in the bar's middle, and where the
// search box opens. Everything here measures; how it looks is calendar.css (.cal-bar).
// root: the whole calendar; period: what the bar names ({ view: "month" | "week" | "day", from, days }); weekDays(): how
// many days the week view shows; low: a phone held sideways; searching: the search box is open.
export function useBarFit({ root, period, weekDays, low, searching, today }) {
  // The period's name (lib/calendar.js: periodName), in the longest form that fits the bar (fitBar): the whole of it,
  // shorter, or on two lines. fit: the form and its letters' size (1: whole) for the names of this year, and for those of
  // another year, longer by the year they have.
  const fit = ref([{ f: 0, k: 1 }, { f: 0, k: 1 }]);
  const nameOf = (view, from, days, f = 0) => periodName(view, from, days, f, today.value);
  const nameNow = (f) => nameOf(period.value.view, period.value.from, period.value.days, f);
  const title = computed(() => nameNow(0));
  const fitNow = computed(() => fit.value[yearOf(period.value.from, today.value) ? 1 : 0]);
  // Every name a view may show in a year: each month; each month's days on each day of the week (the 22nd to the 28th);
  // the days that run from each month into the next. The names of the view on show choose the form, and are the title's
  // width, those of this year and of another one together (every digit is as wide as the next): neither changes from page
  // to page, over New Year too, so the arrows stay put.
  // The names of every view set the bar's lines (fitBar): this year's, so the lines follow the window and never the view
  // or the date shown.
  const namesOf = (view, year, f = 0) => {
    const out = new Set();
    for (let m = 0; m < 12; m++) {
      const first = new Date(year, m, 1).getTime();
      if (view === "day") for (let i = 21; i < 28; i++) out.add(nameOf(view, addDays(first, i), 1, f));
      else out.add(nameOf("month", first, 1, f));
      if (view === "week") out.add(nameOf(view, addDays(addMonths(first, 1), -1), weekDays(), f));
    }
    return [...out];
  };
  const allNames = computed(() => [...new Set(["month", "week", "day"].flatMap((v) => namesOf(v, new Date(today.value).getFullYear(), low.value ? 2 : 0)))]);
  const view = computed(() => period.value.view);
  const viewNames = computed(() => [0, 2].map((n) => [0, 1, 2, 3].map((f) => namesOf(view.value, new Date(today.value).getFullYear() + n, f)))); // (two years on: none of its days is in this year)
  const titleEl = ref(null), barEl = ref(null), allEl = ref(null);
  const barTwo = ref(false); // the bar in two lines (calendar.css, .cal-bar.two)
  // One line or two. One line holds every item at its full size and the longest name in allNames (measured in a hidden copy
  // of the title, at one line's size); where it doesn't, two lines: the sidebar's button, the name between its arrows and
  // Today, then the views, search, Refresh, the calendars and + (calendar.css). Today keeps its place while it is hidden
  // (the date on show has today in it), so it never changes the lines. So the lines change with the window only, never
  // with the view or the date, and Refresh is never dropped to make one line. The one line's need is measured with the
  // bar put in one line at its own width for that moment (no element is added or removed, nothing is painted in between); while searching
  // the box stands in the name's place, so the need measured before it opened is kept.
  // The name then has what its line leaves it, still in the bar's middle: the first form in which every name of the view
  // fits there is the one shown (measured in hidden copies too). On two lines the letters may shrink a little to fit
  // (--name-k), to 12px, the smallest there is (DESIGN.md); then the days are said in numbers. The name is never cut.
  // Run when the window, an item's size, the names (a font loading) or the bar's items change, and at once: so nothing is
  // painted in a layout it then leaves.
  let oneNeeds = 0, restNeeds = 0, sides = [0, 0];
  function fitBar() {
    const bar = barEl.value, h = titleEl.value;
    if (!bar || !h || !allEl.value) return;
    const grid = getComputedStyle(bar).display === "grid";
    if (!grid && !searching.value) {
      bar.classList.remove("two");
      bar.style.setProperty("--bal-l", "0px"); bar.style.setProperty("--bal-r", "0px");
      bar.style.width = "max-content"; // (its own width: no free room shared out to the items' auto margins, nothing squeezed)
      let lo = Infinity, hi = -Infinity;
      for (const e of bar.children) {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
        if (!r.width || cs.position === "absolute") continue;
        lo = Math.min(lo, r.left - parseFloat(cs.marginLeft)); hi = Math.max(hi, r.right + parseFloat(cs.marginRight));
      }
      restNeeds = hi - lo - h.getBoundingClientRect().width; // (everything but the name)
      oneNeeds = restNeeds + allEl.value.getBoundingClientRect().width;
      // what stands before Back and after Forward (left and right on the screen), to put the period in the bar's middle
      const a = bar.querySelector(":scope > .cal-prev")?.getBoundingClientRect(), z = bar.querySelector(":scope > .cal-next")?.getBoundingClientRect();
      sides = a && z ? [a.left - lo, hi - z.right] : [0, 0];
      bar.style.width = "";
    }
    const bs = getComputedStyle(bar), pl = parseFloat(bs.paddingLeft), pr = parseFloat(bs.paddingRight);
    const rtl = bs.direction === "rtl", [l0, r0] = rtl ? [sides[1], sides[0]] : sides, l = l0 + Math.max(0, pl - pr), r = r0 + Math.max(0, pr - pl);
    // one line only where the period can still sit in the bar's middle (the shorter side made up to the longer, R);
    // otherwise two lines, where it does
    const line = bar.clientWidth - pl - pr, two = grid || oneNeeds + Math.abs(r - l) > line + 0.5;
    let room = line - restNeeds - Math.abs(r - l); // the name's, on one line
    bar.classList.toggle("two", two);
    barTwo.value = two;
    // The period in the bar's middle (calendar.css: the arrows' auto margins share out the free room either side of it):
    // the shorter side gets the difference as a margin. (Left and right on the screen: in right-to-left the start is on
    // the right.)
    if (!grid && !two) {
      // (the bar's own padding counts too where it's wider on one side: the desktop app's window buttons sit in it, and
      // the name is in the middle of the whole bar, not of what's left beside them, R)
      const d = Math.abs(r - l);
      bar.style.setProperty("--bal-l", `${r > l ? d : 0}px`); bar.style.setProperty("--bal-r", `${l > r ? d : 0}px`);
    } else if (!searching.value) { bar.style.setProperty("--bal-l", "0px"); bar.style.setProperty("--bal-r", "0px"); }
    // in two lines, the first line's middle: as much room after Forward (calendar.css, .cal-bar.two::after) as the
    // sidebar's button and Today take before Back
    // a phone's grid: the outer columns as wide as the wider of the two groups (the sidebar's button and the week
    // review; Today and search), so the name sits in the bar's true middle
    if (grid) {
      const w = (sel) => [...bar.querySelectorAll(sel)].reduce((m, e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return Math.max(m, r.width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight)); }, 0);
      bar.style.setProperty("--cal-sw", `${Math.ceil(Math.max(w(":scope > :is(.cal-sidebtn, .cal-wrev)"), w(":scope > :is(.cal-today, .cal-find)")))}px`);
    }
    if (!grid && two) {
      const t = bar.querySelector(":scope > :has(+ .cal-prev)")?.getBoundingClientRect(), b = bar.getBoundingClientRect();
      const rtl = bs.direction === "rtl", w = !t ? 0 : rtl ? b.right - parseFloat(bs.paddingRight) - t.left : t.right - b.left - parseFloat(bs.paddingLeft);
      // (less by what the end's padding has more than the start's: the window buttons' room, so the name is in the
      // middle of the whole bar)
      const more = rtl ? parseFloat(bs.paddingLeft) - parseFloat(bs.paddingRight) : parseFloat(bs.paddingRight) - parseFloat(bs.paddingLeft);
      const after = Math.max(0, w - more), wide = (sel) => bar.querySelector(sel)?.getBoundingClientRect().width ?? 0;
      bar.style.setProperty("--bal-two", `${after}px`);
      room = line - w - after - wide(":scope > .cal-prev") - wide(":scope > .cal-next") - 4 * parseFloat(bs.columnGap);
    }
    if (grid) { const hs = getComputedStyle(h); room = h.clientWidth - parseFloat(hs.paddingLeft) - parseFloat(hs.paddingRight); }
    const forms = [...h.querySelectorAll(".cal-name-form")], least = 12 / parseFloat(getComputedStyle(forms[2]).fontSize);
    const next = [forms.slice(0, 4), forms.slice(4)].map((l) => {
      const w = l.map((e) => e.getBoundingClientRect().width), f = w.slice(0, 3).findIndex((x) => x <= room + 0.5), k = (i) => Math.min(1, Math.floor((room / w[i]) * 1000) / 1000);
      return f >= 0 ? { f, k: 1 } : k(2) >= least ? { f: 2, k: k(2) } : { f: 3, k: Math.max(0.5, k(3)) };
    });
    if (JSON.stringify(next) !== JSON.stringify(fit.value)) fit.value = next;
    showView();
  }
  // The view tabs scroll sideways where they are too narrow for their names: the chosen one is brought to the middle.
  // (Only the tabs are scrolled: scrollIntoView could move the whole page too.)
  const viewsEl = ref(null);
  function showView() {
    const el = viewsEl.value, on = el?.querySelector(".on");
    if (on && el.scrollWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }
  // On a one-line wide bar the box lies over the middle, from after the views to the end of the search button, and
  // opens out of that button (calendar.css): nothing in the bar moves. (Start and end as the reader reads.)
  function placeSearch() {
    const bar = barEl.value, v = bar?.querySelector(":scope > .cal-views"), f = bar?.querySelector(":scope > .cal-find");
    if (!bar || !v || !f) return;
    const b = bar.getBoundingClientRect(), vr = v.getBoundingClientRect(), fr = f.getBoundingClientRect(), rtl = getComputedStyle(bar).direction === "rtl";
    // (a phone held sideways has the button before the views: there it lies from the button to the views)
    const first = (rtl ? fr.right > vr.right : fr.left < vr.left) && !barTwo.value && getComputedStyle(bar).display !== "grid";
    const from = (r) => (rtl ? b.right - r.right : r.left - b.left), past = (r) => (rtl ? r.left - b.left : b.right - r.right);
    bar.style.setProperty("--q-s", `${Math.round(first ? from(fr) : b.width - past(vr) + 10)}px`);
    bar.style.setProperty("--q-e", `${Math.round(first ? b.width - from(vr) + 10 : past(fr))}px`);
    // the box opens out of the search button: it starts as the button's own width at its own end (R)
    const bw = `${Math.round(fr.width)}px`;
    const atEnd = `inset(0 0 0 calc(100% - ${bw}) round 999px)`, atStart = `inset(0 calc(100% - ${bw}) 0 0 round 999px)`;
    bar.style.setProperty("--q-from", first ? atStart : atEnd);
    bar.style.setProperty("--q-from-rtl", first ? atEnd : atStart);
  }

  // fitBar's cues: the window (the calendar's width), the names (the hidden copies), the items whose size the bar's lines
  // don't change, items coming and going (search, Refresh once there are
  // calendars), and the view area going small (the Week tab then reads "3 days": opening or closing the event panel can do it
  // without the calendar changing size). Not the items the two lines resize (the name, the views, +): they follow its answer, and watching them
  // would only ask again.
  let barRo, barMo;
  onMounted(() => {
    const bar = barEl.value, items = () => bar.querySelectorAll(":scope > :is(.cal-sidebtn, .cal-today, .cal-prev, .cal-next, .cal-wrev, .cal-find, .cal-quick, .cal-refresh, .cal-cals, .cal-set)").forEach((e) => barRo.observe(e));
    barRo = new ResizeObserver(() => { fitBar(); if (searching.value) placeSearch(); });
    [root.value, bar, allEl.value, ...bar.querySelectorAll(".cal-name-form")].forEach((e) => barRo.observe(e)); // (the bar: it narrows when the side opens)
    items();
    barMo = new MutationObserver(() => { items(); fitBar(); });
    barMo.observe(bar, { childList: true });
  });
  onBeforeUnmount(() => { barRo?.disconnect(); barMo?.disconnect(); });
  watch(weekDays, fitBar, { flush: "post" });

  return { titleEl, barEl, allEl, viewsEl, barTwo, title, fit, fitNow, nameNow, viewNames, allNames, showView, placeSearch };
}
