import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { call } from "../../core/server.js";
import { useChanges } from "../../core/live.js";
import { saver } from "../../core/save.js";
import { tick as tickNow } from "../../core/today.js";
import { refreshUpdate } from "../../core/update.js";
import { doneBy, doneParam, showDone, showTasks, withDone } from "../../core/viewPrefs.js";
import { dayMap, failedText, hourOpts, joinPieces, rangePieces, span, startOfDay } from "../../lib/calendar.js";
import { eventCache } from "../../lib/eventCache.js";
import { changedNow, toShow, withSaved } from "../../lib/reading.js";
import { keptJson } from "../../lib/storage.js";
import { toast } from "../../stores/notes.js";

// The calendars in groups by where they come from, in the order of the tabs that add them (Settings > Calendars:
// a calendar server, holidays, a web link, Priore, other apps), each group in the order its calendars were put in.
export const GROUPS = [["dav", "Calendar server"], ["holiday", "Holidays"], ["ics", "Web links"], ["upload", "Uploaded files"], ["focus", "Priore"], ["feed", "Other apps"]];
export const groupOf = (s) => { const i = GROUPS.findIndex(([k]) => k === s.kind); return i < 0 ? GROUPS.length : i; };

// The events and the calendars they come from, read from the server as the days asked for change, and again as they change
// there; with what was read lately, and the copy kept on this device for when the server can't be reached.
// wanted: the days to read, [from, to]; range: the view's own days; forget(): what the search read is out of date.
export function useEvents({ wanted, range, today, forget }) {
  const events = ref([]);
  const sources = ref(null);
  // the switches over the calendars (all of them, and each kind): off hides them, each calendar keeping its own switch
  const off = ref({ all: false, kinds: [] });
  const failed = ref([]);
  const state = ref("wait"); // wait | ok | off (the server can't be reached)
  let asOf = {}; // when each calendar's events on screen were read (lib/reading.js)
  let asked = 0, loading = null; // loading: the latest load, which a Refresh waits for when one takes its place
  // Calendars come in as they are read: the first ask waits a moment, then shows whatever is ready (what was read
  // before shows at once); while some are still coming (`pending`), it asks again, and that ask waits for them.
  // Resolves to false when a newer load took its place before it finished (what is shown is then that one's), and to "missed"
  // when the server didn't answer (what is shown is from before).
  function load(fresh = false) { return (loading = loadNow(fresh)); }
  // After a change made here (or told by the server): the copies kept on this page are dropped and the list asked for
  // again once. Not every calendar read again from its source (that is Refresh's): the server already waits for the one
  // that changed (audit 2026-12-19: each save read every calendar again, twice).
  let changedAt = 0;
  // What is on screen gets the change at once: a next one, or Undo, can come before the answer does.
  function reload() {
    changedAt = Date.now(); cache.clear();
    const [from, to] = wanted.value;
    put(events, changedNow(events.value, asOf, { from, to, sources: sources.value }));
    return load();
  }
  const cache = eventCache(() => wanted.value);
  // Once what's on screen is in, the stretch before it and the one after are read too, when the page is idle, so the
  // next or last month (week, day) shows its events at once.
  let ahead = 0;
  function prefetch(from, to) {
    const n = ++ahead, len = Math.min(to - from, 62 * 86_400_000);
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 200));
    idle(async () => {
      const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
      for (const [a, b] of [[to, to + len], [from - len, from]]) {
        if (n !== ahead || cache.get(a, b)) continue;
        try {
          const rs = await Promise.all(rangePieces(a, b).map(([x, y]) => call(`calendar/events?from=${x}&to=${y}&tz=${tz}${doneParam()}&wait=700`)));
          if (n === ahead && !rs.some((r) => r.pending?.length)) cache.put(a, b, joinPieces(rs.map(withSaved)));
        } catch { return; }
      }
    }, { timeout: 2000 });
  }
  // ---- The saved copy (R) ----
  // Each device keeps last month, this month and next month (repeating events included), so the calendar still shows
  // when its server can't be reached (no internet, the server off). Saved again whenever the server answers, at most
  // every 10 minutes. While it is all there is, the calendar says so and when it was saved; nothing can be changed.
  const SAVED = "calendar:offline";
  const savedCopy = ref(keptJson(SAVED));
  const savedWindow = () => { const t = new Date(today.value); return [new Date(t.getFullYear(), t.getMonth() - 1, 1).getTime(), new Date(t.getFullYear(), t.getMonth() + 2, 1).getTime()]; };
  let savedTry = 0;
  async function saveCopy() {
    if (savedCopy.value && Date.now() - savedTry < 10 * 60_000) return;
    savedTry = Date.now();
    const [a, b] = savedWindow(), tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    try {
      const rs = await Promise.all(rangePieces(a, b).map(([x, y]) => call(`calendar/events?from=${x}&to=${y}&tz=${tz}${doneParam()}&wait=9000`)));
      if (rs.some((r) => r.pending?.length || r.failed?.length)) savedTry = Date.now() - 9 * 60_000; // (a calendar still coming or failing: tried again in a minute, what is there is kept)
      const copy = { at: Date.now(), from: a, to: b, events: joinPieces(rs.map(withSaved)), asOf: Object.assign({}, ...rs.map((r) => r.asOf)), sources: rs[0].sources };
      localStorage.setItem(SAVED, JSON.stringify(copy));
      savedCopy.value = copy;
    } catch { savedTry = Date.now() - 9 * 60_000; }
  }
  // the server can't be reached: the saved copy's events for the days asked (and its calendars, for the side)
  function useSaved(from, to) {
    const c = savedCopy.value;
    if (!c) return;
    if (!sources.value?.length) put(sources, c.sources);
    if (!cache.get(from, to)) { put(events, withSaved(c).filter((e) => { const x = span(e); return x.s < to && x.e > from; })); asOf = c.asOf ?? {}; }
  }
  const savedWhen = computed(() => {
    const at = savedCopy.value?.at;
    if (!at) return "";
    const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", ...hourOpts });
    return startOfDay(at) === today.value ? `today at ${time}` : `${new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} at ${time}`;
  });
  // the days on screen aren't in what was saved at all (another month than last, this or next)
  const pastSaved = computed(() => !!savedCopy.value && (range.value[1] <= savedCopy.value.from || range.value[0] >= savedCopy.value.to));
  // A list put in only when it differs from what is shown: a look that brings back the same (the 2-minute look, coming
  // back to the app, another device's change elsewhere) then draws nothing again (audit 2026-12-19).
  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  function put(r, v) { if (r === events) v = withDone(v); if (!same(r.value, v)) r.value = v; } // eslint-disable-line vue/no-ref-as-operand -- which of the lists it is, not what is in it
  // done tasks shown or not (Settings): the days drawn again from what was kept
  watch([showTasks, showDone], () => load());
  // done tasks moved to when they were done, or back to their due day: asked again (the kept days were the other way)
  watch(doneBy, () => { cache.clear(); savedTry = 0; load(true); });
  async function loadNow(fresh) {
    const [from, to] = wanted.value, n = ++asked;
    if (fresh) cache.clear();
    else { const hit = cache.get(from, to); if (hit) { put(events, hit); if (state.value !== "off") state.value = "ok"; } }
    if (!events.value.length && state.value !== "off") state.value = "wait"; // (the note stays while it is asked again)
    const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    for (let round = 0; round < 4; round++) {
      try {
        // (the server reads at most 120 days per ask: a longer list is asked for in pieces)
        const rs = await Promise.all(rangePieces(from, to).map(([a, b]) => call(`calendar/events?from=${a}&to=${b}&tz=${tz}${doneParam()}&wait=${round ? 9000 : 700}${fresh && !round ? "&now" : ""}`)));
        if (n !== asked) return false;
        const r = rs[0];
        // A calendar still being read for these days (a new stretch while scrolling, Priore's tasks most often) isn't in
        // this answer yet: what it showed stays until its new copy is in, so nothing already on screen goes (R)
        const now = toShow(rs, [events.value, cache.get(from, to) ?? []], asOf, { from, to });
        put(events, now.events); asOf = now.asOf;
        put(failed, rs.length > 1 ? [...new Map(rs.flatMap((x) => x.failed ?? []).map((f) => [f.id, f])).values()] : r.failed);
        put(sources, r.sources); if (r.off && !offBusy) put(off, r.off); put(pending, [...new Set(rs.flatMap((x) => x.pending ?? []))]); state.value = "ok";
        misses = 0; clearTimeout(retryT);
        if (!pending.value.length) { cache.put(from, to, events.value); prefetch(from, to); (window.requestIdleCallback ? requestIdleCallback(() => saveCopy(), { timeout: 3000 }) : setTimeout(saveCopy, 500)); break; }
      } catch (e) {
        if (n !== asked) return false;
        useSaved(from, to);
        // a hiccup isn't "can't reach" (R): the note shows only when the device has no internet, or once the server has
        // missed 3 tries in a row, about 10 seconds, or one for longer than that; until then it is asked again quietly, the saved copy on screen
        const gone = !navigator.onLine || e.data?.error === "timeout" || ++misses >= 3;
        if (gone) state.value = "off";
        // (with the note up it is asked on as well, so the note goes by itself soon after the server is back)
        clearTimeout(retryT); retryT = setTimeout(() => load(), gone ? 15_000 : misses === 1 ? 2000 : 6000);
        return "missed";
      }
    }
    return true;
  }
  const pending = ref([]);
  let misses = 0, retryT = 0;
  // the note's Try again: asked at once, and a miss shows the note again straight away
  const retrying = ref(false);
  async function retryNow() {
    if (retrying.value) return;
    retrying.value = true; misses = 2;
    try { let done = await load(true); while (!done) done = await loading; } finally { retrying.value = false; }
  }
  const backOnline = () => { if (state.value === "off") { misses = 0; load(); } };
  onMounted(() => addEventListener("online", backOnline));
  onBeforeUnmount(() => { removeEventListener("online", backOnline); clearTimeout(retryT); });
  // Refresh: every calendar is read again now (the server reads each one again, at most every 10 seconds), and the
  // button turns until they are all in. A load started meanwhile (another month, the 2-minute look) takes its place;
  // the server makes that one wait for the new copies too, so the button turns until it is done. A calendar that
  // couldn't be read is named in a message.
  const refreshing = ref(false);
  // Refresh as a person asks for it (the top bar's button, R, and a phone's pull): every calendar read again, and a look
  // for a new version of the app too, which is taken when there is one (core/update.js: refreshUpdate).
  function refreshAsked() {
    tickNow(); // (Refresh also catches up with the date: R)
    refreshUpdate().catch(() => {});
    return refresh();
  }
  async function refresh() {
    if (refreshing.value) return;
    refreshing.value = true;
    try { let done = await load(true); while (!done) done = await loading; } finally { refreshing.value = false; }
    forget({ ifRead: true });
    if (state.value === "off") toast("Couldn't refresh your calendars", { message: "The calendar server isn't answering.", level: "warn" });
    else if (failed.value.length) toast(failed.value.every((f) => f.part) ? "Calendars refreshed" : "Couldn't refresh every calendar", { message: `${failedText(failed.value)} See why under Calendars.`, level: "warn" });
  }
  // after a change made here: read again, and what the search read is out of date
  function changed() { reload(); forget(); }
  // Live: a change made through Calendar (here, in a widget, or on another device) shows at once; a change made
  // elsewhere (in Priore, on the phone's calendar) within 2 minutes while the app is on screen, and on coming back to it.
  // (the server tells every open page of a change, this one too: a change this page has just made is already in hand)
  useChanges(["calendar", "priore"], () => { if (Date.now() - changedAt < 2500) return; changed(); });
  let every;
  const again = () => { if (document.visibilityState === "visible") load(); };
  onMounted(() => { every = setInterval(again, 2 * 60_000); document.addEventListener("visibilitychange", again); });
  onBeforeUnmount(() => { clearInterval(every); document.removeEventListener("visibilitychange", again); });
  const shownSources = computed(() => (sources.value ?? []).map((s, i) => [s, i]).sort((a, b) => groupOf(a[0]) - groupOf(b[0]) || a[1] - b[1]).map(([s]) => s));
  const writable = computed(() => shownSources.value.filter((s) => s.writable));
  let offBusy = false;
  const saveOff = saver(async (body) => (await call("calendar/sources/off", { method: "PUT", body })).off, (v, busy) => { put(off, v); offBusy = busy; });
  // every loaded day's events, found once each time the events change (audit 2026-12-19: each day filtered them all)
  const byDay = computed(() => dayMap(events.value));
  const onThe = (d) => byDay.value.get(startOfDay(d)) ?? [];
  // how many things a day holds, for the count beside each day in every view
  const dayCount = (d) => onThe(d).length;

  watch(() => wanted.value.join(), () => load(), { immediate: true });

  return {
    events, sources, shownSources, writable, off, failed, pending, state, onThe, dayCount,
    load, reload, changed, forget, latest: () => loading, saveOff,
    refreshing, refreshAsked, retrying, retryNow, savedCopy, savedWhen, pastSaved,
  };
}
