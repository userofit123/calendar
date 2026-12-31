import { computed, nextTick, ref } from "vue";
import { call } from "../../core/server.js";
import { doneParam } from "../../core/viewPrefs.js";
import { addDays, joinPieces, rangePieces, searchEvents } from "../../lib/calendar.js";

// The search: every calendar, half a year back and a year ahead. Its box is in the top bar (CalendarApp.vue), what it
// finds in the view's place (SearchResults.vue).
// now, today: the time and the day; root: the whole calendar (the focus goes there as it closes); place(): puts the box in
// its place in the bar before it opens; open(event): the first one found, on Enter.
export function useSearch({ now, today, root, place, open }) {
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
  // out of date: read again at the next search (ifRead: only if something was read)
  function forget({ ifRead = false } = {}) { if (ifRead && !pool.value) return; pool.value = null; if (searching.value) loadPool(); }
  function openSearch() {
    place();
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
  function searchEnter() { const e = found.value.next[0] ?? found.value.past[0]; if (e) open(e); }

  return { searching, sq, sqEl, pool, poolState, foundEl, foundCount, foundGroups, openSearch, closeSearch, walkFound, searchEnter, forget };
}
