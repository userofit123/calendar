<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import Icon from "../Icon.vue";
import UpdateNotice from "../app/UpdateNotice.vue";
import PriorePlace from "../priore/PriorePlace.vue";
import CalendarList from "./CalendarList.vue";
import EventPanel from "./EventPanel.vue";
import ListView from "./ListView.vue";
import MonthGrid from "./MonthGrid.vue";
import PeriodPicker from "./PeriodPicker.vue";
import PrioreMark from "./PrioreMark.vue";
import QuickSettings from "./QuickSettings.vue";
import SearchResults from "./SearchResults.vue";
import WeekReview from "./WeekReview.vue";
import WeekView from "./WeekView.vue";
import { useBarFit } from "./useBarFit.js";
import { useEventMoves } from "./useEventMoves.js";
import { useEventPanel } from "./useEventPanel.js";
import { useEvents } from "./useEvents.js";
import { daysAround, useList } from "./useList.js";
import { useMonthDay } from "./useMonthDay.js";
import { usePull } from "./usePull.js";
import { useSearch } from "./useSearch.js";
import { useSideSwipe, useSwipe } from "./useSwipe.js";
import { useBack, useBackTrail } from "../../core/back.js";
import { desktopApp } from "../../core/desktopApp.js";
import { landscape, phone } from "../../core/device.js";
import { giveFocus, keepTab, useFocusBack } from "../../core/focus.js";
import { animate, movePx } from "../../core/motion.js";
import { theme } from "../../core/theme.js";
import { clockNow } from "../../core/today.js";
import { forApp } from "../../lib/appKeys.js";
import { addDays, addMonths, colorOf, countText, failedText, isLong, monthDays, span, startOfDay, startOfWeek, timesOn } from "../../lib/calendar.js";
import { isPrioreEvent } from "../../lib/priore.js";
import { keep, kept } from "../../lib/storage.js";
import { holding } from "../../lib/touchHold.js";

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

// The whole calendar, and what of it shows: the view, and the side (the small month and the calendars).
const root = ref(null);
const viewEl = ref(null);
const sideEl = ref(null);
// A phone held sideways: little height, so the bar is one line wherever any form of the name fits in it.
const low = computed(() => phone.value && landscape.value);
const sideOpen = ref(false); // on a narrow window the calendars list opens over the view
const narrow = ref(false);
// a month too narrow to show its events' names (the same width as MonthGrid's thin bars, calendar.css)
let viewRo;
onMounted(() => {
  viewRo = new ResizeObserver((list) => list.forEach((e) => (e.target === root.value ? (smallCal.value = e.contentRect.width <= 560) : (small.value = e.contentRect.width <= 560))));
  viewRo.observe(viewEl.value); viewRo.observe(root.value);
});
onBeforeUnmount(() => viewRo?.disconnect());
let sideRo;
onMounted(() => { sideRo = new ResizeObserver(([e]) => (narrow.value = e.contentRect.width <= 860)); sideRo.observe(root.value); });
onBeforeUnmount(() => sideRo?.disconnect());
// On a wide window the side (the small month and the calendars) is a column that can be shut; shut at first. Each
// Calendar keeps its own: the app's window (a new window starts as the app was last left, on this device), and each
// whole-calendar widget (kept with the widget). The same button opens it over the view on a narrow window.
const SIDE = "calendar:cal-side";
win.cside ??= kept(SIDE) !== "0";
// On a phone held sideways it starts shut, each time, so the calendar has the width; how it was left upright is kept.
const lowSide = ref(false);
watch(low, () => (lowSide.value = false));
const sideShown = computed({ get: () => (low.value ? lowSide.value : !!win.cside), set: (v) => { if (low.value) { lowSide.value = v; return; } win.cside = v; keep(SIDE, v ? "1" : "0"); } });
const sideOn = computed(() => (narrow.value ? sideOpen.value : sideShown.value));
function toggleSide() { if (narrow.value) sideOpen.value = !sideOpen.value; else sideShown.value = !sideShown.value; }

// ---- What's on screen ----
// The list: one list of days, no pages. It opens with today at the top; scrolled near either end, it reads further
// back or on (useList.js). listDays.top: the first day in sight, whose month names the list in the bar.
const listDays = reactive(daysAround(Date.now()));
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
  return [listDays.from, listDays.to];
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

