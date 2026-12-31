<script setup>
import { clockNow, tick as tickNow } from "../../core/today.js";
import { pickCal } from "../../core/defaultCal.js";
import WeekReview from "./WeekReview.vue";
import { zone2, zoneShort, timeIn } from "../../core/zone2.js";
import { hebrewDays, dimmed, showTasks, showDone, withDone, doneBy, doneParam } from "../../core/viewPrefs.js";
import { hebrewDate } from "../../lib/hebrewDate.js";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { call, whyNot } from "../../core/server.js";
import { save, saver, sourceSaver } from "../../core/save.js";
import { eventMaker, sendChange, unfinished } from "../../lib/createEvent.js";
import Icon from "../Icon.vue";
import { desktopApp } from "../../core/desktopApp.js";
import MonthGrid from "./MonthGrid.vue";
import PeriodPicker from "./PeriodPicker.vue";
import QuickSettings from "./QuickSettings.vue";
import UpdateNotice from "../app/UpdateNotice.vue";
import { incoming, understand } from "../../core/incoming.js";
import { ask } from "../../core/ask.js";
import EventPanel from "./EventPanel.vue";
import { phone, landscape } from "../../core/device.js";
import { theme } from "../../core/theme.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { canShift, shiftEvent, shiftedDays } from "../../lib/calendarMove.js";
import { useDayDrag } from "../../lib/dayDrag.js";
import { refreshUpdate } from "../../core/update.js";
import { touchHold, dragging, onRelease } from "../../lib/touchHold.js";
import { useListDrag } from "../../lib/listDrag.js";
import { notes, toast, dismissToast } from "../../stores/notes.js";
import { useChanges } from "../../core/live.js";
import PrioreMark from "./PrioreMark.vue";
import PriorePlace from "../priore/PriorePlace.vue";
import { isPrioreEvent } from "../../lib/priore.js";
import { forApp } from "../../lib/appKeys.js";
import { useBack, useBackTrail } from "../../core/back.js";
import { giveFocus, keepTab, useFocusBack } from "../../core/focus.js";
import { animate, movePx, moves, motionMs, EASE } from "../../core/motion.js";
import { periodName, yearOf, noPlaceText, timeOn, timesOn, hourOpts, addDays, addMonths, startOfDay, startOfWeek, monthDays, dayMap, layoutDay, isLong, span, timeOf, colorOf, sameDay, dayKey, minutesOf, problemText, failedText, searchEvents, byPlace, rangePieces, joinPieces, dayOfSpan, openAt } from "../../lib/calendar.js";
import { kept, keptJson, keep } from "../../lib/storage.js";
import { whileReading } from "../../lib/reading.js";

// The Calendar app: every calendar the person has (server, holidays, links, Priore tasks, other apps) in one place,
// as a month, a week, a day or a list of what's coming. CalDAV calendars can be written to.
const props = defineProps({ win: Object });
const emit = defineEmits(["settings"]);
// Adding or changing calendars happens in Settings, on its Calendars tab.
const manage = () => emit("settings", "calendars");
const win = props.win ?? reactive({});
win.cview ??= "month";
// The Week tab reads "3 days" on a phone-sized calendar; on a wider one it stays "Week" even when the event panel makes
// the view narrow enough to show three days (the tab used to change name, and width, as the panel opened and closed).
const label = (v) => (v.id === "week" && smallCal.value ? "3 days" : v.label);
const VIEWS = [{ id: "month", label: "Month", key: "m" }, { id: "week", label: "Week", key: "w" }, { id: "day", label: "Day", key: "d" }, { id: "agenda", label: "List", key: "a" }];
const at = ref(startOfDay(Date.now())); // the day the view is around (and the selected day)
// A narrow view (a phone): the week is three days from the selected one (seven columns are too thin to read), a tap
// on the month picks a day and lists it under the month, and a sideways swipe goes back or forward.
const small = ref(false);
const smallCal = ref(false); // the whole calendar (not only its view) phone-sized
const WEEK_DAYS = () => (small.value ? 3 : 7);
const weekStart = (d) => (small.value ? d : startOfWeek(d));
const now = clockNow; // (the time now, shared: it moves on by itself, at midnight too: core/today.js)
const today = computed(() => startOfDay(now.value));
// the day turned while the app was open: what showed today shows the new today (a day, a week, a month that held it)
watch(today, (n, o) => { if (o && n !== o && startOfDay(at.value) === o) at.value = n; });

// ---- What's on screen ----
// The list: one list of days, no pages. It opens with today at the top; scrolled near either end, it reads further
// back or on (listMore). list.top: the first day in sight, whose month names the list in the bar.
const list = reactive({ from: 0, to: 0, top: 0 });
const LIST_STEP = 60, LIST_MAX = 730;
function listAround(d) { d = startOfDay(d); list.from = addDays(d, -21); list.to = addDays(d, LIST_STEP); list.top = d; }
listAround(Date.now());
// The month on a computer is one page of weeks that scrolls (MonthGrid.vue: scroll): what's read is what's near what's
// in sight (monthNear), and the bar names the month mostly in sight.
// the month as one page of weeks that scrolls up and down (a computer; a phone too, while no day is open under it, R)
// (one grid the whole time: a phone's day opening or closing shrinks and grows its weeks, nothing is drawn anew)
const contMonth = computed(() => win.cview === "month");
const monthNear = ref(null);
const range = computed(() => {
  if (win.cview === "month" && contMonth.value && monthNear.value) return monthNear.value;
  if (win.cview === "month") { const d = monthDays(at.value); return [d[0], addDays(d[41], 1)]; }
  if (win.cview === "week") { const s = weekStart(at.value); return [s, addDays(s, WEEK_DAYS())]; }
  if (win.cview === "day") return [at.value, addDays(at.value, 1)];
  return [list.from, list.to];
});
// The period's name (lib/calendar.js: periodName), in the longest form that fits the bar (fitBar): the whole of it,
// shorter, or on two lines. fit: the form and its letters' size (1: whole) for the names of this year, and for those of
// another year, longer by the year they have.
const fit = ref([{ f: 0, k: 1 }, { f: 0, k: 1 }]);
const nameOf = (view, from, days, f = 0) => periodName(view, from, days, f, today.value);
const nameNow = (f) => nameOf(win.cview === "agenda" ? "month" : win.cview, win.cview === "week" ? range.value[0] : win.cview === "agenda" ? list.top : at.value, win.cview === "week" ? WEEK_DAYS() : 1, f);
const title = computed(() => nameNow(0));
const fitNow = computed(() => fit.value[yearOf(win.cview === "week" ? range.value[0] : win.cview === "agenda" ? list.top : at.value, today.value) ? 1 : 0]);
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
    if (view === "week") out.add(nameOf(view, addDays(addMonths(first, 1), -1), WEEK_DAYS(), f));
  }
  return [...out];
};
// A phone held sideways: little height, so the bar is one line wherever any form of the name fits in it.
const low = computed(() => phone.value && landscape.value);
const allNames = computed(() => [...new Set(VIEWS.flatMap((v) => namesOf(v.id, new Date(today.value).getFullYear(), low.value ? 2 : 0)))]);
const viewNames = computed(() => [0, 2].map((n) => [0, 1, 2, 3].map((f) => namesOf(win.cview, new Date(today.value).getFullYear() + n, f)))); // (two years on: none of its days is in this year)
const titleEl = ref(null), titleBtn = ref(null), barEl = ref(null), allEl = ref(null);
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

