<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";
import { addDays, addMonths, monthDays, startOfDay, weekStart } from "../../lib/calendar.js";
import { useBack } from "../../core/back.js";

// The period's name in the top bar, pressed: a picker under it to go anywhere at once. The year (‹ 2026 ›), its twelve
// months, and the chosen month's days; Today to come back. A month goes there at once (the picker stays, to pick a day
// in it); a day goes there and closes it. Keys: arrows move through the days, Page Up/Down a month, Esc closes.
// at: the day on show. anchor: the element it opens under (the period's name).
const props = defineProps({ at: Number, anchor: Object });
const emit = defineEmits(["go", "close"]);
const pop = ref(null);
const today = startOfDay(Date.now());
const focusDay = ref(startOfDay(props.at ?? today));
const month = ref(focusDay.value); // any day of the month on show in the picker
const year = computed(() => new Date(month.value).getFullYear());
const pos = ref({});

onMounted(async () => {
  const r = props.anchor?.getBoundingClientRect?.() ?? { left: innerWidth / 2, width: 0, bottom: 60 };
  const W = Math.min(320, innerWidth - 16);
  pos.value = { width: W + "px", top: r.bottom + 6 + "px", left: Math.max(8, Math.min(r.left + r.width / 2 - W / 2, innerWidth - W - 8)) + "px" };
  await nextTick();
  pop.value?.querySelector(".pdp-day.focus")?.focus();
});
useBack(() => true, () => emit("close"));
// A press anywhere outside closes it, and only that: the click it makes is kept from whatever lies under (a button in
// the top bar, the period's name, which would open it again).
function outside() {
  const eat = (e) => { e.preventDefault(); e.stopPropagation(); };
  addEventListener("click", eat, { capture: true, once: true });
  // (no click may follow, when what was pressed is gone by the release: then nothing is kept from the next one)
  addEventListener("pointerup", () => setTimeout(() => removeEventListener("click", eat, { capture: true })), { capture: true, once: true });
  emit("close");
}

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2023, i, 1).toLocaleDateString(undefined, { month: "short" }));
const monthIs = (i) => new Date(month.value).getMonth() === i;
const yearText = ref("");
watch(year, (y) => (yearText.value = String(y)), { immediate: true });
// a typed year, 1900 to 2200: that year's same month; anything else puts the year back
function typedYear() {
  const y = Number(yearText.value);
  if (!/^\d{4}$/.test(yearText.value) || y < 1900 || y > 2200 || y === year.value) { yearText.value = String(year.value); return; }
  setYear(y - year.value);
}
function setYear(n) { const d = new Date(month.value); d.setFullYear(d.getFullYear() + n); month.value = d.getTime(); emit("go", startOfDay(d.getTime()), "month"); }
function setMonth(i) { const d = new Date(month.value); d.setDate(1); d.setMonth(i); month.value = d.getTime(); focusDay.value = d.getTime(); emit("go", d.getTime(), "month"); }
function shift(n) { month.value = addMonths(month.value, n); focusDay.value = addMonths(focusDay.value, n); }
const days = computed(() => monthDays(month.value));
const weekNames = computed(() => Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + ((weekStart + i) % 7)).toLocaleDateString(undefined, { weekday: "narrow" })));
const inMonth = (d) => new Date(d).getMonth() === new Date(month.value).getMonth();
const dayLabel = (d) => new Date(d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const chosen = computed(() => startOfDay(props.at ?? today));
function pickDay(d) { emit("go", d, "day"); emit("close"); }
async function move(n) {
  focusDay.value = addDays(focusDay.value, n);
  if (!inMonth(focusDay.value)) month.value = focusDay.value;
  await nextTick();
  pop.value?.querySelector(".pdp-day.focus")?.focus();
}
function keys(e) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("close"); return; }
  if (!e.target.classList?.contains("pdp-day")) return;
  const k = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (k) { e.preventDefault(); move(document.dir === "rtl" && Math.abs(k) === 1 ? -k : k); }
  else if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); shift(e.key === "PageUp" ? -1 : 1); nextTick(() => pop.value?.querySelector(".pdp-day.focus")?.focus()); }
}
</script>