// ---- The parts, each in a file of its own beside this one ----
const search = useSearch({ now, today, root, place: () => placeSearch(), open: openFound });
const { searching, sq, sqEl, openSearch, closeSearch, walkFound, searchEnter } = search;
function openFound(e) { at.value = startOfDay(span(e).s); openEvent(e); }
const cal = useEvents({ wanted, range, today, forget: search.forget });
const { events, sources, shownSources, writable, failed, state, onThe, dayCount, refreshing, refreshAsked, retrying, retryNow, savedCopy, savedWhen, pastSaved } = cal;
const list = useList({ win, span: listDays, range, cal, today });
const { panel, panelEl, sheet, openEvent, newEvent, copyEvent, done } = useEventPanel({ cal, at, root, sideOpen, manage });
const moves = useEventMoves(cal);
// The phone's month: at first the whole screen, each day with its events' names; a tap on a day makes the month
// smaller, with that day's events listed under it. Back (or Escape) goes back to the whole month.
const { monthRef, dayListEl, dayShown, dayOpen, closeDay, dayListSwipe, monthSwipe } = useMonthDay({ win, small });
// what the bar names: the days on show, or the month at the top of the list
const period = computed(() => win.cview === "week" ? { view: "week", from: range.value[0], days: WEEK_DAYS() }
  : win.cview === "agenda" ? { view: "month", from: listDays.top, days: 1 } : { view: win.cview, from: at.value, days: 1 });
const { titleEl, barEl, allEl, viewsEl, barTwo, title, fit, fitNow, nameNow, viewNames, allNames, showView, placeSearch } = useBarFit({ root, period, weekDays: WEEK_DAYS, low, searching, today });
watch([() => win.cview, searching], showView, { flush: "post" });
const { swipeStart, swipeEnd, dropSwipe, wheel } = useSwipe({ win, searching, month: contMonth, dayOpen, step });
const sideSwipe = useSideSwipe({ sideEl, open: sideOpen, narrow });
const { pull, pullEl, pullStyle, appShift, pullStart, pullMove, pullEnd } = usePull({ cal, root, viewEl, barEl, dayOpen, begun: dropSwipe });

// the note about calendars that can't be read can be hidden (R); it shows again when another calendar can't be read,
// and while any can't, the sidebar's button has a yellow dot, where each one says why
const failKey = computed(() => failed.value.map((f) => f.id).sort().join(","));
const hidFail = ref("");
const why = ref(null); // the calendar whose reason is open in the side
function showWhy() { const f = failed.value[0]; if (!f) return; why.value = f.id; if (narrow.value) sideOpen.value = true; else sideShown.value = true; }

