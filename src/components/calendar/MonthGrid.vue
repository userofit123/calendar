<script setup>
import PrioreMark from "./PrioreMark.vue";
import { hebrewDays } from "../../core/viewPrefs.js";
import { hebrewDate } from "../../lib/hebrewDate.js";
import { isPrioreEvent } from "../../lib/priore.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useDayDrag } from "../../lib/dayDrag.js";
import { shiftedDays } from "../../lib/calendarMove.js";
import { monthDays, eventsOn, isLong, span, timeOf, colorOf, sameDay, startOfDay, weekStart, addDays, addMonths } from "../../lib/calendar.js";

// A month as six weeks of days, each with as many of its events as fit. Used by the Calendar app and by a calendar
// widget made big. Days outside the month are quieter; today's number sits in the accent.
// canMove(ev): an event that can be dragged to another day (then shift(ev, days) says where it was dropped).
// dots: a phone's month: each day a number and up to three dots in its calendars' colours (its events are listed under
// the month), roomy rows, no lines, and no sixth week that is all next month.
const props = defineProps({ month: Number, events: Array, selected: Number, rows: { type: Number, default: 3 }, compact: Boolean, dots: Boolean, noMore: Boolean, canMove: Function, min: Number });
// min: days before it are shown dimmed and can't be picked (a form's end day).
// pick: a day clicked (or Enter); move: the arrow keys went to a day (the view follows it to another month); open: an event.
// add: a new event on that day (the + a day shows while pointed at, or the + key on a day)
const emit = defineEmits(["pick", "move", "open", "shift", "add"]);
const today = computed(() => startOfDay(Date.now()));
// How many events a day shows: as many as its cell has room for (measured), so the "N more" line is never cut off.
// Until the grid has been measured, `rows`.
const body = ref(null);
const room = ref(null);
const PIP = 5, PIP_GAP = 3; // calendar.css .mg-pips
function measure() {
  const cell = body.value?.querySelector(".mg-day"), n = cell?.querySelector(".mg-n");
  if (!cell || !n) return;
  const cs = getComputedStyle(cell), gap = parseFloat(cs.rowGap) || 0;
  const evH = parseFloat(getComputedStyle(body.value).getPropertyValue("--ev-h")) || 24;
  const free = cell.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - n.offsetHeight;
  // noMore: a dot per event instead (PIP px, PIP_GAP between), as many whole rows of them as the cell holds
  const pips = Math.max(0, Math.floor((free - gap + PIP_GAP) / (PIP + PIP_GAP))) * Math.max(1, Math.floor((cell.clientWidth - 4 + PIP_GAP) / (PIP + PIP_GAP)));
  room.value = { free, step: evH + gap, more: 16 + gap, pips };
}
const fits = (count) => {
  const r = room.value;
  if (!r) return Math.min(count, props.rows);
  if (count * r.step <= r.free) return count;
  return Math.max(0, Math.floor((r.free - (props.noMore ? 0 : r.more)) / r.step));
};
const days = computed(() => monthDays(props.month).map((d) => {
  const list = eventsOn(props.events ?? [], d);
  const shown = props.compact || props.dots || props.noMore ? 0 : fits(list.length);
  const pips = props.noMore ? list.slice(0, room.value ? room.value.pips : 4).map((e) => colorOf(e.color)) : [];
  const colors = props.dots ? [...new Set(list.map((e) => colorOf(e.color)))].slice(0, 3) : [];
  // "N more" only where its line has room (never cut off); noMore: a short grid shows bars only
  const roomForMore = !room.value || room.value.free >= room.value.more;
  return { d, list, shown, more: props.dots || props.noMore || !roomForMore ? 0 : list.length - shown, colors, pips };
}));
let ro;
onMounted(() => {
  if (props.compact || typeof ResizeObserver === "undefined") return;
  ro = new ResizeObserver(measure);
  ro.observe(body.value);
});
onBeforeUnmount(() => ro?.disconnect());
const weeks = computed(() => Array.from({ length: 6 }, (_, i) => days.value.slice(i * 7, i * 7 + 7)).filter((w, i) => !props.dots || i < 5 || w.some((x) => inMonth(x.d))));
const inMonth = (d) => new Date(d).getMonth() === new Date(props.month).getMonth();
const names = computed(() => Array.from({ length: 7 }, (_, i) => {
  const d = new Date(2024, 0, 7 + ((weekStart + i) % 7)); // 2024-01-07 was a Sunday
  return { short: d.toLocaleDateString(undefined, { weekday: props.compact || props.dots ? "narrow" : "short" }), long: d.toLocaleDateString(undefined, { weekday: "long" }) };
}));
// A long event continuing from yesterday is drawn without its left rounding, so it reads as one bar across days.
const cont = (e, d) => isLong(e) && span(e).s < d && new Date(d).getDay() !== weekStart;
const goes = (e, d) => isLong(e) && span(e).e > addDays(d, 1) && new Date(addDays(d, 1)).getDay() !== weekStart;
// Each day's name for screen readers. One formatter for all of them: making one per day (toLocaleDateString with
// options) took most of the month's first drawing on a phone.
const dayName = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const label = (x) => `${dayName.format(x.d)}, ${x.list.length ? `${x.list.length} event${x.list.length > 1 ? "s" : ""}` : "no events"}`;

