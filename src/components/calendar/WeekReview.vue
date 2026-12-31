<script setup>
// the busiest day's count, said in parts: "1 event · 4 tasks"
const busyParts = (b) => [b.events && `${b.events} ${b.events === 1 ? "event" : "events"}`, b.tasks && `${b.tasks} ${b.tasks === 1 ? "task" : "tasks"}`].filter(Boolean).join(" · ");
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import PrioreMark from "./PrioreMark.vue";
import { isPrioreEvent } from "../../lib/priore.js";
import { call } from "../../core/server.js";
import { useBack } from "../../core/back.js";
import { keepTab, useFocusBack } from "../../core/focus.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { weekReview, weekKey, reviewDay, FREE_FROM, FREE_TO } from "../../lib/weekReview.js";
import { weekReviewOn, dimmed, withDone, doneParam } from "../../core/viewPrefs.js";
import { addDays, startOfDay, startOfWeek, weekStart, eventsOn, span, timeOf, timeOn, colorOf, sameDay, clockText } from "../../lib/calendar.js";

// A week at a glance, in a popup in the middle of the screen (a full-screen sheet on a phone): how many events, the
// busiest day, overlaps and free time, then each day's events, overlaps marked; each event opens. The arrows go to the
// week before or after. Opened from the top bar (every view; beside search on a phone) or the desktop app's icon
// menu. On the week's first day (Settings > Appearance: Start the week on; and the day after, if Calendar wasn't
// opened that day) a small note at the bottom offers this week's
// review, once. Off in Settings > Appearance > Calendar view. open: an event; week: show that week in Week view.
const emit = defineEmits(["open", "week"]);
const SEEN = "calendar:week-review-seen";
const today = () => startOfDay(Date.now());
const start = ref(startOfWeek(Date.now()));
const events = ref(null);
const r = ref(null);
const open = ref(false), nudge = ref(false), loading = ref(false), failed = ref(false);
const box = ref(null);
let asked = 0;

async function load() {
  const at = start.value, n = ++asked;
  loading.value = true; failed.value = false;
  try {
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    const { events: list } = await call(`calendar/events?from=${at}&to=${addDays(at, 7)}&tz=${tz}${doneParam()}&wait=9000`);
    if (n !== asked) return false;
    events.value = withDone(list ?? []);
    r.value = weekReview(events.value, at);
    return true;
  } catch { if (n === asked) failed.value = true; return false; }
  finally { if (n === asked) loading.value = false; }
}

// the popup, for the week that has day t (today's week when none)
async function show(t) {
  const s = startOfWeek(t ?? Date.now());
  if (s !== start.value || !r.value) { start.value = s; r.value = null; events.value = null; }
  nudge.value = false; open.value = true;
  await nextTick();
  box.value?.focus({ preventScroll: true });
  load();
}
// the first day's nudge is a dot on the Week review button (a note over the calendar covered its last week, R):
// its words go on the button's name and tip
const note = computed(() => !nudge.value || !r.value ? "" : `Your week ahead${r.value.count ? `: ${r.value.count} ${r.value.count === 1 ? "event" : "events"}` : ": nothing planned"}${r.value.clashes.length ? `, ${r.value.clashes.length} ${r.value.clashes.length === 1 ? "overlap" : "overlaps"}` : ""}`);
defineExpose({ show, note });
function close() { open.value = false; seen(); }
// a drag down closes it, as the other sheets do (R): from its top bar at any time, or anywhere while its list is at
// its top (a list scrolled down scrolls back up first)
const swipe = useSheetSwipe(() => box.value, close, { handle: ".wr-top", handOff: true });
function seen() { localStorage.setItem(SEEN, weekKey(startOfWeek(Date.now()))); }
function step(by) { start.value = addDays(start.value, by * 7); r.value = null; events.value = null; load(); }
useBack(() => open.value, close);
useFocusBack(box, open);

