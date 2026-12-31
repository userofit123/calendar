<script setup>
import { computed, nextTick, ref } from "vue";
import Icon from "../Icon.vue";
import { dayWords, dayAt, dayText } from "../../lib/priore.js";
import { addDays, addMonths, monthDays, startOfDay, startOfWeek, weekStart } from "../../lib/calendar.js";
import { useBack } from "../../core/back.js";
import { keepTab, useFocusBack } from "../../core/focus.js";
import { usePlace } from "../../core/popPlace.js";

// A due date that is changed where it shows: the day in words; pressed, a small picker opens under it (as Priore's
// own): quick choices (today, tomorrow, next week, in a week, in a month), then the month to pick any day.
// value: "YYYY-MM-DD" or "". clearable: an × on the chip, and "No date" in the picker. locked: it only shows.
const props = defineProps({ value: String, variant: { type: String, default: "field" }, clearable: Boolean, busy: Boolean, done: Boolean, prefix: String,
  empty: { type: String, default: "No due date" }, locked: Boolean });
const emit = defineEmits(["pick"]);
const late = computed(() => !props.done && props.value && dayAt(props.value) < new Date().setHours(0, 0, 0, 0));
const words = computed(() => {
  if (!props.value) return props.empty;
  const w = dayWords(props.value);
  return props.prefix ? `${props.prefix} ${/^(Today|Tomorrow|Yesterday)$/.test(w) ? w.toLowerCase() : w}` : w;
});

// ---- the picker
const open = ref(false);
const btn = ref(null);
const pop = ref(null);
usePlace(pop, () => ({ anchor: btn.value, width: 288, exact: true }));
const month = ref(Date.now()); // any day of the month shown
const focusDay = ref(null);
const today = () => startOfDay(Date.now());
async function toggle() {
  if (props.locked || props.busy) return;
  if (open.value) return (open.value = false);
  const at = dayAt(props.value) ?? today();
  month.value = at; focusDay.value = at;
  open.value = true;
  await nextTick();
  pop.value?.querySelector(".pdp-day.focus")?.focus();
}
function pick(v) { open.value = false; if (v !== (props.value || "")) emit("pick", v); btn.value?.focus(); }
useBack(() => open.value, () => (open.value = false));
useFocusBack(pop, open);

const PRESETS = computed(() => {
  const t = today();
  const nextWeek = addDays(startOfWeek(t), 7);
  return [
    { label: "Today", at: t },
    { label: "Tomorrow", at: addDays(t, 1) },
    { label: "Next week", at: nextWeek },
    { label: "In 7 days", at: addDays(t, 7) },
    { label: "In 30 days", at: addDays(t, 30) },
  ].map((p) => ({ ...p, v: dayText(new Date(p.at)), hint: new Date(p.at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) }));
});
const title = computed(() => new Date(month.value).toLocaleDateString(undefined, { month: "long", year: "numeric" }));
const days = computed(() => monthDays(month.value));
const weekNames = computed(() => Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + ((weekStart + i) % 7)).toLocaleDateString(undefined, { weekday: "narrow" })));
const inMonth = (d) => new Date(d).getMonth() === new Date(month.value).getMonth();
const chosen = computed(() => dayAt(props.value));
const dayLabel = (d) => new Date(d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
function shift(n) { month.value = addMonths(month.value, n); focusDay.value = addMonths(focusDay.value, n); }
async function move(n) {
  focusDay.value = addDays(focusDay.value, n);
  if (!inMonth(focusDay.value)) month.value = focusDay.value;
  await nextTick();
  pop.value?.querySelector(".pdp-day.focus")?.focus();
}
function keys(e) {
  if (e.key === "Escape") { e.preventDefault(); open.value = false; btn.value?.focus(); return; }
  if (!e.target.classList?.contains("pdp-day")) return;
  const k = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (k) { e.preventDefault(); move(document.dir === "rtl" && Math.abs(k) === 1 ? -k : k); }
  else if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); shift(e.key === "PageUp" ? -1 : 1); nextTick(() => pop.value?.querySelector(".pdp-day.focus")?.focus()); }
}
</script>