<template>
    <div class="pm-catch pp-catch" @pointerdown.self="outside">
      <div ref="pop" class="pdp pp glass-pop" role="dialog" aria-label="Go to a date" :style="pos" @keydown="keys">
        <div class="pdp-head pp-year">
          <button type="button" class="pdp-nav" aria-label="Previous year" @click="setYear(-1)"><Icon name="chevronl" :size="14" /></button>
          <!-- the year can be typed: Enter or leaving it goes there, Esc puts it back, ↑ ↓ step a year -->
          <input class="pp-yin" :value="yearText" inputmode="numeric" pattern="[0-9]*" maxlength="4" aria-label="Year" @input="yearText = $event.target.value.replace(/\D/g, '')" @keydown.enter.prevent="typedYear($event)" @keydown.esc.stop.prevent="yearText = String(year); $event.target.blur()" @keydown.up.prevent="setYear(1)" @keydown.down.prevent="setYear(-1)" @blur="typedYear" />
          <button type="button" class="pdp-nav" aria-label="Next year" @click="setYear(1)"><Icon name="chevron" :size="14" /></button>
        </div>
        <div class="pp-months" role="group" :aria-label="`Months of ${year}`">
          <button v-for="(m, i) in MONTHS" :key="i" type="button" class="pdp-chip" :class="{ on: monthIs(i) }" :aria-pressed="monthIs(i)" @click="setMonth(i)">{{ m }}</button>
        </div>
        <div class="pdp-grid" role="grid" :aria-label="new Date(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })">
          <span v-for="(w, i) in weekNames" :key="'w' + i" class="pdp-wd" aria-hidden="true">{{ w }}</span>
          <button v-for="d in days" :key="d" type="button" class="pdp-day" role="gridcell"
                  :class="{ out: !inMonth(d), today: d === today, on: d === chosen, focus: d === startOfDay(focusDay) }"
                  :tabindex="d === startOfDay(focusDay) ? 0 : -1" :aria-label="dayLabel(d)" :aria-selected="d === chosen"
                  @click="pickDay(d)">{{ new Date(d).getDate() }}</button>
        </div>
        <div class="pp-foot"><button type="button" class="pdp-chip" @click="pickDay(today)">Today</button></div>
      </div>
    </div>
</template>

<style>
/* (the look is the due date picker's, PrioreDue.vue: .pdp-*) */
.pp-catch { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 1); }
.pp-catch.pp-leave-active { pointer-events: none; }
/* the year: exactly the heading it was (.pdp-head b: a line's width, the body size, medium weight, centred), with no
   field look in any state: the app's own input rules (base.css: input, input:focus) are stronger than one class, so
   these name it by three. Pressed, it takes typing, with a caret. */
.pp .pp-year .pp-yin, .pp .pp-year .pp-yin:hover, .pp .pp-year .pp-yin:focus, .pp .pp-year .pp-yin:focus-visible {
  all: unset; flex: 1; min-width: 0; width: auto; height: auto; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; outline: none;
  font-family: inherit; font-size: var(--fs-body); font-weight: var(--fw-medium); line-height: inherit; color: var(--tx); text-align: center; cursor: text; caret-color: var(--acc); }
.pp-months { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding-bottom: 10px; border-bottom: 1px solid var(--ol); }
.pp-months .pdp-chip { text-align: center; }
.pp-foot { display: flex; justify-content: center; padding-top: 2px; }
/* opening, it fades in coming down a little; closing, it fades out going up (CalendarApp.vue: <Transition name="pp">,
   each time, however it closes). No movement when motion is off (the tokens are 0). */
.pp { transform-origin: top center; }
.pp-enter-active .pp { transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out); }
.pp-leave-active .pp { transition: opacity var(--dur-1) ease, transform var(--dur-1) ease; }
:is(.pp-enter-from, .pp-leave-to) .pp { opacity: 0; transform: translateY(-8px); }
@media (pointer: coarse) { .pp .pdp-chip { height: 36px; } }
</style>