// the first day's note: this week's review, once (the week starting as Settings says, R)
onMounted(async () => {
  if (!weekReviewOn.value || !reviewDay(Date.now(), weekStart) || localStorage.getItem(SEEN) === weekKey(startOfWeek(Date.now()))) return;
  if (await load()) nudge.value = true;
});
const fromMenu = () => show();
onMounted(() => addEventListener("calendar:week-review", fromMenu));
onBeforeUnmount(() => removeEventListener("calendar:week-review", fromMenu));

const end = computed(() => addDays(start.value, 6));
const range = computed(() => {
  const a = new Date(start.value), b = new Date(end.value);
  const y = a.getFullYear() !== b.getFullYear() || a.getFullYear() !== new Date().getFullYear();
  const f = (d, withYear) => d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
  return `${f(a, y && a.getFullYear() !== b.getFullYear())} – ${f(b, y)}`;
});
const thisWeek = computed(() => start.value === startOfWeek(Date.now()));
const hours = (m) => { const h = Math.round(m / 30) / 2; return `${h} h`; };
const dayName = (t, form = "long") => new Date(t).toLocaleDateString(undefined, { weekday: form });

// each event that overlaps another, with what it overlaps
const clashOf = computed(() => {
  const m = new Map();
  for (const [a, b] of r.value?.clashes ?? []) {
    m.set(a, [...(m.get(a) ?? []), b]);
    m.set(b, [...(m.get(b) ?? []), a]);
  }
  return m;
});
const days = computed(() => Array.from({ length: 7 }, (_, i) => {
  const day = addDays(start.value, i);
  return { day, today: sameDay(day, today()), past: day < today(), list: events.value ? eventsOn(events.value, day) : [] };
}));
function when(e, day) {
  if (e.allDay) return "All day";
  const { s, e: t } = span(e);
  if (s < day) return t > addDays(day, 1) ? "All day" : timeOn(e, day);
  return t > s ? `${timeOf(s)} – ${timeOf(Math.min(t, addDays(day, 1)))}` : timeOf(s);
}
const others = (e) => clashOf.value.get(e)?.map((x) => x.title || "(No title)").join(", ");
function pick(e) { close(); emit("open", e); } // (closed first: the event, closed in turn, goes back to what opened the review)
</script>