// ---- Events ----
const events = ref([]);
const sources = ref(null);
// the switches over the calendars (all of them, and each kind): off hides them, each calendar keeping its own switch
const off = ref({ all: false, kinds: [] });
const failed = ref([]);
const state = ref("wait"); // wait | ok | off (the server can't be reached)
let asked = 0, loading = null; // loading: the latest load, which a Refresh waits for when one takes its place
// Calendars come in as they are read: the first ask waits a moment, then shows whatever is ready (what was read
// before shows at once); while some are still coming (`pending`), it asks again, and that ask waits for them.
// Resolves to false when a newer load took its place before it finished (what is shown is then that one's), and to "missed"
// when the server didn't answer (what is shown is from before).
function load(fresh = false) { return (loading = loadNow(fresh)); }
// After a change made here (or told by the server): the copies kept on this page are dropped and the list asked for
// again once. Not every calendar read again from its source (that is Refresh's): the server already waits for the one
// that changed (audit 2026-12-19: each save read every calendar again, twice).
let changedAt = 0;
function reload() { changedAt = Date.now(); cache.length = 0; return load(); }
// What was read lately, by the days it covers, so a month or week gone to again (or read ahead, prefetch below)
// shows at once and is then read again quietly. Kept around what's on screen only; a refresh or a change empties it.
const cache = [];
const CACHE_AROUND = 150 * 86_400_000;
function fromCache(from, to) {
  const parts = cache.filter((c) => c.from < to && c.to > from).sort((a, b) => a.from - b.from);
  let pos = from;
  for (const c of parts) if (c.from <= pos) pos = Math.max(pos, c.to);
  if (pos < to) return null;
  return joinPieces(parts.map((c) => c.events)).filter((e) => { const x = span(e); return x.s < to && x.e > from; });
}
function keepDays(from, to, evs) {
  for (let i = cache.length - 1; i >= 0; i--) if (cache[i].from >= from && cache[i].to <= to) cache.splice(i, 1); // (what this one covers)
  cache.push({ from, to, events: evs });
  const [a, b] = wanted.value;
  for (let i = cache.length - 1; i >= 0; i--) if (cache[i].to < a - CACHE_AROUND || cache[i].from > b + CACHE_AROUND) cache.splice(i, 1);
  while (cache.length > 16) cache.shift();
}
// Once what's on screen is in, the stretch before it and the one after are read too, when the page is idle, so the
// next or last month (week, day) shows its events at once.
let ahead = 0;
function prefetch(from, to) {
  const n = ++ahead, len = Math.min(to - from, 62 * 86_400_000);
  const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 200));
  idle(async () => {
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    for (const [a, b] of [[to, to + len], [from - len, from]]) {
      if (n !== ahead || fromCache(a, b)) continue;
      try {
        const rs = await Promise.all(rangePieces(a, b).map(([x, y]) => call(`calendar/events?from=${x}&to=${y}&tz=${tz}${doneParam()}&wait=700`)));
        if (n === ahead && !rs.some((r) => r.pending?.length)) keepDays(a, b, joinPieces(rs.map((r) => r.events)));
      } catch { return; }
    }
  }, { timeout: 2000 });
}
// ---- The saved copy (R) ----
// Each device keeps last month, this month and next month (repeating events included), so the calendar still shows
// when its server can't be reached (no internet, the server off). Saved again whenever the server answers, at most
// every 10 minutes. While it is all there is, the calendar says so and when it was saved; nothing can be changed.
const SAVED = "calendar:offline";
const savedCopy = ref(keptJson(SAVED));
const offline = ref(false); // what is on screen came from the saved copy
const savedWindow = () => { const t = new Date(today.value); return [new Date(t.getFullYear(), t.getMonth() - 1, 1).getTime(), new Date(t.getFullYear(), t.getMonth() + 2, 1).getTime()]; };
let savedTry = 0;
async function saveCopy() {
  if (savedCopy.value && Date.now() - savedTry < 10 * 60_000) return;
  savedTry = Date.now();
  const [a, b] = savedWindow(), tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
  try {
    const rs = await Promise.all(rangePieces(a, b).map(([x, y]) => call(`calendar/events?from=${x}&to=${y}&tz=${tz}${doneParam()}&wait=9000`)));
    if (rs.some((r) => r.pending?.length || r.failed?.length)) savedTry = Date.now() - 9 * 60_000; // (a calendar still coming or failing: tried again in a minute, what is there is kept)
    const copy = { at: Date.now(), from: a, to: b, events: joinPieces(rs.map((r) => r.events)), sources: rs[0].sources };
    localStorage.setItem(SAVED, JSON.stringify(copy));
    savedCopy.value = copy;
  } catch { savedTry = Date.now() - 9 * 60_000; }
}
// the server can't be reached: the saved copy's events for the days asked (and its calendars, for the side)
function useSaved(from, to) {
  const c = savedCopy.value;
  if (!c) return;
  offline.value = true;
  if (!sources.value?.length) put(sources, c.sources);
  if (!fromCache(from, to)) put(events, c.events.filter((e) => { const x = span(e); return x.s < to && x.e > from; }));
}
const savedWhen = computed(() => {
  const at = savedCopy.value?.at;
  if (!at) return "";
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", ...hourOpts });
  return startOfDay(at) === today.value ? `today at ${time}` : `${new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} at ${time}`;
});
// the days on screen aren't in what was saved at all (another month than last, this or next)
const pastSaved = computed(() => !!savedCopy.value && (range.value[1] <= savedCopy.value.from || range.value[0] >= savedCopy.value.to));
// A list put in only when it differs from what is shown: a look that brings back the same (the 2-minute look, coming
// back to the app, another device's change elsewhere) then draws nothing again (audit 2026-12-19).
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
function put(r, v) { if (r === events) v = withDone(v); if (!same(r.value, v)) r.value = v; } // eslint-disable-line vue/no-ref-as-operand -- which of the lists it is, not what is in it
// done tasks shown or not (Settings): the days drawn again from what was kept
watch([showTasks, showDone], () => load());
// done tasks moved to when they were done, or back to their due day: asked again (the kept days were the other way)
watch(doneBy, () => { cache.length = 0; savedTry = 0; load(true); });
async function loadNow(fresh) {
  const [from, to] = wanted.value, n = ++asked;
  if (fresh) cache.length = 0;
  else { const hit = fromCache(from, to); if (hit) { put(events, hit); if (state.value !== "off") state.value = "ok"; } }
  if (!events.value.length && state.value !== "off") state.value = "wait"; // (the note stays while it is asked again)
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
  for (let round = 0; round < 4; round++) {
    try {
      // (the server reads at most 120 days per ask: a longer list is asked for in pieces)
      const rs = await Promise.all(rangePieces(from, to).map(([a, b]) => call(`calendar/events?from=${a}&to=${b}&tz=${tz}${doneParam()}&wait=${round ? 9000 : 700}${fresh && !round ? "&now" : ""}`)));
      if (n !== asked) return false;
      const r = rs[0];
      let got = rs.length > 1 ? joinPieces(rs.map((x) => x.events)) : r.events;
      // A calendar still being read for these days (a new stretch while scrolling, Priore's tasks most often) isn't in
      // this answer yet: what it showed stays until its new copy is in, so nothing already on screen goes (R)
      const reading = new Set(rs.flatMap((x) => x.pending ?? []));
      if (reading.size) {
        got = whileReading(got, [...events.value, ...(fromCache(from, to) ?? [])].filter((e) => (e.end ?? e.at) >= from && e.at < to), reading);
      }
      put(events, got);
      put(failed, rs.length > 1 ? [...new Map(rs.flatMap((x) => x.failed ?? []).map((f) => [f.id, f])).values()] : r.failed);
      put(sources, r.sources); if (r.off && !offBusy) put(off, r.off); put(pending, [...new Set(rs.flatMap((x) => x.pending ?? []))]); state.value = "ok";
      offline.value = false; misses = 0; clearTimeout(retryT);
      if (!pending.value.length) { keepDays(from, to, events.value); prefetch(from, to); (window.requestIdleCallback ? requestIdleCallback(() => saveCopy(), { timeout: 3000 }) : setTimeout(saveCopy, 500)); break; }
    } catch (e) {
      if (n !== asked) return false;
      useSaved(from, to);
      // a hiccup isn't "can't reach" (R): the note shows only when the device has no internet, or once the server has
      // missed 3 tries in a row, about 10 seconds, or one for longer than that; until then it is asked again quietly, the saved copy on screen
      const off = !navigator.onLine || e.data?.error === "timeout" || ++misses >= 3;
      if (off) state.value = "off";
      // (with the note up it is asked on as well, so the note goes by itself soon after the server is back)
      clearTimeout(retryT); retryT = setTimeout(() => load(), off ? 15_000 : misses === 1 ? 2000 : 6000);
      return "missed";
    }
  }
  return true;
}
const pending = ref([]);
let misses = 0, retryT = 0;
// the note's Try again: asked at once, and a miss shows the note again straight away
const retrying = ref(false);
async function retryNow() {
  if (retrying.value) return;
  retrying.value = true; misses = 2;
  try { let done = await load(true); while (!done) done = await loading; } finally { retrying.value = false; }
}
const backOnline = () => { if (state.value === "off") { misses = 0; load(); } };
onMounted(() => addEventListener("online", backOnline));
onBeforeUnmount(() => { removeEventListener("online", backOnline); clearTimeout(retryT); });
// Refresh: every calendar is read again now (the server reads each one again, at most every 10 seconds), and the
// button turns until they are all in. A load started meanwhile (another month, the 2-minute look) takes its place;
// the server makes that one wait for the new copies too, so the button turns until it is done. A calendar that
// couldn't be read is named in a message.
const refreshing = ref(false);
// Refresh as a person asks for it (the top bar's button, R, and a phone's pull): every calendar read again, and a look
// for a new version of the app too, which is taken when there is one (core/update.js: refreshUpdate).
function refreshAsked() {
  tickNow(); // (Refresh also catches up with the date: R)
  refreshUpdate().catch(() => {});
  return refresh();
}
async function refresh() {
  if (refreshing.value) return;
  refreshing.value = true;
  try { let done = await load(true); while (!done) done = await loading; } finally { refreshing.value = false; }
  if (pool.value) forgetPool();
  if (state.value === "off") toast("Couldn't refresh your calendars", { message: "The calendar server isn't answering.", level: "warn" });
  else if (failed.value.length) toast(failed.value.every((f) => f.part) ? "Calendars refreshed" : "Couldn't refresh every calendar", { message: `${failedText(failed.value)} See why under Calendars.`, level: "warn" });
}
const failedOf = (s) => failed.value.find((f) => f.id === s.id);
// the note about calendars that can't be read can be hidden (R); it shows again when another calendar can't be read,
// and while any can't, the sidebar's button has a yellow dot, where each one says why
const failKey = computed(() => failed.value.map((f) => f.id).sort().join(","));
const hidFail = ref("");
const why = ref(null); // the calendar whose reason is open in the side
function showWhy() { const f = failed.value[0]; if (!f) return; why.value = f.id; if (narrow.value) sideOpen.value = true; else sideShown.value = true; }
// Live: a change made through Calendar (here, in a widget, or on another device) shows at once; a change made
// elsewhere (in Priore, on the phone's calendar) within 2 minutes while the app is on screen, and on coming back to it.
// (the server tells every open page of a change, this one too: a change this page has just made is already in hand)
useChanges(["calendar", "priore"], () => { if (Date.now() - changedAt < 2500) return; reload(); forgetPool(); });
let every;
const again = () => { if (document.visibilityState === "visible") load(); };
onMounted(() => { every = setInterval(again, 2 * 60_000); document.addEventListener("visibilitychange", again); });
onBeforeUnmount(() => { clearInterval(every); document.removeEventListener("visibilitychange", again); });
// The calendars in groups by where they come from, in the order of the tabs that add them (Settings > Calendars:
// a calendar server, holidays, a web link, Priore, other apps), each group in the order its calendars were put in.
const MODES = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["auto", "Auto: like the device", "auto"], ["schedule", "By the clock", "clock"]];
const GROUPS = [["dav", "Calendar server"], ["holiday", "Holidays"], ["ics", "Web links"], ["upload", "Uploaded files"], ["focus", "Priore"], ["feed", "Other apps"]];
const groupOf = (s) => { const i = GROUPS.findIndex(([k]) => k === s.kind); return i < 0 ? GROUPS.length : i; };
const shownSources = computed(() => (sources.value ?? []).map((s, i) => [s, i]).sort((a, b) => groupOf(a[0]) - groupOf(b[0]) || a[1] - b[1]).map(([s]) => s));
// The calendars' order (a day's whole-day events show in it): rows dragged into place in the sidebar.
const listEl = ref(null);
const srcDrag = useListDrag({
  rows: () => [...(listEl.value?.querySelectorAll(".cal-src[data-id]") ?? [])],
  drop: async (id, index) => {
    const was = sources.value, shown = shownSources.value, rest = shown.filter((x) => x.id !== id), moved = shown.find((x) => x.id === id);
    if (!moved) return;
    // (a calendar moves within its own group)
    const g = groupOf(moved), first = rest.findIndex((x) => groupOf(x) === g), after = rest.filter((x) => groupOf(x) <= g).length;
    index = Math.max(first < 0 ? after : first, Math.min(index, after));
    const next = [...rest.slice(0, index), moved, ...rest.slice(index)];
    if (next.every((x, i) => x === was[i])) return;
    sources.value = next;
    try { await call("calendar/sources/order", { method: "PUT", body: { ids: next.map((x) => x.id) } }); reload(); forgetPool(); }
    catch (e) { sources.value = was; toast("Couldn't change the order", { message: whyNot(e), level: "warn" }); }
  },
});
// the rows as shown while dragging: the dragged one hidden in its place, a slot where it would go
const srcRows = computed(() => {
  const list = shownSources.value, x = srcDrag.drag.value, out = [];
  let n = 0, g = -1;
  for (const s of list) {
    if (groupOf(s) !== g) { g = groupOf(s); out.push({ head: GROUPS[g]?.[1] ?? "Other", key: "h" + g, kind: GROUPS[g]?.[0] }); }
    if (x && s.id !== x.id && n++ === x.index) out.push({ slot: true });
    out.push({ s, lifted: x && s.id === x.id });
  }
  if (x && x.index >= n) out.push({ slot: true });
  return out;
});
const noToggle = (e) => { if (srcDrag.quiet()) { e.preventDefault(); e.stopPropagation(); } };
const writable = computed(() => shownSources.value.filter((s) => s.writable));
// whether a calendar shows, with the switches over it: greyed out while one of them is off
const mutedSrc = (s) => off.value.all || off.value.kinds.includes(s.kind);
let offBusy = false;
const saveOff = saver(async (body) => (await call("calendar/sources/off", { method: "PUT", body })).off, (v, busy) => { put(off, v); offBusy = busy; });
const saveSource = sourceSaver(() => sources.value);
const shownSaved = async (work) => { if (await save(work, { title: "Couldn't change that" })) { load(); forgetPool(); } };
const toggleAll = () => shownSaved(saveOff({ all: !off.value.all }, { was: off.value }));
function toggleKind(k) {
  const on = off.value.kinds.includes(k);
  shownSaved(saveOff(({ kinds }) => ({ kinds: on ? kinds.filter((x) => x !== k) : [...new Set([...kinds, k])] }), { was: off.value }));
}
const toggleSource = (s) => shownSaved(saveSource(s, { hidden: !s.hidden }));