<template>
  <span class="pd" :class="[variant, { late, busy, locked, empty: !value, open }]" @pointerdown.stop @touchstart.stop @click.stop>
    <button ref="btn" type="button" class="pd-b" :disabled="busy || locked" :aria-label="`Due date: ${value ? dayWords(value) : 'none'}`" aria-haspopup="dialog" :aria-expanded="open" @click.prevent.stop="toggle">
      <Icon name="calendar" :size="variant === 'pill' ? 11 : 14" class="pd-i" /><span class="pd-l">{{ words }}</span>
    </button>
    <button v-if="clearable && value && !locked" type="button" class="pd-x" aria-label="No due date" data-tip="No due date" :disabled="busy" @click.stop.prevent="emit('pick', '')"><Icon name="close" :size="11" /></button>
  </span>
  <Teleport to="body">
    <div v-if="open" class="pm-catch" @pointerdown.self="open = false" @click.stop>
      <div ref="pop" class="pdp pop-fit glass-pop" role="dialog" aria-label="Due date" @keydown="keys" @keydown.tab="keepTab">
        <div class="pdp-quick">
          <button v-for="p in PRESETS" :key="p.label" type="button" class="pdp-chip" :class="{ on: p.v === value }" :title="p.hint" @click="pick(p.v)">{{ p.label }}</button>
          <button v-if="value" type="button" class="pdp-chip clear" @click="pick('')">No date</button>
        </div>
        <div class="pdp-head">
          <b>{{ title }}</b>
          <button type="button" class="pdp-nav" aria-label="Previous month" @click="shift(-1)"><Icon name="chevronl" :size="14" /></button>
          <button type="button" class="pdp-nav" aria-label="Next month" @click="shift(1)"><Icon name="chevron" :size="14" /></button>
        </div>
        <div class="pdp-grid" role="grid" :aria-label="title">
          <span v-for="(w, i) in weekNames" :key="'w' + i" class="pdp-wd" aria-hidden="true">{{ w }}</span>
          <div v-for="w in 6" :key="w" class="pdp-week" role="row">
          <button v-for="d in days.slice(w * 7 - 7, w * 7)" :key="d" type="button" class="pdp-day" role="gridcell"
                  :class="{ out: !inMonth(d), today: d === today(), on: d === chosen, past: d < today(), focus: d === startOfDay(focusDay) }"
                  :tabindex="d === startOfDay(focusDay) ? 0 : -1" :aria-label="dayLabel(d)" :aria-selected="d === chosen"
                  @click="pick(dayText(new Date(d)))">{{ new Date(d).getDate() }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style>
.pd { position: relative; display: inline-flex; align-items: center; white-space: nowrap; transition: box-shadow var(--d-hover) ease; }
.pd-b { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; height: 100%; cursor: pointer; min-width: 0; }
.pd-x { all: unset; position: relative; display: grid; place-items: center; width: 18px; height: 18px; margin-inline: 4px -4px; border-radius: 50%; color: var(--tx2); cursor: pointer; }
@media (hover: hover) and (pointer: fine) { .pd-x:hover { background: var(--hover); color: var(--tx); } .pd:not(.locked):hover, .pd.open { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 28%, transparent); } }
html.kbd .pd:has(.pd-b:focus-visible) { box-shadow: inset 0 0 0 2px var(--acc); }
.pd.busy { opacity: .6; }
.pd.locked .pd-b { cursor: default; }
.pd.pill { height: 19px; padding: 0 8px; border-radius: 999px; font-size: var(--fs-label); font-weight: var(--fw-medium); background: color-mix(in srgb, var(--tx) 9%, transparent); color: var(--tx); }
.pd.pill .pd-b { gap: 4px; }
.pd.field { height: 32px; padding: 0 10px; border-radius: var(--r-sm); font-size: var(--fs-small); font-weight: var(--fw-medium); background: color-mix(in srgb, var(--tx) 7%, transparent); color: var(--tx); }
.pd.empty { color: var(--tx2); font-weight: var(--fw-regular); }
.pd.late { background: color-mix(in srgb, var(--down) 16%, transparent); color: var(--down-fg); }
.pd-i { flex: none; opacity: .8; }
@media (pointer: coarse) { .pd.pill { height: 26px; padding: 0 10px; } .pd.field { height: 38px; } .pd-x { width: 28px; height: 28px; } }

/* the picker: quick choices, then the month */
.pdp { position: fixed; padding: 10px; border-radius: var(--r-md); display: grid; gap: 10px; }
.pdp-quick { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--ol); }
.pdp-chip { all: unset; box-sizing: border-box; height: 28px; padding: 0 10px; border-radius: 999px; cursor: pointer; font-size: var(--fs-small); font-weight: var(--fw-medium);
  background: color-mix(in srgb, var(--tx) 8%, transparent); color: var(--tx); transition: background-color var(--d-hover) ease; }
.pdp-chip.on { background: color-mix(in srgb, var(--acc) 22%, transparent); color: var(--acc); }
.pdp-chip.clear { background: none; color: var(--tx2); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 16%, transparent); }
.pdp-head { display: flex; align-items: center; gap: 2px; padding-inline: 6px 0; }
.pdp-head b { flex: 1; font-size: var(--fs-body); font-weight: var(--fw-medium); }
.pdp-nav { all: unset; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; cursor: pointer; color: var(--tx2); }
.pdp-nav:dir(rtl) .icon { scale: -1 1; }
.pdp-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.pdp-week { display: contents; } /* (a row for screen readers; the grid places its days) */
.pdp-wd { display: grid; place-items: center; height: 24px; font-size: var(--fs-label); color: var(--tx3); }
.pdp-day { all: unset; box-sizing: border-box; display: grid; place-items: center; aspect-ratio: 1; border-radius: 50%; cursor: pointer;
  font-size: var(--fs-small); font-variant-numeric: tabular-nums; color: var(--tx); transition: background-color var(--d-hover) ease; }
.pdp-day.past { color: var(--tx2); }
.pdp-day.out { color: var(--tx3); }
.pdp-day.today { color: var(--acc); font-weight: var(--fw-semibold, 600); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--acc) 55%, transparent); }
.pdp-day.on { background: var(--acc); color: var(--on); font-weight: var(--fw-semibold, 600); box-shadow: none; }
@media (hover: hover) and (pointer: fine) {
  .pdp-chip:not(.on):hover, .pdp-nav:hover { background: var(--hover); color: var(--tx); }
  .pdp-day:not(.on):hover { background: var(--hover); }
}
:is(.pdp-chip, .pdp-nav, .pdp-day):focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--acc); }
@media (pointer: coarse) { .pdp-chip { height: 36px; padding: 0 14px; } .pdp-nav { width: 40px; height: 40px; } }
</style>