// Dragging an event to another day: the days it would cover show as the drop zone.
const root = ref(null);
const dd = useDayDrag({
  can: (ev) => !props.compact && !!props.canMove?.(ev),
  dayAt: (x, y) => { const c = document.elementsFromPoint(x, y).find((el) => el.classList?.contains("mg-day") && root.value?.contains(el)); return c ? Number(c.dataset.day) : null; },
  drop: (ev, days) => emit("shift", ev, days),
  // it lands at the top of the day's events (just under the day's number)
  slotAt: (day) => {
    const c = root.value?.querySelector(`.mg-day[data-day="${day}"]`), n = c?.querySelector(".mg-n");
    if (!c || !n) return null;
    const r = c.getBoundingClientRect();
    return { left: r.left + parseFloat(getComputedStyle(c).paddingLeft), top: n.getBoundingClientRect().bottom + 2 };
  },
});
const dropOn = computed(() => { const x = dd.drag.value; return x && x.to !== x.from ? new Set(shiftedDays(x.ev, Math.round((x.to - x.from) / 86400_000))) : null; });
const openEv = (e) => { if (!dd.quiet()) emit("open", e); };
// A phone's month: its events can't be pressed (a tap opens the day), so a finger held on one of them picks it up
// from the day: the event under the finger, by where it is drawn.
function holdDay(e, x) {
  if (e.pointerType !== "touch" || props.compact || props.dots || props.noMore) return;
  const chip = [...e.currentTarget.querySelectorAll(".mg-ev")].find((c) => { const r = c.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2; });
  const ev = chip ? x.list[Number(chip.dataset.i)] : null;
  if (ev) dd.down(ev, x.d, e, chip);
}

// Keys: one day takes Tab (the selected one, else today, else the 1st); the arrows move between days, Home and End go to
// the week's ends, Page Up and Down a month, Enter or Space opens the day.
const tabDay = computed(() => {
  const list = days.value.map((x) => x.d);
  return list.find((d) => props.selected != null && sameDay(d, props.selected)) ?? list.find((d) => d === today.value && inMonth(d)) ?? list.find(inMonth);
});
// Where a pointer can point (a computer), the day's number opens the day and the rest of the day starts a new event on
// it, as in most calendars (R). A tap on a phone, and the small month, open the day.
const pointer = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
function cellClick(e, x) {
  if (dd.quiet()) return; // (the tap that ended a drag)
  if (pointer && !props.compact && !props.dots && !props.noMore && !e.target.closest?.(".mg-n")) emit("add", x.d);
  else emit("pick", x.d);
}
function onKey(e, x) {
  if (e.target !== e.currentTarget) return; // an event's own button
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); emit("pick", x.d); return; }
  if (e.key === "+" && !props.compact) { e.preventDefault(); e.stopPropagation(); emit("add", x.d); return; }
  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
  const col = (new Date(x.d).getDay() - weekStart + 7) % 7;
  const by = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1, ArrowUp: -7, ArrowDown: 7, Home: -col, End: 6 - col }[e.key];
  let to = by != null ? addDays(x.d, by) : e.key === "PageUp" || e.key === "PageDown" ? addMonths(x.d, e.key === "PageUp" ? -1 : 1) : null;
  if (to == null) return;
  e.preventDefault(); e.stopPropagation();
  emit("move", to);
  nextTick(() => root.value?.querySelector(`[data-day="${to}"]`)?.focus());
}
</script>