// ---- Moving around ----
// moving the period shows the calendar again, so it ends a search
function step(n) {
  if (searching.value) closeSearch();
  if (win.cview === "agenda") { const m = new Date(list.top); m.setDate(1); listGo(addMonths(m.getTime(), n)); return; }
  // (a phone's day open: the same day of the next month is picked, as before)
  if (contMonth.value && small.value && dayShown.value) { at.value = addMonths(at.value, n); monthRef.value?.goTo(at.value); return; }
  if (contMonth.value) { const m = new Date(at.value); m.setDate(1); at.value = addMonths(startOfDay(m.getTime()), n); monthRef.value?.goTo(at.value); return; }
  if (win.cview === "month") at.value = addMonths(at.value, n);
  else at.value = addDays(at.value, n * (win.cview === "week" ? WEEK_DAYS() : win.cview === "day" ? 1 : 30));
  slideView(Math.sign(n));
}
// the page of weeks scrolled to another month: the bar names it (and nothing scrolls back)
let fromScroll = false;
function monthInView(m) { if (small.value && dayShown.value) return; fromScroll = true; at.value = m; nextTick(() => (fromScroll = false)); }
// a day gone to otherwise (Today, the picker, the keys, a new event): the page scrolls there if it's out of sight
watch(at, (v) => { if (contMonth.value && !fromScroll) monthRef.value?.goTo(v, { ifAway: true }); }, { flush: "post" });
// (the List view's answer, kept as it scrolls: listScrolled. Made before atToday, which a watch reads at once, so the
// app can start in List view: it couldn't, R)
const listTodayInSight = ref(true);
// Is today in what is on screen (for the month view: is this the current month)? Today only shows when not.
const atToday = computed(() => {
  if (win.cview === "agenda") return listTodayInSight.value;
  if (win.cview === "month") { const a = new Date(at.value), t = new Date(today.value); return a.getFullYear() === t.getFullYear() && a.getMonth() === t.getMonth(); }
  const [s, e] = range.value;
  return today.value >= s && today.value < e;
});
function goToday() {
  if (searching.value) closeSearch();
  if (win.cview === "agenda") { at.value = today.value; listGo(today.value); return; }
  const [s, e] = range.value;
  if (today.value < s || today.value >= e) slideView(today.value < s ? -1 : 1);
  at.value = today.value; mini.value = today.value; scrollToNow();
}
// Today hides once today is on show, however that came about (the button, an arrow, midnight): the focus it had goes
// to the calendar, not to the page
watch(atToday, (here) => { if (here && document.activeElement?.matches(".cal-today")) root.value?.focus({ preventScroll: true }); }, { flush: "post" });
// ---- Motion: a new period fades in; another view fades in, rising a little ----
const viewEl = ref(null);
const shown = () => viewEl.value?.querySelector(":scope > .mg, :scope > .cal-week, :scope > .cal-agenda");
// (A fade only: sliding it in from the side read as the calendar shifting over.)
function slideView() {
  if (contMonth.value) return; // (the page of weeks scrolls instead)
  nextTick(() => animate(shown(), [{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 }));
}
watch(() => win.cview, () => nextTick(() => animate(shown(), [{ opacity: 0, transform: `translateY(${movePx(8)}px)` }, { opacity: 1, transform: "none" }], { duration: 220 })));
function pickDay(d) { at.value = d; if (win.cview === "agenda") listGo(d); }
// the period's name pressed: a picker to go to any month, year or day (PeriodPicker.vue)
const picking = ref(false);
// Quick settings (QuickSettings.vue): open under its button in the top bar
const quickOpen = ref(false), quickEl = ref(null);
function closePicker() { picking.value = false; nextTick(() => titleBtn.value?.focus({ preventScroll: true })); }
// A day picked in the side's small month: on a narrow window the side closes, so the day is in view.
function pickMini(d) { pickDay(d); if (narrow.value) sideOpen.value = false; }
// The phone's month: at first the whole screen, each day with its events' names; a tap on a day makes the month
// smaller, with that day's events listed under it. Back (or Escape) goes back to the whole month.
const dayShown = ref(false);
// RULE (R): the month marks no day as picked unless it was picked in the month itself (a phone's day, its list open):
// a day reached in Day or Week view isn't carried over, only today's mark shows. (e2e/smoke.cjs checks it.)
const monthPicked = computed(() => (small.value && dayShown.value ? at.value : null));
watch(() => win.cview, (v) => { if (v !== "month") dayShown.value = false; }); // (the day picked there isn't open on coming back)
function pickSmall(d) { pickDay(d); dayShown.value = true; nextTick(() => monthRef.value?.goTo(d)); } // (its month's weeks come into view as they shrink)
// A drag down on the day's list (while it's scrolled to its top) takes it away like a sheet: the month grows with the
// finger (the list gives up the room from its top, so nothing opens between them); let go far enough and the month
// grows on to the whole screen, else it goes back.
const dayListEl = ref(null);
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
const monthSwipe = useSheetSwipe(() => (small.value && dayShown.value && win.cview === "month" ? dayListEl.value : null), () => (dayShown.value = false), { handle: ".mg", handOff: true, follow: followDay });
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
const monthRef = ref(null);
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
// The small month in the side follows the view, and can also be paged on its own to find a day further off.
// (on a phone the small month is in the side, out of sight until it opens: it catches up then, so a day picked in the
// view doesn't draw it again too, under the day as it opens, R: choppy)
const mini = ref(at.value), miniSel = ref(win.cview === "month" ? null : at.value);
const miniAway = () => narrow.value && !sideOpen.value;
const miniPicked = () => (win.cview === "month" ? null : at.value);
watch(at, (v) => { if (!miniAway()) mini.value = v; });
watch([at, () => win.cview], () => { if (!miniAway()) miniSel.value = miniPicked(); });
const miniEl = ref(null);
// What is read from the server: the view's days and the small month's, so the small month shows its dots for the
// whole month whatever the view (a week, a day), and for a month paged to on its own.
const wanted = computed(() => {
  const g = monthDays(mini.value);
  return [Math.min(range.value[0], g[0]), Math.max(range.value[1], addDays(g[41], 1))];
});
watch(() => wanted.value.join(), () => load(), { immediate: true });
watch(mini, (v, o) => {
  const by = new Date(v).getFullYear() * 12 + new Date(v).getMonth() - (new Date(o).getFullYear() * 12 + new Date(o).getMonth());
  if (!by) return;
  nextTick(() => animate(miniEl.value?.$el?.querySelector?.(".mg-body"), [{ opacity: 0.3 }, { opacity: 1 }], { duration: 180 }));
});
const miniTitle = computed(() => new Date(mini.value).toLocaleDateString(undefined, { month: "long", year: new Date(mini.value).getFullYear() === new Date(today.value).getFullYear() ? undefined : "numeric" }));
function openDay(d) { at.value = d; win.cview = "day"; }
// The view that had the keyboard's focus is gone (Enter on a day of the month, then Back): it goes to the new view's day,
// not to the top of the page
watch(() => win.cview, () => {
  if (document.activeElement !== document.body) return;
  const day = win.cview === "month" ? viewEl.value?.querySelector('.mg-day[tabindex="0"]') : viewEl.value?.querySelectorAll(".wk-head")[Math.max(0, cols.value.indexOf(at.value))];
  giveFocus(document.documentElement.classList.contains("kbd") ? day : null, root.value);
}, { flush: "post" });

// ---- The event panel: details, editing, a new event ----
const panel = ref(null); // { mode: "show" | "edit" | "new", ev, draft? }
// a form closed before it was saved, asked for again (its pop-up: lib/createEvent.js), once the calendars are known
watch(() => [unfinished.value, !!sources.value], ([draft, ready]) => {
  if (!draft || !ready) return;
  unfinished.value = null;
  sideOpen.value = false; // (on a narrow window the calendars lie over the form)
  panel.value = { mode: draft.mode, ev: draft.ev, draft };
}, { immediate: true });
// Every event opens in the side panel (a Priore task shows there in full, and can be changed there).
function openEvent(e) { panel.value = { mode: "show", ev: e }; }
const panelEl = ref(null);
// what had the focus when the panel opened: it goes back there when it closes (done)
let opener = null;
watch(() => !!panel.value, (open) => { if (open) opener = document.activeElement; }, { flush: "sync" });
// On a phone the panel is a sheet from the bottom: a drag down closes it (only while it sits as a sheet)
const sheetEl = () => (panelEl.value?.$el && getComputedStyle(panelEl.value.$el).position === "absolute" ? panelEl.value.$el : null);
const sheet = useSheetSwipe(sheetEl, () => done(false));
// With only calendars that can't be written to, a short note says so (once while it shows) and offers to add one.
let readOnlyNote = null;
// d: the day; from and to: minutes after its midnight (a time picked or dragged in the week), else the next hour.
function newEvent(d = at.value, from = null, to = null) {
  if (!writable.value.length) {
    if (!notes.toasts.some((t) => t.id === readOnlyNote)) {
      const { title, message } = noPlaceText(sources.value);
      readOnlyNote = toast(title, { message, action: { label: "Add calendar", run: manage } });
    }
    return;
  }
  const base = new Date(startOfDay(d));
  const m = from ?? (sameDay(d, Date.now()) ? Math.min(new Date().getHours() + 1, 23) : 9) * 60;
  const t = (min) => new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, min).getTime(); // on the clock, so a day the clocks change keeps its times
  panel.value = { mode: "new", ev: { src: pickCal(writable.value).id, title: "", allDay: false, at: t(m), end: t(to ?? m + 60), day: dayKey(base), endDay: dayKey(addDays(base.getTime(), 1)) } };
}
// Opened from elsewhere (core/incoming.js): an event to add (an .ics file, another app's "Add to calendar"), a file of
// several, or a calendar to subscribe to. Acted on once the calendars are known.
watch(() => [incoming.queue.length, !!sources.value], () => {
  if (!sources.value || !incoming.queue.length) return;
  for (const x of incoming.queue.splice(0)) takeIncoming(understand(x));
}, { immediate: true });
async function takeIncoming(w) {
  if (!w) return toast("Couldn't open that", { message: "It isn't an event or a calendar Calendar can read.", level: "warn" });
  if (w.kind === "link") { incoming.link = w.url; return manage(); }
  const into = pickCal(writable.value);
  if (!into) return newEvent(); // (says to add a calendar that can be written to)
  if (w.kind === "many") {
    if (!(await (w.count === 1 ? ask("Add this event?", `It goes into ${into.name}. If it's already there, it's left as it is.`, "Add it", { danger: false })
      : ask(`Add ${w.count} events?`, `They go into ${into.name}. Events already there are left as they are.`, "Add them", { danger: false })))) return;
    try { const r = await call("calendar/import", { method: "POST", body: { src: into.id, ics: w.ics } }); toast(`${r.added} ${r.added === 1 ? "event" : "events"} added`, { message: `To ${into.name}.` }); reload(); forgetPool(); }
    catch (e) { toast("Couldn't add them", { message: whyNot(e), level: "warn" }); }
    return;
  }
  const e = w.ev;
  if (Number.isFinite(e.at)) at.value = startOfDay(e.at);
  newEvent(Number.isFinite(e.at) ? e.at : at.value);
  const ev = panel.value?.ev;
  if (!ev) return;
  const s0 = Number.isFinite(e.at) ? e.at : ev.at, s1 = Number.isFinite(e.end) && e.end > s0 ? e.end : s0 + (e.allDay ? 86_400_000 : 3_600_000);
  Object.assign(ev, { title: e.title ?? "", where: e.where ?? "", notes: e.notes ?? "", allDay: !!e.allDay, at: s0, end: s1,
    day: e.day ?? dayKey(new Date(startOfDay(s0))), endDay: e.endDay ?? dayKey(new Date(e.allDay ? startOfDay(s1) : addDays(startOfDay(s0), 1))) });
}
// "Make a copy": a new event with what this one says, on the same calendar when it can be written to.
function copyEvent(ev) {
  if (!writable.value.length) return newEvent();
  const src = writable.value.some((s) => s.id === ev.src) ? ev.src : writable.value[0].id;
  panel.value = { mode: "new", ev: { src, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", allDay: !!ev.allDay, at: ev.at, end: ev.end, day: ev.day, endDay: ev.endDay,
    ...(ev.cut ? { cut: ev.cut, copy: { src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid } } : {}) } }; // (texts too long to be here whole: the server copies them)
}
// made: a new event's { uid, at }: the calendar goes to its day and opens it, so you see where it landed. A changed
// event's ({ kept: true, ev, src }) stays open, as it is now (R: Save closed it): shown at once from the form, then as
// the calendar reads it back (the same time of a repeating event: the one nearest where it now starts).
async function done(changed, made) {
  panel.value = made?.kept && made.ev ? { mode: "show", ev: made.ev } : null;
  if (made?.uid && made.at) {
    at.value = startOfDay(made.at);
    forgetPool();
    await nextTick();
    reload();
    const shown = panel.value;
    const fits = (x) => x.uid === made.uid && (!made.src || x.src === made.src);
    // (other reads may start meanwhile: going to its day, the change told back by the server; the last one has it)
    for (let i = 0; i < 6 && panel.value === shown && root.value;) {
      const last = loading, read = await last;
      if (loading !== last) continue;
      // its calendar not read since the change: what there is, is the event from before it. The one from the form stays
      if (made.kept && (read !== true || pending.value.includes(made.src) || failedOf({ id: made.src }))) { await new Promise((r) => setTimeout(r, 400)); continue; }
      const e = events.value.filter(fits).sort((a, b) => Math.abs(a.at - made.at) - Math.abs(b.at - made.at))[0];
      if (e) { if (panel.value === shown) panel.value = { mode: "show", ev: e }; return; }
      i++;
      await new Promise((r) => setTimeout(r, 400));
      if (loading === last) reload();
    }
  } else if (changed) { reload(); forgetPool(); }
  // (closing, the panel is still there for a moment, with the focus in it)
  nextTick(() => {
    const at = document.activeElement, open = !!panel.value;
    if (!root.value?.contains(at) || (!open && at.closest(".cal-panel"))) giveFocus(open ? null : opener, root.value);
  });
}