<template>

  <Teleport to="body">
    <Transition name="wr-pop">
      <div v-if="open" class="wr-scrim" @pointerdown.self="close">
        <section ref="box" class="wr glass-pop" role="dialog" aria-modal="true" tabindex="-1" aria-labelledby="wr-title" @keydown.esc.stop.prevent="close" @keydown.tab="keepTab"
          @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
          <!-- the week's dates in the middle, its arrows right beside them (‹ Dec 13 – 19 ›), the close at the end -->
          <header class="wr-top">
            <div class="wr-nav">
              <button type="button" class="ib sm" aria-label="The week before" data-tip="Week before" @click="step(-1)"><Icon name="chevronl" :size="18" /></button>
              <div class="wr-title">
                <h2 id="wr-title">{{ range }}</h2>
                <span>{{ thisWeek ? "This week" : "Week review" }}</span>
              </div>
              <button type="button" class="ib sm" aria-label="The week after" data-tip="Week after" @click="step(1)"><Icon name="chevron" :size="18" /></button>
            </div>
            <button type="button" class="ib sm wr-x" aria-label="Close the week review" data-tip="Close (Esc)" @click="close"><Icon name="close" :size="18" /></button>
          </header>

          <div class="wr-body" :class="{ loading }">
            <p v-if="failed" class="wr-empty">Couldn't load this week. The calendar server isn't answering.</p>
            <template v-else-if="r">
              <div class="wr-stats">
                <div><b>{{ r.count }}</b><span>{{ r.count === 1 ? "event" : "events" }}{{ r.tasks ? ` · ${r.tasks} ${r.tasks === 1 ? "task" : "tasks"}` : "" }}</span></div>
                <div><b>{{ r.busiest ? dayName(r.busiest.day, "short") : "–" }}</b><span>{{ r.busiest ? `busiest: ${busyParts(r.busiest)}` : "busiest day" }}</span></div>
                <div :class="{ bad: r.clashes.length }"><b>{{ r.clashes.length }}</b><span>{{ r.clashes.length === 1 ? "overlap" : "overlaps" }}</span></div>
                <div><b>{{ hours(r.free.minutes) }}</b><span>free, {{ clockText(FREE_FROM * 60) }} to {{ clockText(FREE_TO * 60) }}</span></div>
              </div>
              <div v-for="d in days" :key="d.day" class="wr-day" :class="{ today: d.today, past: d.past }">
                <h3><span>{{ dayName(d.day) }}</span> {{ new Date(d.day).toLocaleDateString(undefined, { month: "short", day: "numeric" }) }}<em v-if="d.today">Today</em></h3>
                <p v-if="!d.list.length" class="wr-free">Nothing planned</p>
                <button v-for="(e, i) in d.list" :key="i" type="button" class="wr-ev" :class="{ clash: clashOf.has(e), task: e.task, done: e.task && e.done, past: dimmed(span(e).e) }" :style="{ '--c': colorOf(e.color) }" @click="pick(e)">
                  <span class="wr-when">{{ e.task ? "Due" : when(e, d.day) }}</span>
                  <span class="wr-what"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="13" />{{ e.title || "(No title)" }}</b><small v-if="clashOf.has(e)" dir="auto">Overlaps {{ others(e) }}</small></span>
                </button>
              </div>
            </template>
            <p v-else class="w-loading wr-wait"><i class="sk" /><i class="sk" /><i class="sk" /></p>
          </div>

          <footer class="wr-foot">
            <button type="button" class="btn ghost sm" @click="emit('week', start); close()">Show in Week view</button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style>
/* the week's first day's note */
.wr-note { position: fixed; inset-inline-end: 16px; bottom: calc(var(--sb, 0px) + 16px); z-index: calc(var(--z-toast) - 1); max-width: calc(100vw - 24px);
  display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: var(--r-lg); color: var(--acc); }
.wr-note p { margin: 0; color: var(--tx2); font-size: var(--fs-small); }
.wr-note p b { color: var(--tx); font-weight: var(--fw-medium); }
html.phone .wr-note { inset-inline: 10px; bottom: calc(var(--sb, 0px) + 10px); }
.wr-note-enter-active, .wr-note-leave-active { transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out); }
.wr-note-enter-from, .wr-note-leave-to { opacity: 0; transform: translateY(12px); }

/* the review: in the middle, over a dimmed app */
.wr-scrim { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 1); display: grid; place-items: center; padding: 24px; background: var(--scrim); -webkit-app-region: no-drag; }
html.frameless .wr-scrim { padding-top: 56px; }
.wr { display: grid; grid-template-rows: auto 1fr auto; width: min(620px, 100%); max-height: min(820px, 100%); min-height: 0; overflow: hidden;
  border-radius: var(--r-lg); outline: none; }
/* its own solid surface, a step lighter than the page, so it stands at full colour above the dimmed calendar (R: it
   looked dull, as if behind the dark layer); the edge and shadow of the other pop-ups (.glass-pop) */