// ---- Moving around ----
// moving the period shows the calendar again, so it ends a search
function step(n) {
  if (searching.value) closeSearch();
  if (win.cview === "agenda") { const m = new Date(listDays.top); m.setDate(1); list.go(addMonths(m.getTime(), n)); return; }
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
// Is today in what is on screen (for the month view: is this the current month)? Today only shows when not.
const atToday = computed(() => {
  if (win.cview === "agenda") return list.todayInSight.value;
  if (win.cview === "month") { const a = new Date(at.value), t = new Date(today.value); return a.getFullYear() === t.getFullYear() && a.getMonth() === t.getMonth(); }
  const [s, e] = range.value;
  return today.value >= s && today.value < e;
});
function goToday() {
  if (searching.value) closeSearch();
  if (win.cview === "agenda") { at.value = today.value; list.go(today.value); return; }
  const [s, e] = range.value;
  if (today.value < s || today.value >= e) slideView(today.value < s ? -1 : 1);
  at.value = today.value; mini.value = today.value; scrollToNow();
}
// Today hides once today is on show, however that came about (the button, an arrow, midnight): the focus it had goes
// to the calendar, not to the page
watch(atToday, (here) => { if (here && document.activeElement?.matches(".cal-today")) root.value?.focus({ preventScroll: true }); }, { flush: "post" });
// ---- Motion: a new period fades in; another view fades in, rising a little ----
const shown = () => viewEl.value?.querySelector(":scope > .mg, :scope > .cal-week, :scope > .cal-agenda");
// (A fade only: sliding it in from the side read as the calendar shifting over.)
function slideView() {
  if (contMonth.value) return; // (the page of weeks scrolls instead)
  nextTick(() => animate(shown(), [{ opacity: 0.4 }, { opacity: 1 }], { duration: 180 }));
}
watch(() => win.cview, () => nextTick(() => animate(shown(), [{ opacity: 0, transform: `translateY(${movePx(8)}px)` }, { opacity: 1, transform: "none" }], { duration: 220 })));
function pickDay(d) { at.value = d; if (win.cview === "agenda") list.go(d); }
// the period's name pressed: a picker to go to any month, year or day (PeriodPicker.vue)
const picking = ref(false);
const titleBtn = ref(null);
// Quick settings (QuickSettings.vue): open under its button in the top bar
const quickOpen = ref(false), quickEl = ref(null);
function closePicker() { picking.value = false; nextTick(() => titleBtn.value?.focus({ preventScroll: true })); }
// A day picked in the side's small month: on a narrow window the side closes, so the day is in view.
function pickMini(d) { pickDay(d); if (narrow.value) sideOpen.value = false; }
// RULE (R): the month marks no day as picked unless it was picked in the month itself (a phone's day, its list open):
// a day reached in Day or Week view isn't carried over, only today's mark shows. (e2e/smoke.cjs checks it.)
const monthPicked = computed(() => (small.value && dayShown.value ? at.value : null));
function pickSmall(d) { pickDay(d); dayShown.value = true; nextTick(() => monthRef.value?.goTo(d)); } // (its month's weeks come into view as they shrink)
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

// ---- The days across the week and the day ----
const cols = computed(() => {
  if (win.cview === "day") return [at.value];
  const s = weekStart(at.value);
  return Array.from({ length: WEEK_DAYS() }, (_, i) => addDays(s, i));
});
const weekEl = ref(null);
const scrollToNow = () => nextTick(() => weekEl.value?.scrollToNow());
watch(() => win.cview, (v) => { if (v === "week" || v === "day") scrollToNow(); });
// The search takes the week's place, also while an event it found is open: after it the hours stand where they were.
// (Today, or another view picked, ends the search too, and scrolls after this.)
let hoursWere = null;
watch(searching, (on) => { if (on) hoursWere = weekEl.value?.hoursAt() ?? null; });
watch(searching, (on) => { if (!on) weekEl.value?.scrollBack(hoursWere); }, { flush: "post" });

// ---- Keys: ← → (or K J) move, T today, M W D A views, N new, / search, R refresh, E change, Esc closes ----
// Keys work while focus is anywhere in this app's window (its title bar included), or nowhere in particular.
function onKey(e) {
  if (!forApp(root.value, e)) return;
  const k = e.key.toLowerCase();
  if (k === "escape") {
    if (weekEl.value?.stopDrawing()) { /* (a time being drawn, let go of) */ }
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
watch(sideOpen, (o) => { if (o) { mini.value = at.value; miniSel.value = miniPicked(); } }); // (the small month catches up)

// Back (the phone's button or gesture, the browser's, the mouse's back button) works like an app's: it first closes
// what is open (an event, the calendars list over the view, the search), then goes back through the views and the
// months, weeks or days you were on. Picking another day inside the month on screen isn't a step.
useBack(() => !!panel.value, () => done(false));
useBack(() => sideOpen.value, () => (sideOpen.value = false));
useBack(dayOpen, () => closeDay());
// (there it is a window like the others: the keyboard goes into it, stays in it, and back to what opened it)
useFocusBack(sideEl, sideOpen);
watch(sideOpen, (o) => o && nextTick(() => sideEl.value?.focus({ preventScroll: true })));
useBack(() => searching.value, () => closeSearch());
useBackTrail(() => `${win.cview}|${+range.value[0]}`, () => ({ view: win.cview, at: at.value }), (was) => { win.cview = was.view; at.value = was.at; }, { low: true });
const MODES = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["auto", "Auto: like the device", "auto"], ["schedule", "By the clock", "clock"]];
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
// The day list's caption: "Today · Thursday 10 December" (the date always, so the day is never in doubt).
const dayCaption = (d) => { const s = new Date(d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }); return d === today.value ? `Today · ${s}` : d === addDays(today.value, 1) ? `Tomorrow · ${s}` : s; };
const dayTitle = (d) => (d === today.value ? "Today" : d === addDays(today.value, 1) ? "Tomorrow" : new Date(d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }));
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
      <CalendarList v-model:why="why" :cal="cal" @manage="manage" />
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

        <SearchResults v-else-if="searching" :search="search" @open="openFound" />

        <MonthGrid v-else-if="win.cview === 'month'" ref="monthRef" :key="contMonth ? 'page' : 'months'" :scroll="contMonth" @view="monthInView" @range="(r) => (monthNear = r)" :month="at" :events="events" :selected="monthPicked" :rows="4" :no-more="small && dayShown" :held="small && !!panel" :class="{ 'w-loading': state === 'wait', named: small && (!dayShown || contMonth), 'day-open': small && dayShown }" :can-move="moves.movable" @add="(d) => newEvent(d)" @pick="(d) => (small ? pickSmall(d) : openDay(d))" @move="pickDay" @open="openEvent" @shift="moves.shift" @more="(d) => (small ? pickSmall(d) : openDay(d))" />

        <WeekView v-else-if="win.cview === 'week' || win.cview === 'day'" ref="weekEl" :days="cols" :now="now" :cal="cal" :moves="moves" @open="openEvent" @new="newEvent" @day="openDay" />

        <ListView v-else :list="list" :cal="cal" :today="today" @open="openEvent" @new="newEvent()" />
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
