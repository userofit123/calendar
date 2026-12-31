// Reading a calendar on a CalDAV server: its events' files for a stretch of days, from the whole calendar read once, or
// stretch by stretch when it is too big for that.
import { repeatingObjects, wholeCalendar, calendarObjects } from "./caldav.js";
import { tls } from "./davServers.js";

// How long the whole calendar is kept, and its repeating events.
const WHOLE_MS = 2 * 60_000, REPEAT_MS = 10 * 60_000;

export function createDavRead({ request, store, servers, cache }) {
  const { read, write, credsOf } = store, { where, pin } = servers, { tidyLater } = cache;
  // A calendar's events for a stretch of time: what its server sends for it, and every repeating event of it besides,
  // worked out here (a server can miss repeats in later years: R's yearly birthdays showed their first year only).
  // The repeating ones are kept a while (REPEAT_MS) and read again after any change made through Calendar.
  const repeating = new Map(); // `${user}:${source}` → { at, list }
  const whole = new Map(); // `${user}:${source}` → { at, used, list } (a whole calendar), or false: too big, read by stretches
  const changes = new Map(); // `${user}:${source}` → how often it changed here: what was asked before a change isn't kept after it
  const outdated = (k) => { changes.set(k, (changes.get(k) ?? 0) + 1); repeating.delete(k); whole.delete(k); };
  cache.alsoTidy((idle) => {
    for (const [k, w] of whole) if (w.list && !w.job && idle(w.used)) whole.delete(k);
    return [...whole.values()].some((w) => w.list);
  });
  async function davObjects(u, src, from, to, fresh = false) {
    // the whole calendar, read once and kept a while (WHOLE_MS) for every stretch of days: scrolling asks it nothing
    // new (one read at a time: the stretches asked for meanwhile wait for the same one)
    const k0 = `${u}:${src.id}`, before = changes.get(k0);
    await pin(u, src).catch(() => {}); // (not reached: the read below says so, or finds where it moved)
    let w = whole.get(k0);
    if (w !== false) {
      if (!w?.list || fresh || Date.now() - w.at > WHOLE_MS) {
        if (!w?.job || fresh) {
          const job = wholeCalendar(request, src.url, credsOf(src), tls(src));
          w = { ...(w ?? {}), job }; whole.set(k0, w);
          // (an event that is as it was stays the one it was, with what was read from its text)
          const had = new Map((w.list ?? []).map((o) => [o.href, o]));
          job.then((list) => { if (whole.get(k0)?.job === job) whole.set(k0, { at: Date.now(), used: Date.now(), list: list.map((o) => { const x = had.get(o.href); return x?.data === o.data ? Object.assign(x, { etag: o.etag }) : o; }) }); },
            (e) => { if (whole.get(k0)?.job !== job) return; if (/too big/.test(e?.message ?? "")) whole.set(k0, false); else whole.delete(k0); });
          if (whole.size > 200) whole.delete(whole.keys().next().value);
        }
        // (any trouble: by stretches of time, as before, which also finds a calendar server that moved)
        try { await w.job; } catch {}
        w = whole.get(k0);
      }
      if (w?.list) { w.used = Date.now(); tidyLater(); return w.list; }
    }
    const ranged = await davRanged(u, src, from, to);
    const k = `${u}:${src.id}`;
    let r = repeating.get(k);
    if (!r || fresh || Date.now() - r.at > REPEAT_MS) {
      try { r = { at: Date.now(), list: await repeatingObjects(request, src.url, credsOf(src), tls(src)) }; }
      catch (e) { if (e.cutOff && !r) throw e; r = { at: Date.now() - REPEAT_MS + 60_000, list: r?.list ?? [] }; } // (asked again in a minute; what it had stays)
      if (changes.get(k) === before) repeating.set(k, r);
      if (repeating.size > 200) repeating.delete(repeating.keys().next().value);
    }
    const have = new Set(ranged.map((o) => o.href));
    return [...ranged, ...r.list.filter((o) => !have.has(o.href))];
  }
  // A container's address can change when it is recreated: then the calendar is looked for again at its new one
  // (only ever an address Docker gave for the same container), and that is kept.
  async function davRanged(u, src, from, to) {
    const creds = credsOf(src);
    try { return await calendarObjects(request, src.url, creds, from, to, tls(src)); }
    catch (e) {
      if (e.login || e.elsewhere || !src.dav.server) throw e;
      await servers.servers(src.dav.server);
      const base = where.get(src.dav.server);
      if (!base || new URL(base).origin === new URL(src.url).origin) throw e;
      const n = new URL(src.url), b = new URL(base);
      if (n.protocol === "https:" && b.protocol !== "https:") throw e; // (the password never goes on with less than it was given for)
      n.protocol = b.protocol; n.host = b.host;
      const moved = { ...src, url: n.href };
      await pin(u, moved);
      const objects = await calendarObjects(request, n.href, creds, from, to, tls(moved));
      src.url = n.href;
      const all = read(u);
      const saved = all.sources.find((x) => x.id === src.id && x.dav?.server === src.dav.server);
      if (saved) { saved.url = n.href; write(u, all); }
      return objects;
    }
  }
  return { davObjects, outdated };
}
