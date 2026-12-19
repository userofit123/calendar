<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { call } from "../../core/server.js";
import { weekReview, weekKey } from "../../lib/weekReview.js";
import { weekReviewOn } from "../../core/viewPrefs.js";
import { timeOf } from "../../lib/calendar.js";

// The week ahead, on Sunday (and Monday, if Calendar wasn't opened on Sunday): how many events and tasks, the busiest
// day, and where two of your events overlap, each a press away. Said once a week by itself (closed, it waits for the
// next); any day from the sidebar's "Your week ahead" or the desktop app's icon menu.
// Off in Settings > Appearance > Calendar view. week: go to the week view on a day.
const emit = defineEmits(["week", "day"]);
const SEEN = "calendar:week-review-seen";
const today = new Date(); today.setHours(0, 0, 0, 0);
const from = ref(today.getTime()); // the review's first day: today on its own, or the week on show when asked for
const key = weekKey(today.getTime() - today.getDay() * 86400_000); // this week's Sunday
const r = ref(null);
const open = ref(false);
async function load() {
  try {
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    const a = from.value, b = new Date(a); b.setDate(b.getDate() + 7);
    const { events } = await call(`calendar/events?from=${a}&to=${b.getTime()}&tz=${tz}&wait=9000`);
    r.value = weekReview(events ?? [], a);
    open.value = true;
  } catch {}
}
onMounted(() => { if (weekReviewOn.value && today.getDay() <= 1 && localStorage.getItem(SEEN) !== key) load(); });
// any day, from the sidebar's "Week review" (the week on show) or the desktop app's icon menu (the week ahead):
// seven days from start, or from today
function show(start) { from.value = start ?? today.getTime(); open.value = false; load(); }
defineExpose({ show });
const fromMenu = () => show();
onMounted(() => addEventListener("calendar:week-review", fromMenu));
onBeforeUnmount(() => removeEventListener("calendar:week-review", fromMenu));
function close() { open.value = false; if (from.value === today.getTime()) localStorage.setItem(SEEN, key); }
const heading = computed(() => (from.value === today.getTime() ? "Your week ahead" : `Week of ${new Date(from.value).toLocaleDateString(undefined, { month: "long", day: "numeric" })}`));
const hours = (m) => { const h = Math.round(m / 30) / 2; return `${h} ${h === 1 ? "hour" : "hours"}`; };
const dayName = (t) => new Date(t).toLocaleDateString(undefined, { weekday: "long" });
const lead = computed(() => {
  const x = r.value;
  if (!x) return "";
  const ev = x.count ? `${x.count} ${x.count === 1 ? "event" : "events"}` : "Nothing planned";
  return x.tasks ? `${ev} and ${x.tasks} ${x.tasks === 1 ? "task" : "tasks"} due` : ev;
});
function goDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); emit("day", d.getTime()); close(); }
</script>

<template>
  <Transition name="wr">
    <section v-if="open && r" class="wr glass-pop" role="status" :aria-label="heading">
      <header><Icon name="calendar" :size="16" /><b>{{ heading }}</b>
        <button type="button" class="ib sm" aria-label="Close the week review" data-tip="Close" @click="close"><Icon name="close" :size="15" /></button></header>
      <p class="wr-lead">{{ lead }}.{{ r.busiest ? ` ${dayName(r.busiest.day)} is the busiest, with ${r.busiest.n}.` : "" }}</p>
      <template v-if="r.clashes.length">
        <p class="wr-sub">{{ r.clashes.length === 1 ? "One overlap" : `${r.clashes.length} overlaps` }}</p>
        <button v-for="([a, b], i) in r.clashes.slice(0, 3)" :key="i" type="button" class="wr-clash" @click="goDay(b.at)">
          <span>{{ dayName(b.at).slice(0, 3) }} {{ timeOf(new Date(b.at)) }}</span><b dir="auto">{{ a.title || "(No title)" }} and {{ b.title || "(No title)" }}</b><Icon name="chevron" :size="14" />
        </button>
      </template>
      <p v-else-if="r.count" class="wr-sub ok">No overlaps.</p>
      <p class="wr-lead wr-free"><Icon name="clock" :size="14" />{{ hours(r.free.minutes) }} free between 8 and 20<template v-if="r.free.freest">, most on {{ dayName(r.free.freest.day) }}</template>.</p>
      <div class="wr-acts"><button type="button" class="btn tonal sm" @click="emit('week', from); close()">Show the week</button></div>
    </section>
  </Transition>
</template>

<style>
.wr { position: fixed; inset-inline-end: 16px; bottom: calc(var(--sb, 0px) + 16px); z-index: calc(var(--z-toast) - 1); width: min(340px, calc(100vw - 24px));
  display: grid; gap: 8px; padding: 12px 12px 12px 14px; border-radius: var(--r-lg); }
.wr header { display: flex; align-items: center; gap: 8px; color: var(--acc); }
.wr header b { flex: 1; color: var(--tx); font-size: var(--fs-body); }
.wr-lead { margin: 0; color: var(--tx); font-size: var(--fs-small); line-height: 1.5; }
.wr-sub { margin: 2px 0 0; color: var(--tx2); font-size: var(--fs-label); font-weight: var(--fw-medium); text-transform: uppercase; letter-spacing: .05em; }
.wr-sub.ok { text-transform: none; letter-spacing: 0; font-size: var(--fs-small); }
.wr-clash { all: unset; box-sizing: border-box; display: grid; grid-template-columns: auto 1fr auto; gap: 8px; align-items: center; padding: 6px 8px; border-radius: var(--r-md); cursor: pointer; font-size: var(--fs-small); }
.wr-clash span { color: var(--tx2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.wr-clash b { font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wr-clash:hover, .wr-clash:focus-visible { background: color-mix(in srgb, var(--tx) 7%, transparent); }
.wr-acts { display: flex; justify-content: flex-end; }
.wr-free { display: flex; align-items: center; gap: 6px; color: var(--tx2); }
html.phone .wr { inset-inline: 10px; width: auto; }
.wr-enter-active, .wr-leave-active { transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out); }
.wr-enter-from, .wr-leave-to { opacity: 0; transform: translateY(12px); }
</style>
