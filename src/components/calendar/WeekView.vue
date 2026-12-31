<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import PrioreMark from "./PrioreMark.vue";
import { hebrewDays, dimmed } from "../../core/viewPrefs.js";
import { timeIn, zone2, zoneShort } from "../../core/zone2.js";
import { addDays, byPlace, colorOf, countText, hourOpts, isLong, layoutDay, minutesOf, openAt, span, startOfDay, timeOf, timeOn } from "../../lib/calendar.js";
import { shiftedDays } from "../../lib/calendarMove.js";
import { useDayDrag } from "../../lib/dayDrag.js";
import { hebrewDate } from "../../lib/hebrewDate.js";
import { isPrioreEvent } from "../../lib/priore.js";
import { dragging, onRelease, touchHold } from "../../lib/touchHold.js";

// The week and the day: the days side by side, whole-day events across the top, the others on the hours, where they are
// dragged to another time and a new one is drawn.
// days: the days shown; now: the time now (ms); cal: what useEvents gives; moves: what a drag does (useEventMoves).
const props = defineProps({ days: Array, now: Number, cal: Object, moves: Object });
const emit = defineEmits(["open", "new", "day"]); // open(event), new(day, from, to: minutes), day(day): its own view
const { events, writable, dayCount } = props.cal, moves = props.moves;
const today = computed(() => startOfDay(props.now));

// ---- Week and day: hour rows ----
const HOUR = 56; // px per hour: room for a half-hour event's name at the bigger type
// Whole-day and long events across the top: one bar each, over every day of the week it covers, in as few rows as fit.
const allDay = computed(() => {
  const days = props.days, n = days.length, first = days[0], end = addDays(days[n - 1], 1);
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
const nowTop = computed(() => minutesOf(props.now) * (HOUR / 60));
const grid = ref(null);
// The day grid opens an hour or so before now (else 7:30), never with an event cut in half at the top (D-21). Late in
// the day the browser can't scroll that far, so the point is first kept to what it can reach. Opened before the
// events came: once they come, it opens again, unless the person has scrolled since. (Moved and by a person: the browser
// moves it too, when the hours get taller for a moment, as while the top bar is measured.)
let openedAt = null, handled = false; // handled: a wheel, finger, button or key on the hours since they opened
function open() { handled = false; scrollToNow(); }
function scrollToNow() {
  const g = grid.value;
  if (!g) return;
  const min = (px) => px * 60 / HOUR;
  let at = props.days.some((d) => d === today.value) ? min(nowTop.value - 120) : 7.5 * 60;
  at = Math.max(0, Math.min(at, min(g.scrollHeight - g.clientHeight)));
  const blocks = props.days.flatMap((d) => layoutDay(events.value, d));
  const top = openAt(blocks, at, min(g.clientHeight - 160)); // the now line, 120px under the target, stays in view
  g.scrollTop = Math.max(0, top * HOUR / 60 - (top < at ? 8 : 0));
  openedAt = blocks.length ? null : g.scrollTop;
}
const stillOpening = () => openedAt != null && !(handled && grid.value?.scrollTop !== openedAt);
// (once they are drawn: the whole-day ones across the top leave the hours less room)
watch(events, () => { if (stillOpening()) nextTick(scrollToNow); });
// The search takes this view's place: where the hours stood (null: nobody has scrolled and the events are still to come),
// and back to there after it (null: it opens as usual).
const hoursAt = () => (stillOpening() ? null : grid.value?.scrollTop ?? null);
function scrollBack(top) { if (top == null) open(); else if (grid.value) { grid.value.scrollTop = top; openedAt = null; } }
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
  emit("new", d, m, m + 60);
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
  if (x) { quietUntil = Date.now() + 350; emit("new", x.d, x.a, x.b); }
}
// Dragging an event moves it, in quarter hours and to another day of the week; dragging its bottom edge changes when
// it ends. Mouse or pen at once; a finger after holding still a moment (lib/touchHold.js). Near the top or bottom of the
// hours they scroll along. Only events on a calendar the app writes to that sit inside one day (one time of a
// repeating one). It moves on screen at once, with Undo; if the server says no, it goes back and says why.
const moving = ref(null); // { ev, d, a, b, end } while dragging (end: only its end moves)
const settled = ref(null); // the event just dropped, for a moment (it settles into place)
let moveFrom = null, edgeLoop = 0;
function downEv(ev, e, mode = "move") {
  if (e.button !== 0 || !moves.canMove(ev)) return;
  if (mode === "end") e.stopPropagation();
  const { s, e: end } = span(ev);
  const f = { ev, mode, x: e.clientX, y: e.clientY, top0: grid.value?.scrollTop ?? 0, s, len: Math.max(SNAP, Math.round((end - s) / 60_000)),
    el: e.currentTarget, id: e.pointerId, ci: props.days.indexOf(startOfDay(s)), last: { x: e.clientX, y: e.clientY } };
  // the pointer's moves come here from the start, even when they leave the event at once (its edge is thin)
  if (e.pointerType !== "touch") { moveFrom = f; try { f.el.setPointerCapture(f.id); } catch {} return; }
  touchHold(e, (at) => { if (!f.el.isConnected) return; moveFrom = f; pickUp(f); moveTo(at.clientX, at.clientY); });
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
    moving.value = { ev: f.ev, d: props.days[Math.max(0, f.ci)] ?? startOfDay(f.s), a: from, b, end: true };
    return;
  }
  const colEls = [...(grid.value?.querySelectorAll(".wk-col") ?? [])];
  let ci = colEls.findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
  if (ci < 0) ci = moving.value ? props.days.indexOf(moving.value.d) : f.ci;
  const a = Math.max(0, Math.min(1440 - f.len, from + by));
  moving.value = { ev: f.ev, d: props.days[Math.max(0, ci)], a, b: a + f.len };
}
function upEv() {
  const x = moving.value, f = moveFrom;
  moveFrom = null; moving.value = null;
  cancelAnimationFrame(edgeLoop); edgeLoop = 0;
  removeEventListener("keydown", escMove, true);
  if (f) dragging(false);
  if (!x || !f) return;
  quietUntil = Date.now() + 350;
  const b = new Date(x.d), t = (m) => new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m).getTime();
  const at2 = t(x.a), end2 = t(x.b), ev = x.ev;
  if (at2 === ev.at && end2 === ev.end) return;
  settled.value = ev; setTimeout(() => { if (settled.value === ev) settled.value = null; }, 450);
  moves.retime(ev, at2, end2, x.end);
}
// Other days or another view while an event is held (a key): it is let go of, and stays where it was.
function letGo() { if (moveFrom) { moving.value = null; upEv(); quietTillUp(); } }
watch(() => props.days.join(), () => { letGo(); adDrag.letGo(); });
onBeforeUnmount(letGo);
function clickEv(ev) { if (Date.now() >= quietUntil) emit("open", ev); }