// ---- Week and day: hour rows ----
const HOUR = 56; // px per hour: room for a half-hour event's name at the bigger type
const cols = computed(() => {
  if (win.cview === "day") return [at.value];
  const s = weekStart(at.value);
  return Array.from({ length: WEEK_DAYS() }, (_, i) => addDays(s, i));
});
// Whole-day and long events across the top: one bar each, over every day of the week it covers, in as few rows as fit.
const allDay = computed(() => {
  const days = cols.value, n = days.length, first = days[0], end = addDays(days[n - 1], 1);
  const list = events.value.filter(isLong).map((ev) => ({ ev, ...span(ev) })).filter((x) => x.s < end && x.e > first)
    .sort((a, b) => byPlace(a.ev, b.ev) || a.s - b.s || (b.e - b.s) - (a.e - a.s) || (a.ev.title ?? "").localeCompare(b.ev.title ?? ""));
  const lanes = [];
  return list.map((x) => {
    let c0 = 0; while (c0 < n - 1 && addDays(days[c0], 1) <= x.s) c0++;
    let c1 = c0 + 1; while (c1 < n && days[c1] < x.e) c1++;
    let lane = lanes.findIndex((last) => last <= c0);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = c1;
    return { ev: x.ev, c0, c1, lane, cont: x.s < first, goes: x.e > end };
  });
});
const timed = (d) => layoutDay(events.value, d);
const hours = Array.from({ length: 24 }, (_, h) => h);
// "10" and a small "AM" (or "10" alone where the clock has 24 hours), so the label never wraps in a narrow column.
const hourFmt = new Intl.DateTimeFormat([], { hour: "numeric", ...hourOpts });
const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
const hourLabel = (h) => {
  if (!h) return { n: "", p: "" };
  const parts = hourFmt.formatToParts(new Date(2024, 0, 1, h));
  return { n: parts.find((x) => x.type === "hour")?.value ?? String(h), p: parts.find((x) => x.type === "dayPeriod")?.value ?? "" };
};
const nowTop = computed(() => minutesOf(now.value) * (HOUR / 60));
const grid = ref(null);
// The day grid opens an hour or so before now (else 7:30), never with an event cut in half at the top (D-21). Late in
// the day the browser can't scroll that far, so the point is first kept to what it can reach. Opened before the
// events came: once they come, it opens again, unless the person has scrolled since.
let openedAt = null;
function scrollToNow() {
  nextTick(() => {
    const g = grid.value;
    if (!g) return;
    const min = (px) => px * 60 / HOUR;
    let at = cols.value.some((d) => d === today.value) ? min(nowTop.value - 120) : 7.5 * 60;
    at = Math.max(0, Math.min(at, min(g.scrollHeight - g.clientHeight)));
    const blocks = cols.value.flatMap((d) => layoutDay(events.value, d));
    const top = openAt(blocks, at, min(g.clientHeight - 160)); // the now line, 120px under the target, stays in view
    g.scrollTop = Math.max(0, top * HOUR / 60 - (top < at ? 8 : 0));
    openedAt = blocks.length ? null : g.scrollTop;
  });
}
watch(events, () => { if (openedAt != null && grid.value?.scrollTop === openedAt) scrollToNow(); });
watch(() => win.cview, (v) => { if (v === "week" || v === "day") scrollToNow(); });
// A click on an empty time makes an event from that half hour; dragging (mouse or pen) makes one for the stretch
// dragged over, in quarter hours. Esc while dragging lets go of it.
const SNAP = 15;
const minuteAt = (col, e) => Math.max(0, Math.min(1440, ((e.clientY - col.getBoundingClientRect().top) / HOUR) * 60));
const drag = ref(null); // { d, a, b } in minutes, while dragging
let dragFrom = null, quietUntil = 0;
// a drag ended with Escape: letting go of the button, whenever that is, isn't a press on what is under it
const quietTillUp = () => { quietUntil = Infinity; onRelease(() => (quietUntil = Date.now() + 350)); };
function clickCol(d, e) {
  if (e.target !== e.currentTarget || Date.now() < quietUntil) return;
  const m = Math.min(1410, Math.floor(minuteAt(e.currentTarget, e) / 30) * 30);
  newEvent(d, m, m + 60);
}
function downCol(d, e) {
  if (e.button !== 0 || e.pointerType === "touch" || e.target !== e.currentTarget) return;
  dragFrom = { d, col: e.currentTarget, m: Math.floor(minuteAt(e.currentTarget, e) / SNAP) * SNAP };
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
}
function moveCol(e) {
  if (!dragFrom) return;
  const m = Math.round(minuteAt(dragFrom.col, e) / SNAP) * SNAP;
  if (!drag.value && Math.abs(m - dragFrom.m) < SNAP) return;
  const a = Math.min(dragFrom.m, m), b = Math.max(dragFrom.m + (m >= dragFrom.m ? SNAP : 0), m);
  drag.value = { d: dragFrom.d, a, b: Math.max(b, a + SNAP) };
}
function upCol() {
  const x = drag.value;
  dragFrom = null; drag.value = null;
  if (x) { quietUntil = Date.now() + 350; newEvent(x.d, x.a, x.b); }
}
// Dragging an event moves it, in quarter hours and to another day of the week; dragging its bottom edge changes when
// it ends. Mouse or pen at once; a finger after holding still a moment (lib/touchHold.js). Near the top or bottom of the
// hours they scroll along. Only events on a calendar the app writes to that sit inside one day (one time of a
// repeating one). It moves on screen at once, with Undo; if the server says no, it goes back and says why.
const moving = ref(null); // { ev, d, a, b, end } while dragging (end: only its end moves)
const settled = ref(null); // the event just dropped, for a moment (it settles into place)
let moveFrom = null, edgeLoop = 0;
function canMove(ev) {
  const src = shownSources.value.find((x) => x.id === ev.src), { s, e } = span(ev);
  return !!src?.writable && !!ev.ref && !isLong(ev) && sameDay(s, Math.max(s, e - 1));
}
function downEv(ev, e, mode = "move") {
  if (e.button !== 0 || !canMove(ev)) return;
  if (mode === "end") e.stopPropagation();
  const { s, e: end } = span(ev);
  const f = { ev, mode, x: e.clientX, y: e.clientY, top0: grid.value?.scrollTop ?? 0, s, len: Math.max(SNAP, Math.round((end - s) / 60_000)),
    el: e.currentTarget, id: e.pointerId, ci: cols.value.indexOf(startOfDay(s)), last: { x: e.clientX, y: e.clientY } };
  // the pointer's moves come here from the start, even when they leave the event at once (its edge is thin)
  if (e.pointerType !== "touch") { moveFrom = f; try { f.el.setPointerCapture(f.id); } catch {} return; }
  touchHold(e, (at) => { moveFrom = f; pickUp(f); moveTo(at.clientX, at.clientY); });
}
// Esc while dragging: it stays where it was
const escMove = (e) => { if (e.key === "Escape" && moving.value) { e.stopPropagation(); e.preventDefault(); moving.value = null; upEv(); quietTillUp(); } };
function pickUp(f) {
  try { f.el.setPointerCapture(f.id); } catch {}
  dragging(true);
  addEventListener("keydown", escMove, true);
  // near the hours' top or bottom edge, they scroll along (faster the nearer), and the event with them
  const step = () => {
    const g = grid.value, x = moveFrom;
    if (!x || !moving.value || !g) { edgeLoop = 0; return; }
    const r = g.getBoundingClientRect(), y = x.last.y, edge = 48;
    const by = y < r.top + edge ? -Math.ceil((r.top + edge - y) / 4) : y > r.bottom - edge ? Math.ceil((y - r.bottom + edge) / 4) : 0;
    if (by) { const was = g.scrollTop; g.scrollTop += by; if (g.scrollTop !== was) moveTo(x.last.x, x.last.y); }
    edgeLoop = requestAnimationFrame(step);
  };
  cancelAnimationFrame(edgeLoop);
  edgeLoop = requestAnimationFrame(step);
}
function moveEv(e) {
  const f = moveFrom;
  if (!f || e.pointerId !== f.id) return;
  if (!moving.value && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 5) return;
  if (!moving.value) pickUp(f);
  moveTo(e.clientX, e.clientY);
}
function moveTo(x, y) {
  const f = moveFrom;
  if (!f) return;
  f.last = { x, y };
  const dy = y - f.y + ((grid.value?.scrollTop ?? 0) - f.top0), by = Math.round((dy / HOUR) * 60 / SNAP) * SNAP, from = minutesOf(f.s);
  if (f.mode === "end") {
    const b = Math.max(from + SNAP, Math.min(1440, from + f.len + by));
    moving.value = { ev: f.ev, d: cols.value[Math.max(0, f.ci)] ?? startOfDay(f.s), a: from, b, end: true };
    return;
  }
  const colEls = [...(grid.value?.querySelectorAll(".wk-col") ?? [])];
  let ci = colEls.findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
  if (ci < 0) ci = moving.value ? cols.value.indexOf(moving.value.d) : f.ci;
  const a = Math.max(0, Math.min(1440 - f.len, from + by));
  moving.value = { ev: f.ev, d: cols.value[Math.max(0, ci)], a, b: a + f.len };
}
// at, end: where it goes; was: where it was (for Undo)
async function putTimes(ev, at2, end2) {
  await sendChange({ src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: ev.rep ? "one" : "all", repeat: "keep",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", allDay: false, at: at2, end: end2 });
}
async function upEv() {
  const x = moving.value, f = moveFrom;
  moveFrom = null; moving.value = null;
  cancelAnimationFrame(edgeLoop); edgeLoop = 0;
  removeEventListener("keydown", escMove, true);
  if (f) dragging(false);
  if (!x || !f) return;
  quietUntil = Date.now() + 350;
  const b = new Date(x.d), t = (m) => new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m).getTime();
  const at2 = t(x.a), end2 = t(x.b), ev = x.ev, was = { at: ev.at, end: ev.end };
  if (at2 === ev.at && end2 === ev.end) return;
  ev.at = at2; ev.end = end2;
  settled.value = ev; setTimeout(() => { if (settled.value === ev) settled.value = null; }, 450);
  try {
    await putTimes(ev, at2, end2);
    reload(); forgetPool();
    const when = `${timeOf(new Date(at2))} – ${timeOf(new Date(end2))}${sameDay(at2, was.at) ? "" : `, ${new Date(at2).toLocaleDateString(undefined, { weekday: "long" })}`}`;
    movedNote(`${x.end ? "Changed" : "Moved"} “${ev.title || "(No title)"}”`, when, () => undoTimes(ev, was));
  } catch (err) {
    Object.assign(ev, was);
    load(); // (with no answer it may have moved all the same: the calendar shows what is there)
    const why = { changed: "It was changed somewhere else. Open it and try again.", login: "The calendar server refused the password.", repeats: "It repeats. Move it in your calendar app for now." }[err.data?.error];
    toast("Couldn't move it", { message: why ?? whyNot(err), level: "warn" });
  }
}
// the event as the server has it now (a change gives it a new mark, which the next change must name), read for Undo
async function fresh(ev) {
  const d = startOfDay(span(ev).s), tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
  try {
    // the same event, at the time it was moved to (one time of a repeating one keeps its own mark)
    const list = ((await call(`calendar/events?from=${addDays(d, -1)}&to=${addDays(d, 2)}&tz=${tz}${doneParam()}&now&wait=4000`)).events ?? []).filter((x) => x.uid === ev.uid && x.src === ev.src);
    return list.find((x) => x.at === ev.at) ?? (list.length === 1 ? list[0] : ev);
  } catch { return ev; }
}
// one note for the last move, with its Undo (a new move takes its place)
let moveNote = null;
function movedNote(title, message, undo) {
  if (moveNote) dismissToast(moveNote);
  moveNote = toast(title, { message, life: 8000, action: { label: "Undo", run: () => { moveNote = null; undo(); } } });
}
async function undoTimes(ev, was) {
  const now = await fresh(ev);
  try { await putTimes(now, was.at, was.end); Object.assign(now, was); reload(); forgetPool(); }
  catch (err) { toast("Couldn't put it back", { message: err.data?.error === "changed" ? "It was changed somewhere else." : whyNot(err), level: "warn" }); }
}
function clickEv(ev) { if (Date.now() >= quietUntil) openEvent(ev); }

// Dragging an event to another day: in the month, and the week's all-day row (whole-day events and Priore tasks).
const movable = (ev) => canShift(ev, sources.value);
async function shift(ev, days, undoing = false) {
  try {
    await shiftEvent(ev, days, sources.value); reload(); forgetPool();
    if (!undoing) movedNote(`Moved “${ev.title || "(No title)"}”`, `To ${new Date(span(ev).s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${ev.task ? " (its due date)" : ""}.`,
      async () => shift(ev.task ? ev : await fresh(ev), -days, true));
  }
  catch (err) { load(); toast("Couldn't move it", { message: err.message, level: "warn" }); }
}
const colAt = (x) => { const i = [...(grid.value?.querySelectorAll(".wk-col") ?? [])].findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; }); return i < 0 ? null : cols.value[i]; };
const adDrag = useDayDrag({
  can: (ev) => movable(ev) || !!ev.task,
  dayAt: (x) => colAt(x),
  drop: (ev, days) => movable(ev) && shift(ev, days),
  // the day planner: a Priore task let go over the hours becomes a block of time for it, there
  timeAt: (x, y, ev) => {
    if (!ev.task || !writable.value.length || !grid.value) return null;
    const g = grid.value.getBoundingClientRect();
    if (y < g.top || y > g.bottom || colAt(x) == null) return null;
    const m = Math.round(((y - g.top + grid.value.scrollTop) / HOUR) * 60 / 15) * 15;
    return Math.max(0, Math.min(1440 - 60, m));
  },
  place: planTask,
  // it lands in the column it was dropped on, in the row it was in
  slotAt: (day, s) => {
    const c = grid.value?.querySelectorAll(".wk-col")[cols.value.indexOf(day)];
    return c ? { left: c.getBoundingClientRect().left + 2, top: s.rect.top } : null;
  },
});
// The day planner: a Priore task dropped on the hours gets an hour of time in your calendar for it (in the calendar
// new events go to), named as the task, with its link in the notes. Priore keeps only a due day, so the task itself
// stays as it is.
async function planTask(ev, day, minute) {
  const into = pickCal(writable.value);
  if (!into) return;
  const b = new Date(day), t = (m) => new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m).getTime();
  const add = eventMaker(), body = { src: into.id, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "Task",
    where: "", notes: ev.link ? `Priore task: ${ev.link}` : "Priore task", allDay: false, repeat: "none", at: t(minute), end: t(minute + 60) };
  const plan = async () => {
    try {
      await add(body);
      reload(); forgetPool();
      toast(`Planned “${ev.title ?? "Task"}”`, { message: `${timeOf(new Date(t(minute)))} on ${new Date(day).toLocaleDateString(undefined, { weekday: "long" })}, in ${into.name}.` });
    } catch (e) {
      load();
      toast("Couldn't plan it", { message: whyNot(e), level: "warn", life: 8000, action: { label: "Try again", run: plan } });
    }
  };
  await plan();
}
// while a task is over the hours: where its hour would go
const planSlot = computed(() => { const x = adDrag.drag.value; return x?.at != null ? { d: x.to, a: x.at, b: x.at + 60 } : null; });
// the drop zone in the all-day row: the columns the event would cover
const adDrop = computed(() => {
  const x = adDrag.drag.value;
  if (!x || x.to === x.from || x.at != null) return null;
  const on = shiftedDays(x.ev, Math.round((x.to - x.from) / 86400_000)).map((d) => cols.value.indexOf(d)).filter((i) => i >= 0);
  return on.length ? { c0: Math.min(...on), c1: Math.max(...on) + 1 } : null;
});
function openBar(ev) { if (!adDrag.quiet()) openEvent(ev); }
const dragText = (x) => { const b = new Date(startOfDay(x.d)), t = (m) => timeOf(new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m)); return `${t(x.a)} – ${t(x.b)}`; };

