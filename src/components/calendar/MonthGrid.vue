<script setup>
import { clockNow } from "../../core/today.js";
import PrioreMark from "./PrioreMark.vue";
import { hebrewDays, dimmed, dimPast, nowMin } from "../../core/viewPrefs.js";
import { hebrewDate } from "../../lib/hebrewDate.js";
import { isPrioreEvent } from "../../lib/priore.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useDayDrag } from "../../lib/dayDrag.js";
import { shiftedDays } from "../../lib/calendarMove.js";
import { monthDays, dayMap, isLong, span, timeOn, colorOf, sameDay, startOfDay, startOfWeek, weekStart, addDays, addMonths } from "../../lib/calendar.js";

// A month as six weeks of days, each with as many of its events as fit. Used by the Calendar app and by a calendar
// widget made big. Days outside the month are quieter; today's number sits in the accent.
// canMove(ev): an event that can be dragged to another day (then shift(ev, days) says where it was dropped).
// dots: a phone's month: each day a number and up to three dots in its calendars' colours (its events are listed under
// the month), roomy rows, no lines, and no sixth week that is all next month.
const props = defineProps({ month: Number, events: Array, selected: Number, rows: { type: Number, default: 3 }, compact: Boolean, dots: Boolean, noMore: Boolean, canMove: Function, min: Number, scroll: Boolean, held: Boolean });
// scroll: the weeks as one page that scrolls (the month view, on a computer and a phone), not a month at a time. view: the month mostly
// in sight changed (its first day); range: the days near what's in sight, to read their events ([from, to)).
// min: days before it are shown dimmed and can't be picked (a form's end day).
// held: the weeks keep their size and the days their room (a phone's form open over the month: its keyboard makes the
// page short, and the days behind the form shrank to "3 more", R); measured again when let go.
// pick: a day clicked (or Enter); move: the arrow keys went to a day (the view follows it to another month); open: an event.
// add: a new event on that day (the + a day shows while pointed at, or the + key on a day)
const emit = defineEmits(["pick", "move", "open", "shift", "add", "view", "range", "more"]);
const today = computed(() => startOfDay(clockNow.value)); // (moves on at midnight: core/today.js)
// How many events a day shows: as many as its cell has room for (measured), so the "N more" line is never cut off.
// Until the grid has been measured, `rows`.
const body = ref(null);
const room = ref(null);
const PIP = 5, PIP_GAP = 3; // calendar.css .mg-pips
// A phone's page of weeks keeps both of its looks drawn, the event rows (day closed) and the dots (a day open under it),
// and a day opening or closing switches between them by style alone (calendar.css: .mg.both): nothing is rebuilt
// while the weeks glide, so the glide keeps every frame (R: it was choppy). Each look's room is kept apart (rooms).
const both = computed(() => props.scroll && narrow);
const rooms = ref({ closed: null, open: null });
const metrics = { closed: null, open: null }; // a look's day: its padding, gap, number's height, an event row's height
// (whole pixels: a fraction of a pixel's difference fits no more or fewer rows, and isn't worth drawing the page again)
// cellH: a day's full height (its edge too, which takes room from its inside)
const roomFrom = (m, cellH) => {
  const free = Math.floor(cellH - m.edge - m.pad - m.n);
  const pips = Math.max(0, Math.floor((free - m.gap + PIP_GAP) / (PIP + PIP_GAP))) * Math.max(1, Math.floor((m.w - 4 + PIP_GAP) / (PIP + PIP_GAP)));
  // (the "N more" row is a row like an event's, R: as tall as one, never shorter than its words)
  return { free, step: m.evH + m.gap, more: Math.max(16, m.evH) + m.gap, pips };
};
const same = (a, b) => !!a && !!b && a.free === b.free && a.step === b.step && a.more === b.more && a.pips === b.pips;
// cellH: the height the days will have (see sized), instead of the height they have now
// The line under the weekday names (R, three times): the weekday names end on a whole dot of the screen, so the line
// and the weeks under it do too, wherever the month sits and however the screen scales. Ending part way through a dot,
// the weeks' first part-dot showed as a sliver along the line, a second, darker line.
function snapHead() {
  const h = root.value?.querySelector(":scope > .mg-head");
  if (!h) return;
  const was = parseFloat(h.style.getPropertyValue("--head-fix")) || 0, r = devicePixelRatio || 1;
  // (a tenth of a dot past the whole one: positions are kept to 1/64 of a CSS pixel, and landing just short of a dot
  // the weeks were cut at the dot before the line's, 0.4.19 checks)
  const end = (h.getBoundingClientRect().bottom - was) * r;
  let to = Math.ceil(end) + 0.1; if (to - 1 >= end) to -= 1;
  const fix = (to - end) / r;
  if (Math.abs(fix - was) > 0.005) h.style.setProperty("--head-fix", `${fix.toFixed(4)}px`);
}
function measure(cellH) {
  if (held != null && cellH == null) return;
  if ((props.held || keyHeld) && cellH == null) return; // (not while a phone's day opens or closes: see sized)
  // (nor while the dots and rows change into each other: the days' room changes on the way, and a dot or row that came
  // or went meanwhile had no place in the change, R: dots left behind, or stuck part way. Measured after it, morphEnd.)
  if (morphs.length) return;
  // a day in sight (on the page of weeks the ones out of sight aren't laid out, so their sizes can't be read)
  const b = body.value, cells = b?.children?.length ? b.querySelectorAll(".mg-day") : [];
  if (!b) return; // (gone: another view took its place before the frame came)
  const at = props.scroll && rowH.value ? Math.min(cells.length - 1, Math.max(0, Math.round(b.scrollTop / rowH.value) * 7)) : 0;
  const cell = cells[at], n = cell?.querySelector(".mg-n");
  if (!cell || !n || !n.offsetHeight) return;
  const cs = getComputedStyle(cell), gap = parseFloat(cs.rowGap) || 0;
  const evH = parseFloat(getComputedStyle(body.value).getPropertyValue("--ev-h")) || 24;
  const m = { pad: parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom), n: n.offsetHeight, gap, evH, w: cell.clientWidth, edge: cell.offsetHeight - cell.clientHeight };
  // (on the page of weeks, a day is a week's height: read while the weeks are still changing size, its own height
  // would be on its way and draw the page again for nothing)
  const r = roomFrom(m, cellH ?? (props.scroll && rowH.value ? rowH.value : cell.offsetHeight));
  if (both.value) {
    const look = props.noMore ? "open" : "closed";
    metrics[look] = m;
    // (where the dots begin: under the day's number, calendar.css .mg.both .mg-pips)
    body.value.style.setProperty("--pips-top", `${parseFloat(cs.paddingTop) + m.n + gap}px`);
    if (!same(rooms.value[look], r)) rooms.value = { ...rooms.value, [look]: r };
    return;
  }
  if (!same(room.value, r)) room.value = r;
}
const fits = (count) => {
  const r = room.value;
  if (!r) return Math.min(count, props.rows);
  if (count * r.step <= r.free) return count;
  return Math.max(0, Math.floor((r.free - (props.noMore ? 0 : r.more)) / r.step));
};
// ---- One page of weeks (scroll) ----
// A stretch of weeks is drawn (WIN of them), the month in view about in its middle; scrolled near either end, more weeks
// come on that side (and as many go from the other, so the page stays light), the view staying where it was.
// (a phone draws fewer at a time: drawing them all at once held its screen up for a moment, R)
const narrow = typeof innerWidth === "number" && innerWidth < 700;
const WIN = narrow ? 22 : 60, MORE = narrow ? 8 : 26, NEAR = narrow ? 4 : 8;
const first = ref(0); // the first week drawn (its first day)
const rowH = ref(0); // a week's height: a fifth of what's in sight
const firstOf = (t) => { const d = new Date(t); d.setDate(1); return startOfDay(d.getTime()); };
const weekOf = (t) => startOfWeek(t);
const wks = (a, b) => Math.round((b - a) / (7 * 86_400_000));
if (props.scroll) first.value = addDays(weekOf(firstOf(props.month)), -MORE * 7);
const dayList = computed(() => (props.scroll ? Array.from({ length: WIN * 7 }, (_, i) => addDays(first.value, i)) : monthDays(props.month)));
const fitsIn = (r, count) => {
  if (!r) return Math.min(count, props.rows);
  if (count * r.step <= r.free) return count;
  return Math.max(0, Math.floor((r.free - r.more) / r.step));
};
// each drawn day's events, found in one pass over them (not a pass per day: with a few hundred events, hundreds of
// days made that the slowest part of drawing the month, audit 2026-12-19)
const byDay = computed(() => { const l = dayList.value; return dayMap(props.events ?? [], l[0], addDays(l[l.length - 1], 1)); });
const NONE = Object.freeze([]);
const days = computed(() => dayList.value.map((d) => {
  const list = byDay.value.get(d) ?? NONE;
  if (both.value) {
    // both looks: the rows for a closed day's room, the dots for an open one's
    const rc = rooms.value.closed, ro = rooms.value.open, shown = fitsIn(rc, list.length);
    const roomForMore = !rc || rc.free >= rc.more;
    return { d, list, shown, more: !roomForMore ? 0 : list.length - shown, colors: [], pips: list.slice(0, ro ? ro.pips : 4).map((e) => colorOf(e.color)) };
  }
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
  ro = new ResizeObserver(() => { snapHead(); measure(); });
  ro.observe(body.value);
});
// measured again once the weeks have their height and the events have come: the first look can come before either,
// and nothing changes size after them, so a phone's month drew every event of a busy day, cut off, with no "N more"
// (found checking R's "N more" row; fixed itself only when the window changed size)
watch(() => [rowH.value, props.events], () => { if (!props.compact) nextTick(() => requestAnimationFrame(() => body.value && measure())); });
onBeforeUnmount(() => ro?.disconnect());
const weeks = computed(() => Array.from({ length: days.value.length / 7 }, (_, i) => days.value.slice(i * 7, i * 7 + 7)).filter((w, i) => !props.dots || i < 5 || w.some((x) => inMonth(x.d))));
const inMonth = (d) => { const a = new Date(d), b = new Date(props.month); return a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear(); };
// the 1st of each month says its month too ("Jan 1"), on the page of weeks
const monthShort = new Intl.DateTimeFormat(undefined, { month: "short" });
// (one formatter kept, not one made per day per drawing: audit 2026-12-19, ~20ms a drawing on the desktop's page)
const addName = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const dayNum = (d) => { const t = new Date(d); return props.scroll && t.getDate() === 1 ? `${monthShort.format(t)} 1` : t.getDate(); };

const roomOf = (b) => b.clientHeight; // the room the weeks have
// A week's height for a room: a phone shows 6 weeks, a whole month, whether a day is open under it or not (R: 5 with
// no day open and 6 with one looked like two different calendars; it was 6 both ways until the page of weeks came in);
// a computer, 5 of at least 96px. One rule for every state (e2e: monthStates checks it).
const WEEKS = narrow ? 6 : 5;
// Every week starts on a whole pixel of the screen, the same way each time it comes to the top (R: a double line under
// the weekday names every other snap). With the display scaled (125%, 150%), a week of 130px is 162.5 of the screen's
// pixels, and the page only rests on whole CSS pixels, so every other week the line above it fell half a screen pixel
// off and the line of the week before showed beside it. A computer: a week a whole number of CSS pixels that is also a
// whole number of the screen's (130px at 125% is 162.5: 128 or 132 are whole both ways). A phone: its own pixels.
const ratio = () => globalThis.devicePixelRatio || 1;
const evenStep = (r) => { for (let q = 1; q <= 12; q++) if (Math.abs(q * r - Math.round(q * r)) < 0.01) return q; return 1; };
// the page's height being changed right now: by a finger (its height set on it) or a glide (an animation on it)
const moving = () => { const b = body.value; return !!b && (!!b.style.height || b.getAnimations().length > 0); };
const rowFor = (room) => {
  const r = ratio();
  // (a phone: its weeks share the room, each a whole number of CSS pixels. The page only rests on whole CSS pixels, so
  // then every week comes to the top exactly where the weekday names end (snapHead), and nothing of the week before
  // shows by the line there, R. Weeks on the screen's own pixels instead, 2.625 or 3 a CSS pixel, rested a part of one off.)
  // While a finger or a glide is changing the page's height, though, the weeks share it exactly, so they grow and shrink
  // with it smoothly (whole pixels then moved them a pixel, six for the last week, every few frames: R, in steps).
  if (narrow) return moving() ? room / WEEKS : Math.max(1, Math.round(room / WEEKS));
  const q = evenStep(r);
  return Math.max(Math.ceil(96 / q) * q, Math.round(room / WEEKS / q) * q);
};
let lastView = 0, lastRange = "", frame = 0, steering = 0;
function sizeRows(keepTop) {
  const b = body.value;
  if (!props.scroll || !b || props.held || keyHeld) return;
  // (a phone's day open under it, noMore: six short weeks share the room, as the month's weeks did)
  // (a phone: no least height, so the weeks grow and shrink smoothly with the room as a day's list closes or opens)
  const h = rowFor(roomOf(b));
  if (Math.abs(h - rowH.value) < 0.01) return;
  const top = keepTop ?? held ?? b.scrollTop / (rowH.value || h); // (the same week stays at the top)
  rowH.value = h;
  // (straight onto the grid, not as a CSS variable: a variable is passed down to every day, and changing it each frame
  // of a phone's glide restyled them all, R: choppy). data-row: the same, for the screen checks.
  b.style.gridAutoRows = `${h}px`; b.dataset.row = String(h);
  b.scrollTop = top * h;
}
// what's in sight: the month (the one the middle of the page is in) and the days to read, in 4-week blocks
function looked() {
  frame = 0;
  markEdge();
  if (held != null) return; // (a phone's day opening or closing: nothing to tell until it's over, see held)
  const b = body.value;
  if (!props.scroll || !b || !rowH.value) return;
  const top = b.scrollTop / rowH.value, rows = roomOf(b) / rowH.value;
  const mid = addDays(first.value, Math.floor(top + rows / 2) * 7 + 3);
  const m = firstOf(mid);
  if (m !== lastView && !steering) { lastView = m; emit("view", m); }
  const BLOCK = 4 * 7;
  const from = addDays(first.value, Math.floor((Math.floor(top) - 2) * 7 / BLOCK) * BLOCK);
  const to = addDays(first.value, Math.ceil((Math.ceil(top + rows) + 2) * 7 / BLOCK) * BLOCK);
  const key = `${from}-${to}`;
  if (key !== lastRange) { lastRange = key; emit("range", [from, to]); }
  // near an end: more weeks on that side
  // (with a little give: weeks on whole screen pixels share the room to a part of a pixel, and right at the line the
  // two sides took turns growing, the page jumping back and forth)
  if (top < NEAR - 0.05) grow(-1);
  else if (top + rows > WIN - NEAR + 0.05) grow(1);
}
// A phone's day opening or closing (noMore): the room changes before the weeks do, and the page would be clamped to
// its old end on the way (the weeks then off by a part of one, R). The week at the top is held until the change is over.
let held = null, heldT = 0;
watch(() => props.noMore, () => {
  const b = body.value;
  if (!props.scroll || !b || !rowH.value) return;
  held ??= b.scrollTop / rowH.value;
  // let go when the glide is over (settle, from CalendarApp.vue), not on a clock: on a slow phone the drawing at its start
  // can take most of the glide's time, and measuring the days while they still grow drew the page again on the way (R:
  // choppy). The clock is only in case no glide comes.
  clearTimeout(heldT); heldT = setTimeout(settle, 1500);
  // (each frame meanwhile, sizeRows puts the held week back at the top, once the weeks have their new height: reading the
  // page's place earlier in the frame as well made the browser lay the page out twice a frame, R: choppy)
}, { flush: "pre" });
function settle() {
  clearTimeout(heldT);
  if (held == null) return;
  const top = held;
  held = null;
  // (the weeks' last size first: the glide can end before the page has been told its last height)
  sizeRows(top); looked(); measure();
}
function grow(side) {
  const b = body.value, top = b.scrollTop / rowH.value - side * MORE; // (in weeks: the rows may be changing height)
  first.value = addDays(first.value, side * MORE * 7);
  nextTick(() => { b.scrollTop = top * rowH.value; }); // (once they are drawn: the weeks in sight stay put)
}
function onScroll() { if (!frame) frame = requestAnimationFrame(looked); }
// At rest on a week, the week above's own line sits right at the top of the page, by the line under the weekday names:
// it's left out there, so the two never show together as one thicker or brighter line (R). Only its colour changes.
let edgeEl = null;
function markEdge() {
  const b = body.value;
  if (!props.scroll || !b || !rowH.value) return;
  const k = b.scrollTop / rowH.value, n = Math.round(k), w = n > 0 && Math.abs(k - n) * rowH.value < 1.5 ? b.children[n - 1] : null;
  if (w === edgeEl) return;
  edgeEl?.classList.remove("edge"); w?.classList.add("edge"); edgeEl = w;
}
// ---- The wheel and the touchpad (a computer) ----
// The page comes to rest on a whole week in one smooth glide, never past it and back (R). A mouse wheel's notch glides
// a week on (more notches, more weeks, from where the glide is headed); a touchpad's two fingers move the page as they
// go, and when they stop it glides on to the nearest week (the next one if they were moving fast). Positions are in
// weeks from a fixed day, so more weeks drawn on one side meanwhile (grow) doesn't throw the glide off. A phone's
// finger uses the page's own snap instead (calendar.css).
const EPOCH = startOfWeek(Date.UTC(2000, 0, 2));
const posOf = (b) => wks(EPOCH, first.value) + b.scrollTop / rowH.value; // where the page is, in weeks
const putAt = (b, w) => { b.scrollTop = (w - wks(EPOCH, first.value)) * rowH.value; };
let glideTo = null, glideAnim = 0, padT = 0, padV = 0, padAt = 0;
function glide(to, ms = 220) {
  const b = body.value;
  cancelAnimationFrame(glideAnim);
  const from = posOf(b), t0 = performance.now();
  glideTo = to;
  if (Math.abs(to - from) < 0.002 || matchMedia("(prefers-reduced-motion: reduce)").matches) { putAt(b, to); glideTo = null; return; }
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / ms)), e = 1 - (1 - k) ** 3; // eases out: quick, then settles (a frame stamped before the glide began counts as its start)
    putAt(b, from + (to - from) * e);
    if (k < 1) glideAnim = requestAnimationFrame(step); else glideTo = null;
  };
  glideAnim = requestAnimationFrame(step);
}
function onWheel(e) {
  const b = body.value;
  if (!props.scroll || document.documentElement.classList.contains("phone") || !b || !rowH.value || held != null || e.ctrlKey) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // (sideways: another month, CalendarApp.vue)
  e.preventDefault();
  const px = e.deltaY * (e.deltaMode === 1 ? 19 : e.deltaMode === 2 ? b.clientHeight : 1);
  if (!px) return;
  const notch = e.deltaMode !== 0 || Math.abs(px) >= 50;
  if (notch) {
    // a wheel: a week a notch (a big flick of a fast wheel, a few), on from where it's headed
    const base = glideTo ?? Math.round(posOf(b));
    glide(base + Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / 120)), 240);
    return;
  }
  // a touchpad: the page follows the fingers, then settles
  cancelAnimationFrame(glideAnim); glideTo = null;
  const now = e.timeStamp, dt = Math.max(1, now - padAt);
  padV = 0.6 * padV + 0.4 * (px / dt); padAt = now;
  b.scrollTop += px;
  clearTimeout(padT);
  padT = setTimeout(() => {
    const at = posOf(b), fast = Math.abs(padV) * 1000 / rowH.value > 1.2; // over about a week a second
    glide(fast ? (padV > 0 ? Math.ceil(at) : Math.floor(at)) : Math.round(at), 260);
    padV = 0;
  }, 90);
}
// Go to a month (or a day's month): its first week at the top. smooth: glide there (when it's near). If (ifAway) the
// day is in sight already, nothing moves.
function goTo(t, { smooth = true, ifAway = false } = {}) {
  const b = body.value;
  if (!props.scroll || !b || !rowH.value) return;
  if (ifAway) {
    const row = wks(first.value, weekOf(t)), top = b.scrollTop / rowH.value;
    if (row >= top - 0.01 && row + 1 <= top + roomOf(b) / rowH.value + 0.01) return;
  }
  let row = wks(first.value, weekOf(firstOf(t)));
  if (row < NEAR || row > WIN - NEAR - 6) { first.value = addDays(weekOf(firstOf(t)), -MORE * 7); row = MORE; smooth = false; }
  lastView = firstOf(t);
  clearTimeout(steering); steering = setTimeout(() => (steering = 0), smooth ? 600 : 50);
  nextTick(() => b.scrollTo({ top: row * rowH.value, behavior: smooth && Math.abs(row * rowH.value - b.scrollTop) < 12 * rowH.value ? "smooth" : "auto" }));
}
// A phone's day opening or closing: the page will be bodyPx high once its glide is over. The days are filled for that
// size at once (one drawing, at the start), not frame by frame as they grow, so the glide stays smooth and the event
// rows are ready to fade in as soon as the days have room (R).
function sized(bodyPx) {
  if (!props.scroll) return;
  // (the room inside the page, as sizeRows reads it later: the page's outer height counts its edges too, and a room a
  // little off drew the page again once the glide was over)
  const b = body.value;
  if (b?.clientHeight) bodyPx = b.clientHeight; // (it has its new size at this moment, CalendarApp.vue)
  const rh = rowFor(bodyPx);
  if (both.value) {
    // that look's room, from its day's measures (kept from when it was last shown): no drawing unless it differs
    const look = props.noMore ? "open" : "closed", m = metrics[look];
    if (!m) return;
    const r = roomFrom(m, rh);
    if (!same(rooms.value[look], r)) rooms.value = { ...rooms.value, [look]: r };
    return;
  }
  measure(rh);
}
// A phone's day list opening or closing (R): each day's dots move into a stack, one where each of its event rows goes,
// widen into those rows, and the names come in last, all while the days grow; the other way round as they shrink.
// Measured once as it starts (where each dot and row is in its day), then each dot, row and name gets its own
// animation of how it's drawn (place, size, see-through), held still and set to how far along the change is
// (morphSet, 0 the dots, 1 the rows) by whoever moves the days: nothing is laid out again for it, and nothing else on
// the page is restyled each frame (a page-wide CSS variable did that, choppy on a slow phone).
let morphs = [], morphed = [];
const MORPH_MS = 1000; // (an animation's own length: morphSet places it along it)
function morphStart() {
  const g = root.value, b = body.value;
  if (!both.value || !g || !b) return false;
  if (morphs.length) return true;
  const box = b.getBoundingClientRect(), low = box.top + Math.max(box.height, innerHeight);
  const rtl = getComputedStyle(g).direction === "rtl", plan = [];
  // (reads first, for every day in sight, then the writes: one layout, not one per day)
  for (const w of b.children) {
    // (a week is no box of its own, calendar.css: its first day says where it is)
    const wb = w.firstElementChild?.getBoundingClientRect();
    if (!wb || wb.bottom < box.top || wb.top > low) continue;
    for (const d of w.children) {
      const rows = [...d.querySelectorAll(".mg-ev")], dots = [...d.querySelectorAll(".mg-pips > i")], more = d.querySelector(".mg-more");
      if (!rows.length && !dots.length) continue;
      const rb = rows.map((r) => r.getBoundingClientRect()), cb = d.getBoundingClientRect();
      // (a row's place, and on down from the last one a row's step at a time for the dots past the rows shown)
      const last = rb[rb.length - 1], step = rb.length > 1 ? rb[1].top - rb[0].top : last ? last.height + 1 : 16;
      const mid = last ? last.left + last.width / 2 : cb.left + cb.width / 2, top0 = last ? last.top + last.height / 2 : cb.top + cb.height / 2;
      plan.push({ d, rows, rb, more, past: rows.map((r) => r.classList.contains("past")), bg: rows.map((r) => getComputedStyle(r).backgroundColor), dots: dots.map((x, i) => {
        const o = x.getBoundingClientRect(), r = rb[i], cx = r ? r.left + r.width / 2 : mid, cy = r ? r.top + r.height / 2 : top0 + (i - rb.length + 1) * step;
        return { x, dx: cx - o.width / 2 - o.left, dy: cy - o.height / 2 - o.top, w: o.width, h: o.height, row: !!r, c: getComputedStyle(x).backgroundColor };
      }) });
    }
  }
  const opt = { duration: MORPH_MS, fill: "both" };
  const run = (el, kf) => { const a = el.animate(kf, opt); a.pause(); morphs.push(a); };
  for (const { d, rows, rb, more, past, bg, dots } of plan) {
    d.classList.add("mm");
    const pw = dots[0]?.w || 5, ph = dots[0]?.h || 5;
    for (const o of dots) {
      // every dot moves to its own place in a stack down the day's middle (by .35, R): its row's middle, then gives way
      // to the row (.3 to .4); a dot past the rows shown goes on down the stack, and fades as the rows come
      const at = (k) => `translate(${(o.dx * k).toFixed(2)}px, ${(o.dy * k).toFixed(2)}px)`;
      run(o.x, o.row
        // (at .35 its row takes its place exactly: the same round dot, size and colour, so it's one shape that changes)
        ? [{ offset: 0, transform: at(0), opacity: 1 }, { offset: 0.35, transform: at(1), opacity: 1 }, { offset: 0.351, transform: at(1), opacity: 0 }, { offset: 1, transform: at(1), opacity: 0 }]
        : [{ offset: 0, transform: at(0), opacity: 1 }, { offset: 0.3, transform: at(0.3 / 0.35), opacity: 1 }, { offset: 0.35, transform: at(1), opacity: 0.5 }, { offset: 0.4, transform: at(1), opacity: 0 }, { offset: 1, transform: at(1), opacity: 0 }]);
    }
    rows.forEach((r, i) => {
      // the row is the dot (R): from .35 it starts as that round dot, its size and colour, in the row's middle, and
      // opens out to both sides into the row, its corners and colour turning to the row's own (.35 to .7); its name
      // comes in last. (Cut down to the dot's size, not shrunk: shrunk, a round dot would be squashed.)
      const w = rb[i].width, h = rb[i].height, ix = Math.max(0, (w - pw) / 2), iy = Math.max(0, (h - ph) / 2), o = past[i] ? 0.5 : 1;
      const dot = `inset(${iy.toFixed(2)}px ${ix.toFixed(2)}px ${iy.toFixed(2)}px ${ix.toFixed(2)}px round ${(pw / 2).toFixed(2)}px)`, whole = "inset(0px 0px 0px 0px round 0px)";
      const c = dots[i]?.c || bg[i];
      run(r, [{ offset: 0, clipPath: dot, backgroundColor: c, opacity: 0 }, { offset: 0.35, clipPath: dot, backgroundColor: c, opacity: 0 }, { offset: 0.351, clipPath: dot, backgroundColor: c, opacity: 1 },
        { offset: 0.7, clipPath: whole, backgroundColor: bg[i], opacity: o }, { offset: 1, clipPath: whole, backgroundColor: bg[i], opacity: o }]);
      const n = r.querySelector("b");
      if (n) run(n, [{ offset: 0, opacity: 0 }, { offset: 0.64, opacity: 0 }, { offset: 1, opacity: 1 }]);
    });
    if (more) run(more, [{ offset: 0, opacity: 0 }, { offset: 0.64, opacity: 0 }, { offset: 1, opacity: 1 }]);
    morphed.push(d);
  }
  g.classList.add("morph");
  return true;
}
let played = false;
function morphSet(k) {
  if (played) { for (const a of morphs) { a.pause(); a.playbackRate = 1; a.effect.updateTiming({ duration: MORPH_MS, easing: "linear" }); } played = false; }
  const t = Math.max(0, Math.min(1, k)) * MORPH_MS;
  for (const a of morphs) a.currentTime = t;
}
// The whole change at once, over ms, as the days change size: run by the browser itself, with no work each frame.
// to 1: dots to rows; to 0: rows to dots.
function morphPlay(to, ms, easing = "ease-in-out") {
  played = true;
  for (const a of morphs) {
    a.effect.updateTiming({ duration: ms, easing }); // (the month's height's own curve: one motion, R)
    a.playbackRate = to ? 1 : -1; a.currentTime = to ? 0 : ms; a.play();
  }
}
function morphEnd() {
  for (const a of morphs) a.cancel();
  played = false;
  for (const d of morphed) d.classList.remove("mm");
  morphs = []; morphed = [];
  root.value?.classList.remove("morph");
  measure();
}
defineExpose({ goTo, sized, settle, morphStart, morphSet, morphPlay, morphEnd });
// (let go once the page has its height back: the form closes a moment before the phone's keyboard goes down, and the
// days would shrink for that moment as the form slides away; at most 900ms)
let keyHeld = false, heldH = 0, keyT = 0;
const letGo = () => { clearTimeout(keyT); keyHeld = false; sizeRows(); measure(); };
watch(() => props.held, (v) => {
  const b = body.value;
  if (v) { heldH = b?.clientHeight ?? 0; return; }
  if (b && b.clientHeight < heldH - 2) { keyHeld = true; keyT = setTimeout(letGo, 900); return; }
  nextTick(letGo);
});
let rowRo;
onMounted(() => {
  if (!props.scroll) return;
  // (then the days' room again: the other observer reads it before the weeks have their new height, so a page grown
  // back to its size, after a phone's keyboard went down, kept the room of the short one: "3 more", or no events, R)
  rowRo = new ResizeObserver(() => { if (keyHeld && body.value.clientHeight >= heldH - 2) letGo(); sizeRows(); onScroll(); measure(); });
  rowRo.observe(body.value);
  sizeRows();
  lastView = firstOf(props.month);
  body.value.scrollTop = wks(first.value, weekOf(firstOf(props.month))) * rowH.value;
  looked();
});
onBeforeUnmount(() => { rowRo?.disconnect(); cancelAnimationFrame(frame); clearTimeout(steering); cancelAnimationFrame(glideAnim); clearTimeout(padT); });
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
  <div ref="root" class="mg" :class="{ compact, dotted: dots, scroll, both }" role="grid" :aria-label="new Date(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })">
    <div class="mg-head" role="row"><span v-for="n in names" :key="n.long" role="columnheader" :aria-label="n.long">{{ n.short }}</span></div>
    <div ref="body" class="mg-body" role="rowgroup" @scroll.passive="onScroll" @wheel="onWheel">
      <div v-for="w in weeks" :key="w[0].d" class="mg-week" role="row">
      <div v-for="x in w" :key="x.d" v-memo="[x, inMonth(x.d), x.d === today, selected != null && sameDay(x.d, selected), dropOn?.has(x.d), min != null && x.d < min, x.d === tabDay, !both && noMore, both, compact, dots, hebrewDays, dimPast, nowMin, dd.drag.value, canMove]" class="mg-day" role="gridcell" :data-day="x.d" :tabindex="x.d === tabDay ? 0 : -1" :class="{ out: !inMonth(x.d), today: x.d === today, sel: selected != null && sameDay(x.d, selected), drop: dropOn?.has(x.d), off: min != null && x.d < min }"
        :aria-label="label(x)" :aria-selected="selected != null && sameDay(x.d, selected)" :aria-disabled="min != null && x.d < min ? 'true' : null" @click="cellClick($event, x)" @keydown="onKey($event, x)"
        @pointerdown="holdDay($event, x)" @pointermove="dd.move" @pointerup="dd.up" @pointercancel="dd.cancel">
        <span class="mg-n" :class="{ first: scroll && new Date(x.d).getDate() === 1 }">{{ dayNum(x.d) }}</span>
        <small v-if="hebrewDays && !compact" class="mg-heb" :lang="hebrewDays" aria-hidden="true"><span class="mg-heb-l">{{ hebrewDate(x.d, hebrewDays) }}</span><span class="mg-heb-s">{{ hebrewDate(x.d, hebrewDays, true) }}</span></small>
        <span v-if="dots" class="mg-dots" aria-hidden="true"><i v-for="c in x.colors" :key="c" :style="{ background: c }"></i></span>
        <!-- how many events the day has, at the end of its number's line (none: nothing) -->
        <span v-else-if="!compact && (both || !noMore) && x.list.length" class="mg-cnt" aria-hidden="true">{{ x.list.length }}</span>
        <!-- pointed at (or the day focused), a + in the count's place: a new event on this day -->
        <button v-if="!compact && !dots && (both || !noMore)" type="button" class="mg-add" tabindex="-1" :aria-label="`New event on ${addName.format(x.d)}`" data-tip="New event (+)" @click.stop="emit('add', x.d)"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none" /></svg></button>
        <span v-if="(both || noMore) && x.pips.length" class="mg-pips" aria-hidden="true"><i v-for="(c, i) in x.pips" :key="i" :style="{ background: c }"></i></span>
        <template v-if="!compact && !dots && (both || !noMore)">
          <button v-for="(e, i) in x.list.slice(0, x.shown)" :key="i" type="button" class="mg-ev" :class="{ long: isLong(e), cont: cont(e, x.d), goes: goes(e, x.d), task: e.task, done: e.task && e.done, past: dimmed(span(e).e), lifted: dd.drag.value?.ev === e, movable: !compact && canMove?.(e) }"
            :style="{ '--c': colorOf(e.color) }" @click.stop="openEv(e)" @pointerdown.stop="dd.down(e, x.d, $event)" @pointermove.stop="dd.move" @pointerup.stop="dd.up" @pointercancel.stop="dd.cancel" :data-i="i">
            <i v-if="!isLong(e)" class="mg-dot"></i><span v-if="!isLong(e)" :class="['mg-t', { until: span(e).s < x.d }]">{{ timeOn(e, x.d) }}</span><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="12" />{{ e.title || "(No title)" }}</b>
          </button>
          <button v-if="x.more" type="button" class="mg-more" :aria-label="`${x.more} more on ${new Date(x.d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}: open the day`" @click.stop="emit('more', x.d)" @pointerdown.stop>{{ x.more }} more</button>
        </template>
        <span v-else-if="compact && x.list.length" class="mg-dots"><i v-for="(e, i) in x.list.slice(0, 3)" :key="i" :style="{ background: colorOf(e.color) }"></i></span>
      </div>
      </div>
    </div>
  </div>
</template>