// Dragging an event to another day: in the month, and the week's all-day row (whole-day events and Priore tasks).
const colAt = (x) => { const i = [...(grid.value?.querySelectorAll(".wk-col") ?? [])].findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; }); return i < 0 ? null : props.days[i]; };
const adDrag = useDayDrag({
  can: (ev) => moves.movable(ev) || !!ev.task,
  dayAt: (x) => colAt(x),
  drop: (ev, days) => moves.movable(ev) && moves.shift(ev, days),
  // the day planner: a Priore task let go over the hours becomes a block of time for it, there
  timeAt: (x, y, ev) => {
    if (!ev.task || !writable.value.length || !grid.value) return null;
    const g = grid.value.getBoundingClientRect();
    if (y < g.top || y > g.bottom || colAt(x) == null) return null;
    const m = Math.round(((y - g.top + grid.value.scrollTop) / HOUR) * 60 / 15) * 15;
    return Math.max(0, Math.min(1440 - 60, m));
  },
  place: moves.planTask,
  // it lands in the column it was dropped on, in the row it was in
  slotAt: (day, s) => {
    const c = grid.value?.querySelectorAll(".wk-col")[props.days.indexOf(day)];
    return c ? { left: c.getBoundingClientRect().left + 2, top: s.rect.top } : null;
  },
});
// while a task is over the hours: where its hour would go
const planSlot = computed(() => { const x = adDrag.drag.value; return x?.at != null ? { d: x.to, a: x.at, b: x.at + 60 } : null; });
// the drop zone in the all-day row: the columns the event would cover
const adDrop = computed(() => {
  const x = adDrag.drag.value;
  if (!x || x.to === x.from || x.at != null) return null;
  const on = shiftedDays(x.ev, Math.round((x.to - x.from) / 86400_000)).map((d) => props.days.indexOf(d)).filter((i) => i >= 0);
  return on.length ? { c0: Math.min(...on), c1: Math.max(...on) + 1 } : null;
});
function openBar(ev) { if (!adDrag.quiet()) emit("open", ev); }
const dragText = (x) => { const b = new Date(startOfDay(x.d)), t = (m) => timeOf(new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m)); return `${t(x.a)} – ${t(x.b)}`; };
// Escape: a time being drawn is let go of. (an event being moved: escMove)
function stopDrawing() {
  if (!drag.value) return false;
  dragFrom = null; drag.value = null; quietTillUp();
  return true;
}
defineExpose({ scrollToNow: open, hoursAt, scrollBack, stopDrawing });
</script>