// ---- The list ----
// Going to a day: read around it if it's beyond what's read, then that day's row at the top.
const listEl2 = ref(null);
let listBusy = false, going = 0, gliding = false;
// The day the list was put on stays at its top, whatever is read, drawn or taken away above it (a slow calendar, a stretch
// more, a day taller than the room kept for it), until the person moves the list themselves. null: they did.
let pin = null, pinned = ""; // pinned: the day's place, the rows' height and the list's own when it was last put there
const listRows = ref(null); // the rows' own box: its size tells of every change of them
// (the browser keeps things in place too as rows come above; held here, it would move the list a second time)
function letGo() { pin = null; listEl2.value?.style.removeProperty("overflow-anchor"); }
const MOVES = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Tab"]);
function listKey(e) { if (win.cview === "agenda" && MOVES.has(e.key) && !e.target.closest?.("input, textarea, select, .cal-panel")) letGo(); }
onMounted(() => addEventListener("keydown", listKey, true));
onBeforeUnmount(() => removeEventListener("keydown", listKey, true));
// Where a day is in the list: its row, or that of the first day after it with something on it
function dayPlace(d) {
  const box = listEl2.value, rows = [...(box?.querySelectorAll(".ca-day[data-day]") ?? [])], row = rows.find((r) => Number(r.dataset.day) >= d) ?? rows.at(-1);
  return row ? row.offsetTop : null; // (the list is its rows' own offsetParent: calendar.css)
}
const sizes = (at) => `${at} ${listEl2.value.scrollHeight} ${listEl2.value.clientHeight}`;
function holdDay() {
  const at = pin === null || gliding ? null : dayPlace(pin);
  if (at === null) return;
  pinned = sizes(at);
  listEl2.value.style.overflowAnchor = "none";
  if (Math.abs(listEl2.value.scrollTop - at) >= 1) listEl2.value.scrollTop = at;
}
const rowsSized = new ResizeObserver(holdDay); // (told before the change is painted, so nothing is seen to move)
watch([listEl2, listRows], (els) => { rowsSized.disconnect(); els.forEach((el) => el && rowsSized.observe(el)); }, { flush: "post" });
onBeforeUnmount(() => rowsSized.disconnect());
// Read, and on screen: a load whose place a newer one took (the days asked changed meanwhile) is done when that one is
async function listRead() { let done = await load(); while (!done) done = await loading; await nextTick(); }
// (opening: the list has just come, and is read from the start)
async function listGo(d, { smooth = true, opening = false } = {}) {
  d = startOfDay(d);
  // while it moves to the day, no reading more at either end (that moved it on, a month arrow then skipped months: R)
  const me = ++going, off = () => { if (me !== going) return true; if (pin !== null) return false; going = 0; listScroll(); return true; };
  pin = d; gliding = false;
  list.top = d; // (at once, so another press while it reads on goes on from here)
  // A day can only come to the top with a screen's worth after it: the list goes on until there is (each stretch has at
  // least its months' own lines, so this ends). Without an answer from the server it goes on by those lines alone, and
  // waits for nothing.
  const room = async () => {
    for (let box; me === going && pin !== null && (box = listEl2.value) && dayPlace(d) !== null && box.scrollHeight - dayPlace(d) < box.clientHeight;) {
      listGrow(false);
      await (state.value === "ok" ? listRead() : nextTick());
    }
  };
  if (opening || d < list.from || d >= list.to) {
    listAround(d);
    if (state.value === "off") { await nextTick(); await room(); }
    await listRead();
  }
  await nextTick();
  if (off()) return;
  const box = listEl2.value;
  if (!box) { going = 0; return; }
  await room();
  if (off()) return;
  const top = dayPlace(d);
  const land = () => { if (me !== going) return; gliding = false; going = 0; holdDay(); listScroll(pin !== null); };
  if (top === null || !smooth || !moves() || Math.abs(top - box.scrollTop) >= 2500) return land(); // (a long way: at once)
  gliding = true;
  box.scrollTo({ top, behavior: "smooth" });
  setTimeout(land, 700);
}
// One stretch more at an end (a longer one while the list is short: few events, a big window); at its most, the far end
// lets go of what is more than a screen away from what's in sight (scrolling on for years stays as light as at first).
// Never of what is nearer: that end would ask for it again at once, and the two would take turns without end.
function listGrow(back) {
  const box = listEl2.value, step = LIST_STEP * (box && box.scrollHeight < 2 * box.clientHeight ? 3 : 1);
  if (back) list.from = addDays(list.from, -step); else list.to = addDays(list.to, step);
  if (!box) return;
  const rows = [...box.querySelectorAll(".ca-day[data-day]")], far = box.clientHeight + 300;
  while (list.to - list.from > LIST_MAX * 86_400_000) {
    const cut = back ? addDays(list.to, -LIST_STEP) : addDays(list.from, LIST_STEP);
    const row = back ? rows.findLast((r) => Number(r.dataset.day) < cut) : rows.find((r) => Number(r.dataset.day) >= cut);
    if (!row) return;
    const y = row.offsetTop - box.scrollTop;
    if (back ? y + row.offsetHeight < box.clientHeight + far : y > -far) return;
    if (back) list.to = cut; else list.from = cut;
  }
}
// Near either end, the list reads more: further back keeps the rows in sight where they are.
async function listMore(back) {
  if (listBusy) return;
  listBusy = true;
  const box = listEl2.value, anchor = [...box.querySelectorAll(".ca-day[data-day]")].find((r) => r.offsetTop >= box.scrollTop) ?? null;
  const was = anchor ? anchor.offsetTop - box.scrollTop : 0, st0 = box.scrollTop;
  listGrow(back);
  // (kept in place unless something else moved the list meanwhile, or holds it: going to a day)
  try { await listRead(); if (pin === null && anchor?.isConnected && box.scrollTop === st0) box.scrollTop = anchor.offsetTop - was; }
  finally { listBusy = false; }
  nextTick(listFill); // (and on, until there is a screen's worth below)
}
function listScroll(settled = false) {
  const box = listEl2.value;
  if (!box || (going && settled !== true)) return;
  // moved while everything else stayed as it was: by the person, some way that no key or finger tells of (a screen reader, find
  // in page). (A day with too little after it to reach the top is held at the list's end)
  const at = pin === null ? null : dayPlace(pin);
  if (at !== null && sizes(at) === pinned && Math.abs(box.scrollTop - Math.min(at, box.scrollHeight - box.clientHeight)) > 2) letGo();
  const top = box.scrollTop;
  const rows = [...box.querySelectorAll(".ca-day[data-day]")];
  const first = rows.find((r) => r.offsetTop + r.offsetHeight > top + 12);
  // (gone to a day, that day stays the month shown: the arrows go on from there)
  if (first && settled !== true && pin === null) list.top = Number(first.dataset.day);
  const t = rows.find((r) => Number(r.dataset.day) === today.value);
  listTodayInSight.value = !!t && t.offsetTop + t.offsetHeight > top && t.offsetTop < top + box.clientHeight;
  if (box.scrollTop < 300) listMore(true);
  else if (box.scrollTop + box.clientHeight > box.scrollHeight - 300) listMore(false);
}
// Opening the list: today at the top.
watch(() => win.cview, (v) => { if (v === "agenda") listGo(today.value, { smooth: false, opening: true }); else letGo(); });
onMounted(() => { if (win.cview === "agenda") listGo(today.value, { smooth: false, opening: true }); });
// every loaded day's events, found once each time the events change (audit 2026-12-19: each day filtered them all)
const byDay = computed(() => dayMap(events.value));
const onThe = (d) => byDay.value.get(startOfDay(d)) ?? [];
const agenda = computed(() => {
  const out = [];
  // a month with nothing in it still has its line (R: with only Birthdays on, the list was too short to scroll and the
  // month arrows had nowhere to go); it goes as soon as the month has a day of its own
  let month = -1, empty = null;
  for (let d = range.value[0]; d < range.value[1]; d = addDays(d, 1)) {
    const m = new Date(d).getMonth();
    if (m !== month) { month = m; empty = { d, list: [], none: true }; out.push(empty); }
    // A long event shows on every day it covers, like Month and Week do ("Day 2 of 3" after its first day).
    const evs = onThe(d);
    if (evs.length || d === today.value) {
      if (empty) { out.splice(out.indexOf(empty), 1); empty = null; }
      out.push({ d, list: evs, places: evs.filter((e) => e.place || e.where).length });
    }
  }
  return out;
});
// A list too short to scroll (few calendars on) reads on until it can, so scrolling always works (R)
function listFill() {
  const box = listEl2.value;
  if (win.cview === "agenda" && box && state.value === "ok" && box.scrollHeight - box.clientHeight - box.scrollTop < box.clientHeight) listMore(false);
}
watch(agenda, () => nextTick(listFill));
const longText = (e, d) => { const [n, of] = dayOfSpan(e, d); return of > 1 ? `Day ${n} of ${of}` : "All day"; };
// how many things a day holds, for the count beside each day in every view
const dayCount = (d) => onThe(d).length;
const countText = (n) => (n ? `${n} item${n > 1 ? "s" : ""}` : "Nothing");
const dayName = (d) => d === today.value ? "Today" : d === addDays(today.value, 1) ? "Tomorrow" : new Date(d).toLocaleDateString(undefined, { weekday: "long" });

