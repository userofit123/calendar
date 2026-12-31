import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { moves } from "../../core/motion.js";
import { addDays, startOfDay } from "../../lib/calendar.js";

const LIST_STEP = 60, LIST_MAX = 730;
// The days the list reads as it goes to day d: { from, to, top }
export function daysAround(d) { d = startOfDay(d); return { from: addDays(d, -21), to: addDays(d, LIST_STEP), top: d }; }

// The list's days and its scrolling: going to a day, keeping it at the top while more comes in, and reading on near either
// end. ListView.vue draws it; it is here, as the list's days are read (useEvents) before it is on screen.
// win.cview: the view on show; span: the days the list reads (daysAround), changed here; range: the view's days;
// cal: what useEvents gives; today: today's day.
export function useList({ win, span, range, cal, today }) {
  const { state, onThe, load, latest } = cal;
  const todayInSight = ref(true); // (kept as it scrolls: listScroll)
  // Going to a day: read around it if it's beyond what's read, then that day's row at the top.
  const listEl = ref(null);
  let listBusy = false, going = 0, gliding = false;
  // The day the list was put on stays at its top, whatever is read, drawn or taken away above it (a slow calendar, a stretch
  // more, a day taller than the room kept for it), until the person moves the list themselves. null: they did.
  let pin = null, pinned = ""; // pinned: the day's place, the rows' height and the list's own when it was last put there
  const rowsEl = ref(null); // the rows' own box: its size tells of every change of them
  // (the browser keeps things in place too as rows come above; held here, it would move the list a second time)
  function letGo() { pin = null; listEl.value?.style.removeProperty("overflow-anchor"); }
  const MOVES = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Tab"]);
  function listKey(e) { if (win.cview === "agenda" && MOVES.has(e.key) && !e.target.closest?.("input, textarea, select, .cal-panel")) letGo(); }
  onMounted(() => addEventListener("keydown", listKey, true));
  onBeforeUnmount(() => removeEventListener("keydown", listKey, true));
  // Where a day is in the list: its row, or that of the first day after it with something on it
  function dayPlace(d) {
    const box = listEl.value, rows = [...(box?.querySelectorAll(".ca-day[data-day]") ?? [])], row = rows.find((r) => Number(r.dataset.day) >= d) ?? rows.at(-1);
    return row ? row.offsetTop : null; // (the list is its rows' own offsetParent: calendar.css)
  }
  const sizes = (at) => `${at} ${listEl.value.scrollHeight} ${listEl.value.clientHeight}`;
  function holdDay() {
    const at = pin === null || gliding ? null : dayPlace(pin);
    if (at === null) return;
    pinned = sizes(at);
    listEl.value.style.overflowAnchor = "none";
    if (Math.abs(listEl.value.scrollTop - at) >= 1) listEl.value.scrollTop = at;
  }
  const rowsSized = new ResizeObserver(holdDay); // (told before the change is painted, so nothing is seen to move)
  watch([listEl, rowsEl], (els) => { rowsSized.disconnect(); els.forEach((el) => el && rowsSized.observe(el)); }, { flush: "post" });
  onBeforeUnmount(() => rowsSized.disconnect());
  // Read, and on screen: a load whose place a newer one took (the days asked changed meanwhile) is done when that one is
  async function listRead() { let done = await load(); while (!done) done = await latest(); await nextTick(); }
  // (opening: the list has just come, and is read from the start)
  async function listGo(d, { smooth = true, opening = false } = {}) {
    d = startOfDay(d);
    // while it moves to the day, no reading more at either end (that moved it on, a month arrow then skipped months: R)
    const me = ++going, off = () => { if (me !== going) return true; if (pin !== null) return false; going = 0; listScroll(); return true; };
    pin = d; gliding = false;
    span.top = d; // (at once, so another press while it reads on goes on from here)
    // A day can only come to the top with a screen's worth after it: the list goes on until there is (each stretch has at
    // least its months' own lines, so this ends). Without an answer from the server it goes on by those lines alone, and
    // waits for nothing.
    const room = async () => {
      for (let box; me === going && pin !== null && (box = listEl.value) && dayPlace(d) !== null && box.scrollHeight - dayPlace(d) < box.clientHeight;) {
        listGrow(false);
        await (state.value === "ok" ? listRead() : nextTick());
      }
    };
    if (opening || d < span.from || d >= span.to) {
      Object.assign(span, daysAround(d));
      if (state.value === "off") { await nextTick(); await room(); }
      await listRead();
    }
    await nextTick();
    if (off()) return;
    const box = listEl.value;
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
    const box = listEl.value, step = LIST_STEP * (box && box.scrollHeight < 2 * box.clientHeight ? 3 : 1);
    if (back) span.from = addDays(span.from, -step); else span.to = addDays(span.to, step);
    if (!box) return;
    const rows = [...box.querySelectorAll(".ca-day[data-day]")], far = box.clientHeight + 300;
    while (span.to - span.from > LIST_MAX * 86_400_000) {
      const cut = back ? addDays(span.to, -LIST_STEP) : addDays(span.from, LIST_STEP);
      const row = back ? rows.findLast((r) => Number(r.dataset.day) < cut) : rows.find((r) => Number(r.dataset.day) >= cut);
      if (!row) return;
      const y = row.offsetTop - box.scrollTop;
      if (back ? y + row.offsetHeight < box.clientHeight + far : y > -far) return;
      if (back) span.to = cut; else span.from = cut;
    }
  }
  // Near either end, the list reads more: further back keeps the rows in sight where they are.
  async function listMore(back) {
    if (listBusy) return;
    listBusy = true;
    const box = listEl.value, anchor = [...box.querySelectorAll(".ca-day[data-day]")].find((r) => r.offsetTop >= box.scrollTop) ?? null;
    const was = anchor ? anchor.offsetTop - box.scrollTop : 0, st0 = box.scrollTop;
    listGrow(back);
    // (kept in place unless something else moved the list meanwhile, or holds it: going to a day)
    try { await listRead(); if (pin === null && anchor?.isConnected && box.scrollTop === st0) box.scrollTop = anchor.offsetTop - was; }
    finally { listBusy = false; }
    nextTick(listFill); // (and on, until there is a screen's worth below)
  }
  function listScroll(settled = false) {
    const box = listEl.value;
    if (!box || (going && settled !== true)) return;
    // moved while everything else stayed as it was: by the person, some way that no key or finger tells of (a screen reader, find
    // in page). (A day with too little after it to reach the top is held at the list's end)
    const at = pin === null ? null : dayPlace(pin);
    if (at !== null && sizes(at) === pinned && Math.abs(box.scrollTop - Math.min(at, box.scrollHeight - box.clientHeight)) > 2) letGo();
    const top = box.scrollTop;
    const rows = [...box.querySelectorAll(".ca-day[data-day]")];
    const first = rows.find((r) => r.offsetTop + r.offsetHeight > top + 12);
    // (gone to a day, that day stays the month shown: the arrows go on from there)
    if (first && settled !== true && pin === null) span.top = Number(first.dataset.day);
    const t = rows.find((r) => Number(r.dataset.day) === today.value);
    todayInSight.value = !!t && t.offsetTop + t.offsetHeight > top && t.offsetTop < top + box.clientHeight;
    if (box.scrollTop < 300) listMore(true);
    else if (box.scrollTop + box.clientHeight > box.scrollHeight - 300) listMore(false);
  }
  // Opening the list: today at the top.
  watch(() => win.cview, (v) => { if (v === "agenda") listGo(today.value, { smooth: false, opening: true }); else letGo(); });
  onMounted(() => { if (win.cview === "agenda") listGo(today.value, { smooth: false, opening: true }); });
  const days = computed(() => {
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
    const box = listEl.value;
    if (win.cview === "agenda" && box && state.value === "ok" && box.scrollHeight - box.clientHeight - box.scrollTop < box.clientHeight) listMore(false);
  }
  watch(days, () => nextTick(listFill));

  return { listEl, rowsEl, days, todayInSight, go: listGo, scrolled: listScroll, letGo };
}