<template>
  <div class="cal-week" :class="{ z2: zone2 }" :style="{ '--cols': days.length, '--hour': HOUR + 'px' }">
    <div class="wk-heads">
      <span class="wk-gut"><template v-if="zone2"><small class="wk-z2">{{ zoneShort(zone2, days[0]) }}</small><small>{{ zoneShort(here, days[0]) }}</small></template></span>
      <button v-for="d in days" :key="d" class="wk-head" :class="{ today: d === today }" @click="emit('day', d)">
        <small>{{ new Date(d).toLocaleDateString(undefined, { weekday: 'short' }) }}</small><b>{{ new Date(d).getDate() }}</b>
        <em v-if="hebrewDays" class="wk-heb" :lang="hebrewDays"><span class="wk-heb-l">{{ hebrewDate(d, hebrewDays) }}</span><span class="wk-heb-s" aria-hidden="true">{{ hebrewDate(d, hebrewDays, true) }}</span></em>
        <em class="day-cnt" :class="{ none: !dayCount(d) }">{{ countText(dayCount(d)) }}</em>
      </button>
    </div>
    <div class="wk-allday">
      <span class="wk-gut">All day</span>
      <div class="wk-adbars">
        <div v-if="adDrop" class="wk-drop" :style="{ gridColumn: `${adDrop.c0 + 1} / ${adDrop.c1 + 1}` }" aria-hidden="true"></div>
        <button v-for="(b, i) in allDay" :key="i" class="mg-ev long" :class="{ task: b.ev.task, done: b.ev.task && b.ev.done, past: dimmed(span(b.ev).e), cont: b.cont, goes: b.goes, lifted: adDrag.drag.value?.ev === b.ev, movable: moves.movable(b.ev) }" :style="{ '--c': colorOf(b.ev.color), gridColumn: `${b.c0 + 1} / ${b.c1 + 1}`, gridRow: b.lane + 1 }"
          @click="openBar(b.ev)" @pointerdown="adDrag.down(b.ev, colAt($event.clientX) ?? days[b.c0], $event)" @pointermove="adDrag.move" @pointerup="adDrag.up" @pointercancel="adDrag.cancel"><b dir="auto"><PrioreMark v-if="isPrioreEvent(b.ev)" :size="12" />{{ b.ev.title || "(No title)" }}</b></button>
      </div>
    </div>
    <div ref="grid" class="wk-grid" @wheel.passive="handled = true" @touchmove.passive="handled = true" @pointerdown.capture="handled = true" @keydown.capture="handled = true">
      <div class="wk-hours" :class="{ two: zone2 }" aria-hidden="true"><span v-for="h in hours" :key="h"><i v-if="zone2 && h" class="wk-z2">{{ timeIn(zone2, new Date(days[0]).setHours(h, 0, 0, 0)) }}</i>{{ hourLabel(h).n }}<small v-if="hourLabel(h).p">{{ hourLabel(h).p }}</small></span></div>
      <div v-for="d in days" :key="d" class="wk-col" :class="{ today: d === today, dragging: drag?.d === d }" @click="clickCol(d, $event)"
        @pointerdown="downCol(d, $event)" @pointermove="moveCol" @pointerup="upCol" @pointercancel="upCol">
        <button v-for="(it, i) in timed(d)" :key="i" class="wk-ev" :class="{ done: it.ev.task && it.ev.done, past: dimmed(span(it.ev).e), short: it.height < 50, movable: moves.canMove(it.ev), lifted: moving?.ev === it.ev, settle: settled === it.ev }" :aria-label="`${it.ev.title || '(No title)'}, ${timeOn(it.ev, d)}`" :style="{ '--c': colorOf(it.ev.color), top: it.top * HOUR / 60 + 'px', height: it.height * HOUR / 60 - 2 + 'px', left: `calc(${it.col} * 100% / ${it.cols})`, width: `calc(100% / ${it.cols} - 4px)` }"
          @click="clickEv(it.ev)" @pointerdown="downEv(it.ev, $event)" @pointermove="moveEv" @pointerup="upEv" @pointercancel="upEv">
          <b dir="auto"><PrioreMark v-if="isPrioreEvent(it.ev)" :size="12" />{{ it.ev.title || "(No title)" }}</b><small v-if="it.height >= 50">{{ timeOn(it.ev, d) }}<template v-if="it.ev.where"> · {{ it.ev.where }}</template></small>
          <!-- its bottom edge: drag to change when it ends -->
          <i v-if="moves.canMove(it.ev) && it.height >= 25" class="wk-end" aria-hidden="true" @pointerdown="downEv(it.ev, $event, 'end')"></i>
        </button>
        <i v-if="d === today" class="wk-now" :style="{ top: nowTop + 'px' }" aria-hidden="true"></i>
        <div v-if="moving?.d === d" class="wk-ghost moving" :style="{ top: 0, translate: `0 ${moving.a * HOUR / 60}px`, height: (moving.b - moving.a) * HOUR / 60 - 2 + 'px', '--c': colorOf(moving.ev.color) }" aria-hidden="true"><b dir="auto">{{ moving.ev.title || "(No title)" }}</b><small>{{ dragText(moving) }}</small></div>
        <div v-if="planSlot?.d === d" class="wk-ghost plan" :style="{ top: planSlot.a * HOUR / 60 + 'px', height: HOUR - 2 + 'px' }" aria-hidden="true"><small>{{ dragText(planSlot) }}</small></div>
        <div v-if="drag?.d === d" class="wk-ghost" :style="{ top: drag.a * HOUR / 60 + 'px', height: (drag.b - drag.a) * HOUR / 60 - 2 + 'px' }" aria-hidden="true"><small>{{ dragText(drag) }}</small></div>
      </div>
    </div>
  </div>
</template>