.wr.glass-pop { background: var(--s1); -webkit-backdrop-filter: none; backdrop-filter: none; }
.wr-top { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; padding: 10px 10px 8px; }
.wr-nav { grid-column: 2; display: flex; align-items: center; gap: 6px; min-width: 0; }
.wr-title { min-width: 0; display: grid; justify-items: center; text-align: center; }
.wr-title h2 { margin: 0; font-size: 18px; font-weight: var(--fw-medium); color: var(--tx); }
.wr-title span { color: var(--tx2); font-size: var(--fs-small); }
.wr-x { grid-column: 3; justify-self: end; }
.wr-body { min-height: 0; overflow: auto; padding: 4px 16px 12px; display: grid; gap: 14px; align-content: start; transition: opacity var(--dur-1) var(--ease-out); }
.wr-body.loading > :not(.wr-wait) { opacity: .55; }
.wr-empty { margin: 12px 0; color: var(--tx2); text-align: center; }
.wr-wait { display: grid; gap: 8px; }
.wr-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.wr-stats > div { display: grid; gap: 2px; padding: 10px 12px; border-radius: var(--r-md); background: var(--fill); }
.wr-stats b { font-size: 20px; font-weight: var(--fw-medium); color: var(--tx); font-variant-numeric: tabular-nums; }
.wr-stats span { color: var(--tx2); font-size: var(--fs-small); }
.wr-stats > .bad b { color: var(--bad, #d14a3a); }
.wr-day { display: grid; gap: 2px; }
.wr-day h3 { display: flex; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: var(--fs-small); font-weight: var(--fw-medium); color: var(--tx2); }
.wr-day h3 span { color: var(--tx); }
.wr-day h3 em { font-style: normal; padding: 1px 8px; border-radius: 99px; background: var(--acc); color: var(--on-acc, #fff); font-size: var(--fs-label); }
.wr-day.past { opacity: .62; }
.wr-free { margin: 0; padding: 4px 10px; color: var(--tx2); font-size: var(--fs-small); }
.wr-ev { all: unset; box-sizing: border-box; position: relative; display: grid; grid-template-columns: 150px 1fr; gap: 12px; align-items: baseline; padding: 6px 10px 6px 16px;
  border-radius: var(--r-md); cursor: pointer; font-size: var(--fs-small); }
/* the calendar's color, a short bar at the start */
.wr-ev::before { content: ""; position: absolute; inset-block: 7px; inset-inline-start: 6px; width: 3px; border-radius: 2px; background: var(--c); }
.wr-ev.task::before { background: repeating-linear-gradient(var(--c) 0 4px, transparent 4px 7px); }
.wr-ev:hover, .wr-ev:focus-visible { background: color-mix(in srgb, var(--tx) 7%, transparent); }
.wr-ev:focus-visible { outline: 2px solid var(--acc); outline-offset: -2px; }
.wr-when { color: var(--tx2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.wr-what { min-width: 0; display: grid; }
.wr-what b { font-weight: var(--fw-medium); color: var(--tx); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wr-what small { color: var(--bad, #d14a3a); font-size: var(--fs-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wr-ev.clash { background: color-mix(in srgb, var(--bad, #d14a3a) 9%, transparent); }
.wr-foot { display: flex; justify-content: flex-end; padding: 8px 12px; border-block-start: 1px solid var(--ol); }
/* a phone: the whole screen */
html.phone .wr-scrim { padding: 0; place-items: stretch; }
html.phone .wr { width: 100%; max-height: none; border-radius: 0; }
html.phone .wr-top { padding-top: calc(var(--st, 0px) + 8px); }
html.phone .wr-foot { padding-bottom: calc(var(--sb, 0px) + 8px); }
html.phone .wr-stats { grid-template-columns: repeat(2, 1fr); }
html.phone .wr-ev { grid-template-columns: 1fr; gap: 0; } /* the title, then its time under it */
html.phone .wr-when { order: 2; font-size: var(--fs-label); }
.wr-pop-enter-active, .wr-pop-leave-active { transition: opacity var(--dur-2) var(--ease-out); }
.wr-pop-enter-active .wr, .wr-pop-leave-active .wr { transition: transform var(--dur-2) var(--ease-out); }
.wr-pop-enter-from, .wr-pop-leave-to { opacity: 0; }
.wr-pop-enter-from .wr, .wr-pop-leave-to .wr { transform: translateY(8px) scale(.98); }
html.phone .wr-pop-enter-from .wr, html.phone .wr-pop-leave-to .wr { transform: translateY(24px); }
@media (prefers-reduced-motion: reduce) { .wr-pop-enter-from .wr, .wr-pop-leave-to .wr { transform: none !important; } }
</style>
