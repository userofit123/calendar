// What was read from each calendar, kept for the next look, and given back when it is too much or long unused. It knows
// nothing of kinds of calendar: whoever reads one says under which name to keep it, for how long, and how to read it.

// Why a calendar couldn't be read, as a code the browser puts into words.
export function reason(e) {
  if (e?.reason) return e.reason;
  if (e?.blocked) return "blocked";
  if (e?.login || e?.status === 401 || e?.status === 403) return "login";
  if (e?.status === 404 || e?.status === 410) return "not-found";
  if (e?.elsewhere) return "elsewhere";
  if (/too big/.test(e?.message ?? "")) return "too-big";
  if (/in time/.test(e?.message ?? "")) return "timeout";
  if (e?.status >= 500) return "server-error";
  if (e?.status) return "refused";
  return "unreachable";
}
// what can pass by itself: too slow, not reached, the server's own trouble (5xx)
export const passing = (e) => { const r = reason(e); return r === "timeout" || r === "unreachable" || r === "server-error"; };

// Lists of events are counted by about how many bytes they take (sizeOf). HELD_MAX, HELD_MS: what is kept only to be
// quick, all together, and for how long unused.
const EVENT_SIZE = 400, HELD_MAX = 48_000_000, HELD_MS = 10 * 60_000;
export const sizeOf = (list) => list.reduce((n, e) => n + EVENT_SIZE + (e.title?.length ?? 0) + (e.where?.length ?? 0) + (e.notes?.length ?? 0), 0);
// One calendar may take SOURCE_MS to answer (sourceMs); a failure is kept FAIL_MS.
export const SOURCE_MS = 8000, FAIL_MS = 60_000;

export function createCache({ sourceMs, heldMax = HELD_MAX, heldMs = HELD_MS }) {
  // Every calendar is read on its own and kept (stale-while-revalidate): what was read last shows at once while a
  // newer copy is fetched behind it, and no calendar waits on another. One that takes longer than sourceMs is
  // reported as slow; its answer, if it still comes, is kept for the next look. A failure is kept too (a minute), with
  // its reason, so a calendar that can't be read doesn't make every look wait again.
  const kept = new Map(); // `${user}:${source}:…` → { at, value, asOf, error, job, run, home } (asOf: when the read that gave the value began)
  const KEPT_MAX = 300;
  // (start: how the names of one calendar's copies start, `${user}:${source}:`)
  const forget = (start) => { for (const k of [...kept.keys()]) if (k.startsWith(start)) { kept.delete(k); letGo(k); } };
  // Something on the calendar changed through Calendar: it is read again, but what was read before still shows until
  // the new copy is in (so a list doesn't lose half its events, and its place, for a moment). Its look waits for it.
  // A read already under way asked before the change: its answer no longer counts.
  const stale = (start) => { for (const [k, c] of kept) if (k.startsWith(start)) { c.at = 0; c.stale = c.changed = true; c.run = c.job = null; } };

  // What is kept only to be quick (months other than the home window's, times worked out from a text) is given back:
  // the longest unused first when it is more than HELD_MAX together, and all that wasn't used for HELD_MS.
  const held = new Map(); // key → { size, used, drop }, the longest unused first
  let heldSize = 0, tidying = null;
  function letGo(k) { const h = held.get(k); if (h) { held.delete(k); heldSize -= h.size; } return h; }
  function hold(k, size, drop) {
    letGo(k);
    held.set(k, { size, used: Date.now(), drop }); heldSize += size;
    for (const old of held.keys()) { if (heldSize <= heldMax || held.size < 2) break; letGo(old).drop(); }
    tidyLater();
  }
  const used = (k) => { const h = held.get(k); if (h) { held.delete(k); h.used = Date.now(); held.set(k, h); } };
  // Others that keep something of their own (davRead.js, calendarEvents.js) give it back here too: alsoTidy(fn), where
  // fn(idle) drops what is idle (idle(when it was last used)) and says whether it still keeps anything.
  const others = [];
  const alsoTidy = (fn) => others.push(fn);
  function tidyLater() {
    tidying ??= setTimeout(() => {
      tidying = null;
      const idle = (at) => Date.now() - at >= heldMs;
      for (const [k, h] of held) { if (!idle(h.used)) break; letGo(k).drop(); }
      const more = others.map((fn) => fn(idle));
      if (held.size || more.some(Boolean)) tidyLater();
    }, Math.min(heldMs, 60_000));
    tidying.unref?.();
  }

  // home: this is a calendar's copy of the home window, one of a kind (yesterday's gives way to today's).
  // Every other stretch of days is only kept while it is used (hold). Neither: a link's text.
  function keep(k, freshMs, loader, { force = false, home = null, stretch = false } = {}) {
    let c = kept.get(k);
    if (!c) {
      if (home) for (const [old, x] of kept) if (x.home === home) kept.delete(old);
      c = { at: 0, value: null, error: null, job: null, run: null, home }; kept.set(k, c);
      while (kept.size > KEPT_MAX) { const old = kept.keys().next().value; kept.delete(old); letGo(old); }
    }
    used(k);
    const age = Date.now() - c.at;
    if (!c.job && (!c.at || age >= (c.error ? FAIL_MS : freshMs) || (force && age >= 10_000))) {
      // A newer copy of one already read (it expired, or Refresh asked for it): the look waits for it and lists it as
      // pending until it is in (land() clears this), so a new event shows on this look and not on the one after.
      if (c.value != null) c.stale = true;
      // (one slow answer or one missed connection isn't "Couldn't read" (R): it is asked again at once, and only a
      // second miss in a row is told; a refusal, like a wrong password, is told at once. After a change made here what is
      // kept is known to be old, so until the calendar is read it stays listed as pending)
      const land = (value, error, asOf) => {
        if (error && passing(error) && !c.missed) { c.missed = true; c.at = 0; c.error = null; c.stale = !!c.changed && c.value != null; return; }
        c.missed = !!error; c.at = Date.now(); c.error = error; c.stale = false;
        if (error) return;
        c.value = value; c.asOf = asOf; c.changed = false;
        if (stretch && kept.get(k) === c) hold(k, sizeOf(value), () => kept.delete(k));
      };
      // One read at a time: one that is slower than sourceMs goes on, and the next look waits for the same one.
      if (!c.run) {
        const run = (c.run = {}), asOf = Date.now();
        const end = (value, error) => { if (c.run === run) { c.run = null; land(value, error, asOf); } };
        run.done = loader().then((v) => end(v, null), (e) => end(null, e));
      }
      const run = c.run;
      const job = (c.job = new Promise((resolve) => {
        const t = setTimeout(() => { if (c.run === run) land(null, slow()); resolve(); }, sourceMs);
        run.done.then(() => { clearTimeout(t); resolve(); });
      }).finally(() => { if (c.job === job) c.job = null; }));
    }
    return c;
  }
  const slow = () => Object.assign(new Error("didn't answer in time"), { reason: "timeout" });
  return { keep, forget, stale, hold, used, letGo, tidyLater, alsoTidy };
}