<template>
  <div ref="root" class="mg" :class="{ compact, dotted: dots }" role="grid" :aria-label="new Date(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })">
    <div class="mg-head" role="row"><span v-for="n in names" :key="n.long" role="columnheader" :aria-label="n.long">{{ n.short }}</span></div>
    <div ref="body" class="mg-body" role="rowgroup">
      <div v-for="(w, wi) in weeks" :key="wi" class="mg-week" role="row">
      <div v-for="x in w" :key="x.d" class="mg-day" role="gridcell" :data-day="x.d" :tabindex="x.d === tabDay ? 0 : -1" :class="{ out: !inMonth(x.d), today: x.d === today, sel: selected != null && sameDay(x.d, selected), drop: dropOn?.has(x.d), off: min != null && x.d < min }"
        :aria-label="label(x)" :aria-selected="selected != null && sameDay(x.d, selected)" :aria-disabled="min != null && x.d < min ? 'true' : null" @click="cellClick($event, x)" @keydown="onKey($event, x)"
        @pointerdown="holdDay($event, x)" @pointermove="dd.move" @pointerup="dd.up" @pointercancel="dd.cancel">
        <span class="mg-n">{{ new Date(x.d).getDate() }}</span>
        <small v-if="hebrewDays && !compact" class="mg-heb" :lang="hebrewDays" aria-hidden="true"><span class="mg-heb-l">{{ hebrewDate(x.d, hebrewDays) }}</span><span class="mg-heb-s">{{ hebrewDate(x.d, hebrewDays, true) }}</span></small>
        <span v-if="dots" class="mg-dots" aria-hidden="true"><i v-for="c in x.colors" :key="c" :style="{ background: c }"></i></span>
        <!-- how many events the day has, at the end of its number's line (none: nothing) -->
        <span v-else-if="!compact && !noMore && x.list.length" class="mg-cnt" aria-hidden="true">{{ x.list.length }}</span>
        <!-- pointed at (or the day focused), a + in the count's place: a new event on this day -->
        <button v-if="!compact && !dots && !noMore" type="button" class="mg-add" tabindex="-1" :aria-label="`New event on ${new Date(x.d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}`" data-tip="New event (+)" @click.stop="emit('add', x.d)"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none" /></svg></button>
        <span v-if="noMore && x.pips.length" class="mg-pips" aria-hidden="true"><i v-for="(c, i) in x.pips" :key="i" :style="{ background: c }"></i></span>
        <template v-if="!compact && !dots && !noMore">
          <button v-for="(e, i) in x.list.slice(0, x.shown)" :key="i" type="button" class="mg-ev" :class="{ long: isLong(e), cont: cont(e, x.d), goes: goes(e, x.d), task: e.task, lifted: dd.drag.value?.ev === e, movable: !compact && canMove?.(e) }"
            :style="{ '--c': colorOf(e.color) }" @click.stop="openEv(e)" @pointerdown.stop="dd.down(e, x.d, $event)" @pointermove.stop="dd.move" @pointerup.stop="dd.up" @pointercancel.stop="dd.cancel" :data-i="i">
            <i v-if="!isLong(e)" class="mg-dot"></i><span v-if="!isLong(e)" class="mg-t">{{ timeOf(span(e).s) }}</span><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="12" />{{ e.title || "(No title)" }}</b>
          </button>
          <span v-if="x.more" class="mg-more">{{ x.more }} more</span>
        </template>
        <span v-else-if="compact && x.list.length" class="mg-dots"><i v-for="(e, i) in x.list.slice(0, 3)" :key="i" :style="{ background: colorOf(e.color) }"></i></span>
      </div>
      </div>
    </div>
  </div>
</template>