// ---- Search: every calendar, half a year back and a year ahead ----
const searching = ref(false);
const sq = ref("");
const sqEl = ref(null);
const pool = ref(null); // the events searched (read once when the search opens, again after a change)
const poolState = ref(""); // "" | wait | off
let poolAsk = 0;
async function loadPool() {
  const n = ++poolAsk, from = addDays(today.value, -183), to = addDays(today.value, 366);
  poolState.value = "wait";
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
  try {
    // The server reads at most 120 days per ask, so the year and a half is asked for in pieces.
    const rs = await Promise.all(rangePieces(from, to).map(([a, b]) => call(`calendar/events?from=${a}&to=${b}&tz=${tz}${doneParam()}&wait=6000`)));
    if (n === poolAsk) { pool.value = joinPieces(rs.map((r) => r.events)); poolState.value = ""; }
  } catch { if (n === poolAsk) poolState.value = "off"; }
}
function forgetPool() { pool.value = null; if (searching.value) loadPool(); }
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
function openSearch() {
  placeSearch();
  searching.value = true;
  nextTick(() => { sqEl.value?.focus(); sqEl.value?.select(); });
  if (!pool.value && poolState.value !== "wait") loadPool();
}
// Focus stays on the arrow or Today that ended the search, if it is still there; otherwise it goes to the calendar.
function closeSearch() {
  const from = document.activeElement?.closest?.(".cal-prev, .cal-next, .cal-today");
  searching.value = false; sq.value = "";
  nextTick(() => {
    const stays = from && root.value?.contains(from) && getComputedStyle(from).visibility !== "hidden";
    (stays ? from : root.value)?.focus({ preventScroll: true });
  });
}
const found = computed(() => searchEvents(pool.value ?? [], sq.value, now.value));
const foundCount = computed(() => found.value.next.length + found.value.past.length);
const LIMIT = 150;
const foundGroups = computed(() => [
  { id: "next", label: "Coming up", list: found.value.next.slice(0, LIMIT) },
  { id: "past", label: "Earlier", list: found.value.past.slice(0, LIMIT) },
].filter((g) => g.list.length));
const foundDate = (e) => new Date(span(e).s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: new Date(span(e).s).getFullYear() === new Date(now.value).getFullYear() ? undefined : "numeric" });
function openFound(e) { at.value = startOfDay(span(e).s); openEvent(e); }
// ↓ from the search box goes to the results, ↑ and ↓ walk them; Enter in the box opens the first one.
const foundEl = ref(null);
function walkFound(e, by) {
  const list = [...(foundEl.value?.querySelectorAll(".ca-ev") ?? [])];
  if (!list.length) return;
  const i = list.indexOf(document.activeElement);
  e.preventDefault();
  if (i + by < 0) { sqEl.value?.focus(); return; }
  list[Math.min(list.length - 1, i + by)]?.focus();
}
function searchEnter() { const e = found.value.next[0] ?? found.value.past[0]; if (e) openFound(e); }

// ---- Keys: ← → (or K J) move, T today, M W D A views, N new, / search, R refresh, E change, Esc closes ----
const root = ref(null);
// Keys work while focus is anywhere in this app's window (its title bar included), or nowhere in particular.
function onKey(e) {
  if (!forApp(root.value, e)) return;
  const k = e.key.toLowerCase();
  if (k === "escape") {
    if (drag.value) { dragFrom = null; drag.value = null; quietTillUp(); } // (an event being moved: escMove)
    else if (panel.value) done(false);
    else if (sideOpen.value) sideOpen.value = false;
    else if (searching.value) closeSearch();
    else return;
  }
  else if (panel.value) { if (k === "e" && panel.value.mode === "show" && panelEl.value?.canEdit) panelEl.value.startEdit(); else return; }
  else if (searching.value && (k === "arrowdown" || k === "arrowup")) walkFound(e, k === "arrowdown" ? 1 : -1);
  else if (k === "/") openSearch();
  else if (k === "arrowleft" || k === "k") step(-1);
  else if (k === "arrowright" || k === "j") step(1);
  else if (k === "t") goToday();
  else if (k === "n") newEvent();
  else if (k === "r") refreshAsked();
  else if (VIEWS.some((v) => v.key === k)) { win.cview = VIEWS.find((v) => v.key === k).id; if (searching.value) closeSearch(); }
  else return;
  e.preventDefault();
}
const sideOpen = ref(false); // on a narrow window the calendars list opens over the view
watch(sideOpen, (o) => { if (o) { mini.value = at.value; miniSel.value = miniPicked(); } }); // (the small month catches up)

// Back (the phone's button or gesture, the browser's, the mouse's back button) works like an app's: it first closes
// what is open (an event, the calendars list over the view, the search), then goes back through the views and the
// months, weeks or days you were on. Picking another day inside the month on screen isn't a step.
useBack(() => !!panel.value, () => done(false));
useBack(() => sideOpen.value, () => (sideOpen.value = false));
useBack(() => small.value && dayShown.value && win.cview === "month", () => closeDay());
// A swipe toward the edge closes the side on a narrow window; it follows the finger until then.
const sideEl = ref(null);
// (there it is a window like the others: the keyboard goes into it, stays in it, and back to what opened it)
useFocusBack(sideEl, sideOpen);
watch(sideOpen, (o) => o && nextTick(() => sideEl.value?.focus({ preventScroll: true })));
const sideSwipe = (() => {
  let from = null;
  const dir = () => (document.documentElement.dir === "rtl" ? -1 : 1);
  const el = () => sideEl.value;
  return {
    start(e) { from = narrow.value && sideOpen.value && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false } : null; },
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
      if (was && dx < -60) sideOpen.value = false;
    },
  };
})();
useBack(() => searching.value, () => closeSearch());
useBackTrail(() => `${win.cview}|${+range.value[0]}`, () => ({ view: win.cview, at: at.value }), (was) => { win.cview = was.view; at.value = was.at; }, { low: true });
// On a wide window the side (the small month and the calendars) is a column that can be shut; shut at first. Each
// Calendar keeps its own: the app's window (a new window starts as the app was last left, on this device), and each
// whole-calendar widget (kept with the widget). The same button opens it over the view on a narrow window.
const SIDE = "calendar:cal-side";
win.cside ??= kept(SIDE) !== "0";
// On a phone held sideways it starts shut, each time, so the calendar has the width; how it was left upright is kept.
const lowSide = ref(false);
watch(low, () => (lowSide.value = false));
const sideShown = computed({ get: () => (low.value ? lowSide.value : !!win.cside), set: (v) => { if (low.value) { lowSide.value = v; return; } win.cside = v; keep(SIDE, v ? "1" : "0"); } });
const narrow = ref(false);
// a month too narrow to show its events' names (the same width as MonthGrid's thin bars, calendar.css)
let viewRo;
onMounted(() => {
  viewRo = new ResizeObserver((list) => list.forEach((e) => (e.target === root.value ? (smallCal.value = e.contentRect.width <= 560) : (small.value = e.contentRect.width <= 560))));
  viewRo.observe(viewEl.value); viewRo.observe(root.value);
});
onBeforeUnmount(() => viewRo?.disconnect());
// "New event" in the desktop app's icon menu (src/core/tray.js)
const fromTray = () => newEvent();
onMounted(() => addEventListener("calendar:new-event", fromTray));
onBeforeUnmount(() => removeEventListener("calendar:new-event", fromTray));
// the week review (WeekReview.vue), opened from the sidebar
const weekReviewEl = ref(null);
// the week in view: the days' first in Week and Day view; in Month view today's week when this is today's month,
// else the month's first week; in List the day it's at
function reviewWeek() {
  const v = win.cview, a = at.value, t = new Date(), m = new Date(a);
  const day = v === "week" || v === "day" ? cols.value[0] ?? a
    : v === "month" ? (m.getFullYear() === t.getFullYear() && m.getMonth() === t.getMonth() ? Date.now() : new Date(m.getFullYear(), m.getMonth(), 1).getTime())
    : a;
  weekReviewEl.value?.show(day);
}
const atDay = computed(() => startOfDay(at.value));
// a finger's sideways swipe over the view: the next or the last month, days, day or stretch of the list (not when it
// starts on an event that may be dragged; the list's events can't be, so a swipe can start on them)
let swipe = null;
function swipeStart(e) {
  if (e.touches.length !== 1 || searching.value || e.target.closest?.(".wk-ev, .mg-ev, .cal-daylist, button:not(.mg-day *, .ca-ev)")) { swipe = null; return; }
  swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}
// (a finger that picked up an event is moving it: not swiping, not pulling)
const holding = () => document.documentElement.classList.contains("cal-dragging");
function swipeEnd(e) {
  if (!swipe) return;
  if (holding()) { swipe = null; return; }
  const t = e.changedTouches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  swipe = null;
  // (a drag down on the smaller month, a day's list under it, is monthSwipe's: the list closes as the finger goes)
  if (dy > 0 && dy > Math.abs(dx) && small.value && dayShown.value && win.cview === "month") return;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const rtl = document.documentElement.dir === "rtl";
  step((dx < 0) !== rtl ? 1 : -1);
}
// Pull to refresh (touch): a finger's pull down over the app (its top bar, or the view where it can't scroll up any
// further) draws the whole app down after it, bar, views and calendar as one, and the refresh icon fades in in the room
// it leaves at the top, turning as it comes. Let go far enough and the app springs back up while the icon comes to rest
// over the top of the calendar and spins until every calendar is in again (refresh, above); short of that, it all goes
// back. Not on the smaller month while a day's list is under it: there, a swipe down closes the list.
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
  if (small.value && dayShown.value && win.cview === "month" && !e.target.closest?.(".cal-bar, .mg-head")) return;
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
    pull.on = true; pull.low = 0; swipe = null;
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

// The mouse wheel or a touchpad over the month goes to the next or last month; a sideways swipe on a touchpad does the
// same in the month, week and day. Small turns add up to one step, and one flick (its tail included) is one step.
// Over the day list the wheel scrolls it; as a desktop widget the wheel stays the page's.
let wheelSum = 0, wheelAt = 0, wheelStepAt = 0, wheelTail = false;
function wheel(e) {
  if (e.ctrlKey || searching.value || win.cview === "agenda") return;
  const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
  // (up and down on the page of weeks scrolls it, a week at a time with the snap; sideways still goes a month)
  if (!sideways && (win.cview !== "month" || contMonth.value || e.target.closest?.(".cal-daylist"))) return;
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
// The day list's caption: "Today · Thursday 10 December" (the date always, so the day is never in doubt).
const dayCaption = (d) => { const s = new Date(d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }); return d === today.value ? `Today · ${s}` : d === addDays(today.value, 1) ? `Tomorrow · ${s}` : s; };
const dayTitle = (d) => (d === today.value ? "Today" : d === addDays(today.value, 1) ? "Tomorrow" : new Date(d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }));
let sideRo;
onMounted(() => { sideRo = new ResizeObserver(([e]) => (narrow.value = e.contentRect.width <= 860)); sideRo.observe(root.value); });
onBeforeUnmount(() => sideRo?.disconnect());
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
watch([() => win.cview, searching], showView, { flush: "post" });
watch(small, fitBar, { flush: "post" });
const sideOn = computed(() => (narrow.value ? sideOpen.value : sideShown.value));
function toggleSide() { if (narrow.value) sideOpen.value = !sideOpen.value; else sideShown.value = !sideShown.value; }

onMounted(() => { root.value?.focus({ preventScroll: true }); scrollToNow(); document.addEventListener("keydown", onKey); });
onBeforeUnmount(() => { document.removeEventListener("keydown", onKey); });
</script>

<template>
  <div ref="root" class="cal" :class="{ 'has-panel': panel, 'side-shut': !sideShown }" tabindex="-1">
    <!-- pull to refresh: the icon in the room above the app as it comes down, then over the calendar's top (pullStyle) -->
    <div ref="pullEl" class="cal-pull" :class="{ spin: pull.held }" :style="pullStyle" aria-hidden="true"><Icon name="refresh" :size="18" /></div>
    <!-- the side runs the window's whole height beside the top bar and the view (a drawer over them on narrow
         windows); the bar and the view are its neighbour -->
    <aside ref="sideEl" class="cal-side" :class="{ open: sideOpen }" tabindex="-1" @keydown.tab="sideOpen && keepTab($event)" @touchstart.passive="sideSwipe.start" @touchmove.passive="sideSwipe.move" @touchend="sideSwipe.end" @touchcancel="sideSwipe.end">
      <div v-if="narrow" class="cal-side-top">
        <b>Calendar</b>
        <button class="ib sm" aria-label="Close the sidebar" @click="sideOpen = false"><Icon name="close" :size="18" /></button>
      </div>
      <!-- only this part scrolls: the update bar and the row with Settings stay at the bottom (R) -->
      <div class="cal-side-list">
      <div class="cal-minibox">
        <div class="cal-minihead">
          <button class="ib sm" aria-label="Month before" @click="mini = addMonths(mini, -1)"><Icon name="chevronl" :size="16" /></button>
          <b aria-live="polite">{{ miniTitle }}</b>
          <button class="ib sm" aria-label="Month after" @click="mini = addMonths(mini, 1)"><Icon name="chevron" :size="16" /></button>
        </div>
        <MonthGrid ref="miniEl" class="cal-mini" :month="mini" :events="events" :selected="miniSel" compact @pick="pickMini" @move="pickDay" />
      </div>
      <section ref="listEl" class="cal-list" aria-labelledby="cal-yours">
        <div class="cal-list-head">
          <h3 id="cal-yours">Calendars</h3>
          <input v-if="sources?.length" type="checkbox" class="switch sm" :checked="!off.all" aria-label="Show all calendars" data-tip="All calendars" @change="toggleAll" />
        </div>
        <p v-if="!sources" class="w-loading"><i class="sk" /><i class="sk" /></p>
        <template v-for="{ s, slot, lifted, head, key, kind } in srcRows" :key="slot ? 'slot' : head ? key : s.id">
          <div v-if="head" class="cal-group" :class="{ muted: off.all }">
            <h4>{{ head }}</h4>
            <input v-if="kind" type="checkbox" class="switch sm" :checked="!off.kinds.includes(kind)" :aria-label="`Show ${head}`" @change="toggleKind(kind)" />
          </div>
          <div v-else-if="slot" class="cal-slot" data-list-slot aria-hidden="true"></div>
          <template v-else>
          <div class="cal-src" :data-id="s.id" :class="{ off: s.hidden, muted: mutedSrc(s), lifted }" title="Drag to change the order" @pointerdown="srcDrag.down(s.id, $event)" @click.capture="noToggle">
            <label>
              <input type="checkbox" :checked="!s.hidden" @change="toggleSource(s)" :style="{ '--c': colorOf(s.color) }" />
              <span dir="auto">{{ s.name }}</span>
            </label>
            <i v-if="!s.hidden && !mutedSrc(s) && pending.includes(s.id)" class="cal-spin" role="img" :aria-label="`${s.name} is loading`"></i>
            <button v-else-if="failedOf(s)" class="ib cal-warn" :aria-expanded="why === s.id" :aria-controls="`cal-why-${s.id}`"
              :aria-label="`${s.name}: ${problemText(failedOf(s), s).title}. Show why`" :data-tip="problemText(failedOf(s), s).title"
              @click="why = why === s.id ? null : s.id"><Icon name="info" :size="15" /></button>
          </div>
          <div v-if="why === s.id && failedOf(s)" :id="`cal-why-${s.id}`" class="cal-why" role="note">
            <b>{{ problemText(failedOf(s), s).title }}</b>
            <p>{{ problemText(failedOf(s), s).fix }}</p>
            <button class="btn ghost sm" @click="manage">Change calendars</button>
          </div>
          </template>
        </template>
        <button class="btn ghost sm" @click="manage"><Icon name="plus" :size="15" />Add or change calendars</button>
        <button v-if="sources?.length" class="btn ghost sm cal-side-refresh" :class="{ spin: refreshing }" :aria-busy="refreshing" @click="refreshAsked"><Icon name="refresh" :size="15" />{{ refreshing ? "Refreshing all calendars…" : "Refresh all calendars" }}</button>
      </section>
      </div>
      <UpdateNotice @settings="narrow && (sideOpen = false); emit('settings', 'about')" />
      <div class="cal-side-foot">
        <button class="ib sm cal-appset" aria-label="Settings" data-tip="Settings (Ctrl+,)" @click="narrow && (sideOpen = false); emit('settings')"><Icon name="settings" :size="17" /></button>
        <!-- light, dark, like the device, or by the clock (its hours set in Settings › Appearance) -->
        <div class="seg cal-mode" role="group" aria-label="Light or dark">
          <button v-for="m in MODES" :key="m[0]" :class="{ on: theme.mode === m[0] }" :aria-pressed="theme.mode === m[0]" :aria-label="m[1]" :data-tip="m[1]" @click="theme.mode = m[0]"><Icon :name="m[2]" :size="16" /></button>
        </div>
      </div>
    </aside>
    <Transition name="fade"><div v-if="sideOpen" class="cal-scrim side-scrim" @click="sideOpen = false" @touchmove.prevent></div></Transition>
    <div class="cal-body">
    <header ref="barEl" class="cal-bar" :class="{ two: barTwo }" :style="appShift" @touchstart.passive="pullStart" @touchmove="pullMove" @touchend="pullEnd" @touchcancel="pullEnd">
      <button class="ib sm cal-sidebtn" :class="{ on: sideOn, warn: failed.length > 0 }" :aria-label="sideOn ? 'Hide the sidebar' : 'Show the sidebar'" :data-tip="sideOn ? 'Hide the sidebar' : 'Show the sidebar'" :aria-expanded="sideOn" @click="toggleSide"><Icon name="sidebar" :size="18" /></button>
      <!-- the week review, in every view: right after the sidebar's button (R) -->
      <button v-if="sources?.length" class="ib sm cal-wrev" :class="{ new: !!weekReviewEl?.note }" :aria-label="weekReviewEl?.note ? `${weekReviewEl.note}. Review this week` : 'Review this week'" :data-tip="weekReviewEl?.note || 'Week review'" @click="reviewWeek"><Icon name="plan" :size="17" /></button>
      <button class="btn plain sm cal-today" :class="{ here: atToday }" aria-label="Today" data-tip="Shortcut: T" @click="goToday"><span>Today</span><Icon name="calendar" :size="17" /></button>
      <button class="ib sm cal-prev" aria-label="Back" data-tip="←" @click="step(-1)"><Icon name="chevronl" :size="18" /></button>
      <!-- the period stays while searching: a wide bar puts the search box in its place (CSS), a narrow one in the
           search button's place on the second line -->
      <h2 ref="titleEl" class="cal-title" aria-live="polite"><button ref="titleBtn" type="button" aria-haspopup="dialog" :aria-expanded="picking" data-tip="Go to a date" @click="picking = !picking"><span class="sr-only">{{ title }}</span><span class="cal-name" :class="{ stack: fitNow.f > 1 }" :style="{ '--name-k': fitNow.k }" aria-hidden="true">{{ nameNow(fitNow.f) }}</span>
        <!-- every name of this view, unseen: the title is as wide as the longest, so the arrows beside it stay put from page to page -->
        <span v-for="(x, y) in fit" :key="y" class="cal-name-view" :class="{ stack: x.f > 1 }" :style="{ '--name-k': x.k }" aria-hidden="true"><template v-for="t in viewNames[y][x.f]" :key="t">{{ t }}<br /></template></span>
        <!-- hidden copies, measured by fitBar: this view's names in each form, and every view's at one line's size -->
        <span class="cal-names" aria-hidden="true"><span v-for="(names, i) in viewNames.flat()" :key="i" class="cal-name-form" :class="{ stack: i % 4 > 1 }"><template v-for="t in names" :key="t">{{ t }}<br /></template></span><span ref="allEl" class="cal-name-one" :class="{ stack: low }"><template v-for="t in allNames" :key="t">{{ t }}<br /></template></span></span></button></h2>
      <button class="ib sm cal-next" aria-label="Forward" data-tip="→" @click="step(1)"><Icon name="chevron" :size="18" /></button>
      <button class="ib sm cal-find" :class="{ under: searching }" :tabindex="searching ? -1 : 0" aria-label="Search your events" data-tip="Search (/)" @click="openSearch"><Icon name="search" :size="17" /></button>
      <Transition name="q">
      <label v-if="searching" class="cal-q">
        <Icon name="search" :size="16" />
        <input ref="sqEl" v-model="sq" type="search" placeholder="Search your events" aria-label="Search your events" autocomplete="off" dir="auto"
          @keydown.esc.stop.prevent="sq ? (sq = '') : closeSearch()" @keydown.down="walkFound($event, 1)" @keydown.enter.prevent="searchEnter" />
        <button class="ib sm" type="button" aria-label="Close search" data-tip="Shortcut: Esc" @click="closeSearch"><Icon name="close" :size="15" /></button>
      </label>
      </Transition>
      <button v-if="sources?.length" class="ib sm cal-refresh" :class="{ spin: refreshing }" :aria-busy="refreshing" aria-label="Refresh all calendars" :data-tip="refreshing ? 'Refreshing all calendars…' : 'Refresh all calendars and look for updates (R)'" @click="refreshAsked"><Icon name="refresh" :size="17" /></button>
      <button class="ib sm cal-cals" aria-label="Your calendars: add and manage them" data-tip="Calendars" @click="manage"><Icon name="calendarplus" :size="17" /></button>
      <button ref="quickEl" class="ib sm cal-quick" :class="{ on: quickOpen }" aria-label="Quick settings" aria-haspopup="dialog" :aria-expanded="quickOpen" data-tip="Quick settings" @click="quickOpen = !quickOpen"><Icon name="sliders" :size="17" /></button>
      <button class="ib sm cal-set" aria-label="Settings" data-tip="Settings (Ctrl+,)" @click="emit('settings')"><Icon name="settings" :size="17" /></button>
      <i class="cal-break" aria-hidden="true"></i><!-- the second line starts here (two lines only: calendar.css) -->
      <nav ref="viewsEl" class="seg cal-views" role="tablist" aria-label="View">
        <button v-for="v in VIEWS" :key="v.id" role="tab" :class="{ on: !searching && win.cview === v.id }" :aria-selected="!searching && win.cview === v.id" :data-tip="v.key.toUpperCase()" :data-label="label(v)" @click="win.cview = v.id; searching && closeSearch()">{{ label(v) }}</button>
      </nav>
      <button class="btn filled sm cal-new" aria-label="New event" :data-tip="desktopApp ? 'Shortcut: N or Ctrl+N (Ctrl+Alt+N from any app)' : 'Shortcut: N'" @click="newEvent()"><Icon name="plus" :size="16" /><span>New event</span></button>
    </header>
    <!-- a newer Calendar, the sidebar shut: a bar along the bottom (in the sidebar, above Settings, when it's open) -->
    <UpdateNotice v-if="narrow ? !sideOpen : !sideShown" bar @settings="emit('settings', 'about')" />
    <WeekReview v-if="sources?.length" ref="weekReviewEl" @week="(d) => { at = d; win.cview = 'week'; }" @open="openFound" />
    <Teleport to="body"><Transition name="pp" :duration="{ enter: 220, leave: 150 }"><PeriodPicker v-if="picking" :at="at" :anchor="titleEl" @go="pickDay" @close="closePicker" /></Transition></Teleport>
    <Teleport to="body"><Transition name="pp" :duration="{ enter: 220, leave: 150 }"><QuickSettings v-if="quickOpen" :anchor="quickEl" @close="quickOpen = false" @settings="quickOpen = false; quickEl.focus(); emit('settings')" /></Transition></Teleport>

    <main class="cal-main" :style="appShift">

      <section ref="viewEl" class="cal-view" :class="['v-' + win.cview, { small }]"
        @touchstart.passive="swipeStart($event); pullStart($event); $event.target.closest('.mg-head') || monthSwipe.onStart($event)" @touchmove="pullMove($event); holding() || monthSwipe.onMove($event)" @touchend="swipeEnd($event); pullEnd(); monthSwipe.onEnd()" @touchcancel="pullEnd(); monthSwipe.onEnd()" @wheel="wheel">
        <p v-if="state === 'off' && savedCopy" class="cal-note bad"><Icon name="server" :size="16" /><template v-if="pastSaved">Can't reach your calendar server. This device keeps a copy of last month to next month only.</template><template v-else>Can't reach your calendar server. Showing the copy saved on this device {{ savedWhen }}. You can make changes once it's back.</template><button class="btn ghost sm cal-note-btn" :disabled="retrying" @click="retryNow">{{ retrying ? "Trying…" : "Try again" }}</button></p>
        <p v-else-if="state === 'off'" class="cal-note bad"><Icon name="server" :size="16" />Can't reach the calendar server, so your calendars can't load.<button class="btn ghost sm cal-note-btn" :disabled="retrying" @click="retryNow">{{ retrying ? "Trying…" : "Try again" }}</button></p>
        <p v-else-if="failed.length && failKey !== hidFail" class="cal-note has-x"><Icon name="info" :size="16" class="cal-warn" />
          <span>{{ failedText(failed) }}</span>
          <button class="btn ghost sm" @click="showWhy">See why</button>
          <button class="ib sm cal-note-x" aria-label="Hide this note" data-tip="Hide" @click="hidFail = failKey"><Icon name="close" :size="16" /></button></p>
        <div v-if="sources && !sources.length && state === 'ok'" class="cal-first">
          <Icon name="calendar" :size="28" />
          <h3>Add your first calendar</h3>
          <p>From a CalDAV calendar server, a holiday list, Priore, or any calendar link.</p>
          <button class="btn filled" @click="manage">Add a calendar</button>
        </div>

        <div v-else-if="searching" ref="foundEl" class="cal-agenda cal-found" aria-live="polite">
          <p v-if="poolState === 'off'" class="cal-quiet">Can't reach the calendar server to search.</p>
          <p v-else-if="!sq.trim()" class="cal-quiet">Type a name, a place or a word from the notes. It looks half a year back and a year ahead.</p>
          <p v-else-if="poolState === 'wait' && !pool" class="cal-quiet w-loading"><i class="sk" /><i class="sk" /><i class="sk" /></p>
          <p v-else-if="!foundCount" class="cal-quiet">Nothing matches “{{ sq.trim() }}”.</p>
          <template v-else>
            <p class="cal-count">{{ foundCount }} {{ foundCount === 1 ? "event" : "events" }}<template v-if="poolState === 'wait'"> · still reading</template></p>
            <section v-for="g in foundGroups" :key="g.id" class="cf-group">
              <h4>{{ g.label }}</h4>
              <div class="ca-list">
                <button v-for="(e, i) in g.list" :key="i" class="ca-ev cf-ev" :style="{ '--c': colorOf(e.color) }" @click="openFound(e)">
                  <span class="ca-t"><b>{{ foundDate(e) }}</b>{{ isLong(e) ? (e.task ? "Due" : "All day") : timeOf(span(e).s) }}</span>
                  <span class="ca-n"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="14" />{{ e.title || "(No title)" }}</b><PriorePlace v-if="e.place" :place="e.place" /><small v-else-if="e.where" dir="auto">{{ e.where }}</small></span>
                </button>
              </div>
            </section>
          </template>
        </div>

        <MonthGrid v-else-if="win.cview === 'month'" ref="monthRef" :key="contMonth ? 'page' : 'months'" :scroll="contMonth" @view="monthInView" @range="(r) => (monthNear = r)" :month="at" :events="events" :selected="monthPicked" :rows="4" :no-more="small && dayShown" :held="small && !!panel" :class="{ 'w-loading': state === 'wait', named: small && (!dayShown || contMonth), 'day-open': small && dayShown }" :can-move="movable" @add="(d) => newEvent(d)" @pick="(d) => (small ? pickSmall(d) : openDay(d))" @move="pickDay" @open="openEvent" @shift="shift" @more="(d) => (small ? pickSmall(d) : openDay(d))" />

        <div v-else-if="win.cview === 'week' || win.cview === 'day'" class="cal-week" :class="{ z2: zone2 }" :style="{ '--cols': cols.length, '--hour': HOUR + 'px' }">
          <div class="wk-heads">
            <span class="wk-gut"><template v-if="zone2"><small class="wk-z2">{{ zoneShort(zone2, cols[0]) }}</small><small>{{ zoneShort(here, cols[0]) }}</small></template></span>
            <button v-for="d in cols" :key="d" class="wk-head" :class="{ today: d === today }" @click="openDay(d)">
              <small>{{ new Date(d).toLocaleDateString(undefined, { weekday: 'short' }) }}</small><b>{{ new Date(d).getDate() }}</b>
              <em v-if="hebrewDays" class="wk-heb" :lang="hebrewDays"><span class="wk-heb-l">{{ hebrewDate(d, hebrewDays) }}</span><span class="wk-heb-s" aria-hidden="true">{{ hebrewDate(d, hebrewDays, true) }}</span></em>
              <em class="day-cnt" :class="{ none: !dayCount(d) }">{{ countText(dayCount(d)) }}</em>
            </button>
          </div>
          <div class="wk-allday">
            <span class="wk-gut">All day</span>
            <div class="wk-adbars">
              <div v-if="adDrop" class="wk-drop" :style="{ gridColumn: `${adDrop.c0 + 1} / ${adDrop.c1 + 1}` }" aria-hidden="true"></div>
              <button v-for="(b, i) in allDay" :key="i" class="mg-ev long" :class="{ task: b.ev.task, done: b.ev.task && b.ev.done, past: dimmed(span(b.ev).e), cont: b.cont, goes: b.goes, lifted: adDrag.drag.value?.ev === b.ev, movable: movable(b.ev) }" :style="{ '--c': colorOf(b.ev.color), gridColumn: `${b.c0 + 1} / ${b.c1 + 1}`, gridRow: b.lane + 1 }"
                @click="openBar(b.ev)" @pointerdown="adDrag.down(b.ev, colAt($event.clientX) ?? cols[b.c0], $event)" @pointermove="adDrag.move" @pointerup="adDrag.up" @pointercancel="adDrag.cancel"><b dir="auto"><PrioreMark v-if="isPrioreEvent(b.ev)" :size="12" />{{ b.ev.title || "(No title)" }}</b></button>
            </div>
          </div>
          <div ref="grid" class="wk-grid">
            <div class="wk-hours" :class="{ two: zone2 }" aria-hidden="true"><span v-for="h in hours" :key="h"><i v-if="zone2 && h" class="wk-z2">{{ timeIn(zone2, new Date(cols[0]).setHours(h, 0, 0, 0)) }}</i>{{ hourLabel(h).n }}<small v-if="hourLabel(h).p">{{ hourLabel(h).p }}</small></span></div>
            <div v-for="d in cols" :key="d" class="wk-col" :class="{ today: d === today, dragging: drag?.d === d }" @click="clickCol(d, $event)"
              @pointerdown="downCol(d, $event)" @pointermove="moveCol" @pointerup="upCol" @pointercancel="upCol">
              <button v-for="(it, i) in timed(d)" :key="i" class="wk-ev" :class="{ done: it.ev.task && it.ev.done, past: dimmed(span(it.ev).e), short: it.height < 50, movable: canMove(it.ev), lifted: moving?.ev === it.ev, settle: settled === it.ev }" :aria-label="`${it.ev.title || '(No title)'}, ${timeOn(it.ev, d)}`" :style="{ '--c': colorOf(it.ev.color), top: it.top * HOUR / 60 + 'px', height: it.height * HOUR / 60 - 2 + 'px', left: `calc(${it.col} * 100% / ${it.cols})`, width: `calc(100% / ${it.cols} - 4px)` }"
                @click="clickEv(it.ev)" @pointerdown="downEv(it.ev, $event)" @pointermove="moveEv" @pointerup="upEv" @pointercancel="upEv">
                <b dir="auto"><PrioreMark v-if="isPrioreEvent(it.ev)" :size="12" />{{ it.ev.title || "(No title)" }}</b><small v-if="it.height >= 50">{{ timeOn(it.ev, d) }}<template v-if="it.ev.where"> · {{ it.ev.where }}</template></small>
                <!-- its bottom edge: drag to change when it ends -->
                <i v-if="canMove(it.ev) && it.height >= 25" class="wk-end" aria-hidden="true" @pointerdown="downEv(it.ev, $event, 'end')"></i>
              </button>
              <i v-if="d === today" class="wk-now" :style="{ top: nowTop + 'px' }" aria-hidden="true"></i>
              <div v-if="moving?.d === d" class="wk-ghost moving" :style="{ top: 0, translate: `0 ${moving.a * HOUR / 60}px`, height: (moving.b - moving.a) * HOUR / 60 - 2 + 'px', '--c': colorOf(moving.ev.color) }" aria-hidden="true"><b dir="auto">{{ moving.ev.title || "(No title)" }}</b><small>{{ dragText(moving) }}</small></div>
              <div v-if="planSlot?.d === d" class="wk-ghost plan" :style="{ top: planSlot.a * HOUR / 60 + 'px', height: HOUR - 2 + 'px' }" aria-hidden="true"><small>{{ dragText(planSlot) }}</small></div>
              <div v-if="drag?.d === d" class="wk-ghost" :style="{ top: drag.a * HOUR / 60 + 'px', height: (drag.b - drag.a) * HOUR / 60 - 2 + 'px' }" aria-hidden="true"><small>{{ dragText(drag) }}</small></div>
            </div>
          </div>
        </div>

        <div v-else ref="listEl2" class="cal-agenda" @scroll.passive="listScroll" @wheel.passive="letGo" @touchmove.passive="letGo" @pointerdown="letGo">
          <p v-if="state === 'wait' && !agenda.length" class="cal-quiet w-loading"><i class="sk" /><i class="sk" /><i class="sk" /></p>
          <div v-else-if="state === 'ok' && !agenda.length" class="cal-quiet cal-none">
            <p>Nothing in the next 60 days.</p>
            <button v-if="writable.length" class="btn tonal sm" @click="newEvent()"><Icon name="plus" :size="15" />New event</button>
          </div>
          <div ref="listRows">
          <template v-for="(g, gi) in agenda" :key="g.d">
          <section v-if="g.none" class="ca-day ca-month" :data-day="g.d">
            <h4><span>{{ new Date(g.d).toLocaleDateString(undefined, { month: 'long', year: new Date(g.d).getFullYear() === new Date(today).getFullYear() ? undefined : 'numeric' }) }}</span></h4>
            <p class="ca-none">Nothing this month</p>
          </section>
          <section v-else class="ca-day" :class="{ today: g.d === today }" :data-day="g.d" :style="{ '--rows': g.list.length, '--places': g.places }">
            <h4><b>{{ new Date(g.d).getDate() }}</b><span>{{ dayName(g.d) }}<small v-if="g.d === today || gi === 0 || new Date(agenda[gi - 1].d).getMonth() !== new Date(g.d).getMonth()">{{ new Date(g.d).toLocaleDateString(undefined, { month: 'long', day: g.d === today ? 'numeric' : undefined, year: new Date(g.d).getFullYear() === new Date(today).getFullYear() ? undefined : 'numeric' }) }}</small><em class="day-cnt">{{ countText(dayCount(g.d)) }}</em></span></h4>
            <div class="ca-list">
              <p v-if="!g.list.length" class="ca-none">Nothing today</p>
              <button v-for="(e, i) in g.list" :key="i" class="ca-ev" :class="{ done: e.task && e.done, past: dimmed(span(e).e) }" :style="{ '--c': colorOf(e.color) }" @click="openEvent(e)">
                <span class="ca-t">{{ isLong(e) ? (e.task ? (e.done ? "Done" : "Due") : longText(e, g.d)) : timeOn(e, g.d) }}</span>
                <span class="ca-n"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="14" />{{ e.title || "(No title)" }}</b><PriorePlace v-if="e.place" :place="e.place" /><small v-else-if="e.where" dir="auto">{{ e.where }}</small></span>
              </button>
            </div>
          </section>
          </template>
          </div>
        </div>
        <!-- a narrow month (a phone): the days are too small to read their events, so a tap picks the day and its
             events are listed under the month -->
        <Transition name="dl">
        <section v-if="small && dayShown && win.cview === 'month' && !searching && !(sources && !sources.length && state === 'ok')" ref="dayListEl" class="cal-daylist" :aria-label="dayTitle(atDay)" @touchstart="dayListSwipe.onStart" @touchmove="dayListSwipe.onMove" @touchend="dayListSwipe.onEnd" @touchcancel="dayListSwipe.onEnd">
          <header>
            <h3>{{ dayCaption(atDay) }}<small v-if="dayCount(atDay)">{{ countText(dayCount(atDay)) }}</small></h3> <!-- (an empty day says so once, below: R) -->
            <button v-if="writable.length" class="btn plain sm dl-new" aria-label="New event on this day" @click="newEvent(atDay)"><Icon name="plus" :size="16" />New</button>
            <button class="ib sm dl-hide" aria-label="Hide the day's events" title="Hide" @click="closeDay"><Icon name="chevron" :size="18" /></button>
          </header>
          <div v-if="dayCount(atDay)" class="dl-list">
            <button v-for="(e, i) in onThe(atDay)" :key="i" class="dl-ev" :class="{ task: e.task, done: e.task && e.done }" :style="{ '--c': colorOf(e.color) }" @click="openEvent(e)">
              <span class="ca-n"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="14" />{{ e.title || "(No title)" }}</b>
                <small class="dl-when">{{ isLong(e) ? (e.task ? (e.done ? "Done" : "Due") : "All day") : timesOn(e, atDay) }}<template v-if="e.where && !e.place"> · <bdi>{{ e.where }}</bdi></template></small>
                <PriorePlace v-if="e.place" :place="e.place" /></span>
            </button>
          </div>
          <p v-else class="cal-quiet">Nothing on this day.</p>
        </section>
        </Transition>
      </section>

      <!-- beside or over the view -->
      <!-- on a phone the open event is a sheet: the app behind it is dimmed and still, and a tap there closes it -->
      <Transition name="fade"><div v-if="panel" class="cal-scrim cp-scrim" @click="done(false)" @touchmove.prevent></div></Transition>
      <Transition name="cp"><EventPanel v-if="panel" ref="panelEl" @touchstart="sheet.onStart" @touchmove="sheet.onMove" @touchend="sheet.onEnd" @touchcancel="sheet.onEnd" :key="panel.mode + (panel.ev.uid ?? '') + (panel.draft?.id ?? '')" :mode="panel.mode" @update:mode="(mode) => (panel = { mode, ev: panel.ev })" :ev="panel.ev" :draft="panel.draft" :sources="shownSources" :now="now" @close="done" @copy="copyEvent" /></Transition>
    </main>
    </div>
  </div>
</template>
