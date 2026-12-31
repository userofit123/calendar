// What is on a person's calendars: every kind read in its own way (davRead.js, calendarFocus.js, calendarFeed.js,
// calendarLinks.js), kept (calendarCache.js), its repeats worked out, and put together in one list.
import { parseIcs, upcoming, faulty } from "./ics.js";
import { repeatOf } from "./icsEdit.js";
import { joinCalendar } from "./icsFile.js";
import { holidayUrl } from "./holidays.js";
import { offOf, muted, newId, host } from "./calendarStore.js";
import { reason, sizeOf, SOURCE_MS, FAIL_MS } from "./calendarCache.js";
import { certTrouble } from "./davServers.js";
import { str } from "./eventInput.js";

const MAX_RANGE = 120 * 86400_000;
const WORK_STEPS = 1_000_000, WORK_MS = 1500; // working out repeats, for one calendar and stretch of days
// What was read is kept LINK_MS (links) or RANGED_MS (CalDAV, Priore).
const LINK_MS = 5 * 60_000, RANGED_MS = 2 * 60_000;
// One look's answer, at most, by about how many bytes it takes (sizeOf): some 100,000 usual events.
const ANSWER_MAX = 60_000_000;

// CalDAV and Priore calendars are read for a stretch of time: the "home window" (about 6 weeks back to 11 weeks ahead) covers
// this month in the app and every calendar widget, so they share one copy; other months are read on their own.
// The home window, in whole UTC days so it stays the same all day.
const home = (now = Date.now()) => { const d = Math.floor(now / 86400_000) * 86400_000; return [d - 44 * 86400_000, d + 76 * 86400_000]; };

// Events grouped by UID, so each shown event knows its notes and whether it repeats.
// budget: { left, ms } shared by one look at all calendars; only the time spent working out repeats counts.
function expand(groups, from, to, budget, extra = () => ({})) {
  const t0 = Date.now();
  budget.until = t0 + Math.max(0, budget.ms);
  const out = [];
  for (const [uid, list] of groups) {
    const master = list.find((e) => !e.recurrenceId) ?? list[0];
    // changed: some of its days were changed on their own (the form says what turning off repeating does to them)
    const changed = list.some((e) => e !== master && e.recurrenceId && e.status !== "CANCELLED");
    for (const it of upcoming(list, from, to, budget)) out.push({ ...it, uid: uid.slice(0, 1000), rep: !!(master.rrule || master.rdates?.length || list.length > 1), ...(changed ? { changed } : {}), ...extra(master, list) });
  }
  budget.ms -= Date.now() - t0;
  return out;
}
const work = () => ({ left: WORK_STEPS, ms: WORK_MS });
// (skipped: how many of its events can't be shown, their times making no sense)
function grouped(text) {
  const { events } = parseIcs(text);
  const groups = new Map();
  for (const e of events) { const k = e.uid ?? newId(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
  return { groups, skipped: events.filter(faulty).length };
}

export function createEvents({ store, cache, dav, focus, feeds, links, sourceMs = SOURCE_MS, linkMs = LINK_MS, answerMax = ANSWER_MAX }) {
  const { read, findSrc } = store, { keep, hold, used, letGo } = cache, { davObjects } = dav, { feedText } = feeds, { linkText, homeOk } = links;
  // A calendar that went, or changed in another way than its events: nothing of it is kept.
  const forget = (u, id) => { cache.forget(`${u}:${id}:`); dav.outdated(`${u}:${id}`); };
  // Something on it changed: read again, with what was read before still shown until then (calendarCache.js).
  // (its repeating events too, read again with it: a deleted series stayed on screen for 10 minutes, R)
  const stale = (u, id) => { cache.stale(`${u}:${id}:`); dav.outdated(`${u}:${id}`); };

  // A web link's or holiday list's text is read once, not on every look: its events grouped when the text is first
  // seen, and the times worked out for each stretch of days asked for, until the text changes (audit 2026-12-19: 24ms
  // a look for a big holiday list, three looks a screen, and every minute for reminders; on the phone's own account
  // that ran on the screen's thread). A stretch cut short by the time limit says so (cut).
  // (one is cut short alone, never for another calendar's work: each has its own limit. It is tried again in a minute.)
  const texts = new Map(); // text → { id, used, groups, skipped, spans: Map(`from:to` → events) }
  cache.alsoTidy((idle) => { for (const [k, t] of texts) if (idle(t.used)) texts.delete(k); return texts.size > 0; });
  function expandKept(text, from, to) {
    let t = texts.get(text);
    if (!t) {
      t = { ...grouped(text), id: newId(), spans: new Map() };
      texts.set(text, t);
      const drop = (x) => { for (const k of x.spans.keys()) letGo(`${x.id}:${k}`); };
      while (texts.size > 24) { const [old, x] = texts.entries().next().value; texts.delete(old); drop(x); }
    } else { texts.delete(text); texts.set(text, t); } // (the newest at the end: the oldest go first)
    t.used = Date.now();
    const k = `${from}:${to}`, name = `${t.id}:${k}`;
    let out = t.spans.get(k);
    if (!out || (out.cut && Date.now() - out.cut > FAIL_MS)) {
      const budget = work();
      out = expand(t.groups, from, to, budget);
      if (budget.left < 0) out.cut = Date.now();
      t.spans.set(k, out);
      hold(name, sizeOf(out), () => t.spans.delete(k));
      while (t.spans.size > 12) { const old = t.spans.keys().next().value; t.spans.delete(old); letGo(`${t.id}:${old}`); }
    } else used(name);
    return out;
  }

  // One calendar's cache entry for this look: { value, error, job }. value: a list of events (CalDAV, Priore) or iCalendar text.
  function sourceEntry(u, src0, from, to, fresh, tz, byDone = false) {
    const src = src0.kind === "ics" || src0.kind === "focus" ? { ...src0, pub: !homeOk(u) } : src0;
    if (src.kind === "dav" || src.kind === "focus") {
      const [hf, ht] = home();
      const atHome = from >= hf && to <= ht, [f, t] = atHome ? [hf, ht] : [from, to];
      const how = src.kind === "focus" ? ":" + tz + (byDone ? ":done" : "") : "";
      return keep(`${u}:${src.id}:${f}:${t}${how}`, RANGED_MS, async () => {
        if (src.kind === "focus") return focus.focusTasks(src, f, t, tz, byDone);
        const list = [], budget = work();
        list.skipped = 0;
        for (const o of await davObjects(u, src, f, t, fresh).catch((e) => { const why = certTrouble(src, e); throw why ? Object.assign(e, { reason: why }) : e; })) {
          // each time knows its file (ref), and a series how it repeats and which time was its first (to change from there on)
          const { groups, skipped } = (o.read ??= grouped(o.data));
          list.skipped += skipped;
          for (const e of expand(groups, f, t, budget, (m) => ({ ref: { href: o.href, etag: o.etag }, repeat: repeatOf(m),
            first: m.start ? (m.start.allDay ? m.start.day : m.start.at) : null }))) list.push(e);
        }
        list.cut = budget.left < 0;
        return list;
      }, { force: fresh, home: atHome ? `${u}:${src.id}${how}` : null, stretch: !atHome });
    }
    if (src.kind === "feed" || src.kind === "upload") {
      try { return { value: feedText(u, src), error: null, job: null }; } catch (error) { return { value: null, error, job: null }; }
    }
    // a holiday list is read from where that list is now (a list can move to a better source), not the address saved
    const now = holidayUrl(src);
    return keep(`${u}:${src.id}:`, linkMs, () => linkText(now ? { ...src, url: now } : src), { force: fresh });
  }
  function listOf(value, from, to) {
    if (typeof value === "string") return expandKept(value, from, to);
    const list = value.filter((e) => (e.end ?? e.at) >= from - 86400_000 && e.at < to + 86400_000);
    list.cut = value.cut;
    return list;
  }

  const problems = new Map(); // `${user}:${source}` → the last reason (for the calendars sheet)
  const leftOut = new Map(); // `${user}:${source}` → how many of its events can't be shown (for the calendars sheet)
  // What the browser sees of a calendar: never its address (only the host), password or key.
  // problem: why it couldn't be read the last time it was (reason() in calendarCache.js), so the calendars sheet can say.
  // skipped: how many of its events are left out because their times make no sense.
  // (part: it was read, but has too much to show it all)
  const problemOf = (p) => (p === "part" ? { problem: "too-big", part: true } : { problem: p });
  const shown = (x, u) => ({ id: x.id, kind: x.kind, name: x.name, color: x.color, hidden: !!x.hidden, ...(u ? problemOf(problems.get(`${u}:${x.id}`)) : {}), skipped: (u && leftOut.get(`${u}:${x.id}`)) || undefined,
    host: x.kind === "holiday" || x.kind === "feed" || x.kind === "upload" ? undefined : host(x.url), holiday: x.holiday, server: x.dav?.server ?? (x.dav?.address ? `addr:${x.dav.address}` : undefined),
    writable: x.kind === "dav", hasKey: x.kind === "focus" ? !!x.key : undefined, received: x.kind === "feed" ? x.feed?.at ?? null : x.kind === "upload" ? x.at ?? null : undefined });

  // Every shown calendar's events between from and to, soonest first. only: the ids to read (else all that are shown).
  // wait: how long to wait for calendars that have nothing kept yet; those still being read are listed in `pending`.
  // asOf: when each calendar's events here were read (0: none of it yet), so the page knows which don't have a change made since.
  async function events(u, from, to, { only = null, fresh = false, tz = "", wait = sourceMs + 500, byDone = false, max = Infinity } = {}) {
    to = Math.min(to, from + MAX_RANGE);
    const store = read(u);
    const list = store.sources.filter((s) => (only ? only.includes(s.id) : !s.hidden && !muted(store, s)));
    const failed = [], pending = [], asOf = {};
    let out = [];
    // a calendar some of whose events aren't in the answer, there being too many: said, and those there are shown
    const partly = (src) => { problems.set(`${u}:${src.id}`, "part"); if (!failed.some((f) => f.id === src.id)) failed.push({ id: src.id, name: src.name, error: "too-big", part: true }); };
    // so: the calendar's place in the person's order (a day's whole-day events show in that order)
    const place = new Map(store.sources.map((s, i) => [s.id, i]));
    const until = Date.now() + Math.max(0, wait);
    await Promise.all(list.map(async (src) => {
      let c = sourceEntry(u, src, from, to, fresh, tz, byDone);
      // Nothing to show yet, or a newer copy is being read: wait for it, but not past `until`.
      if (c.job && (c.value == null || c.stale)) await Promise.race([c.job, new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())).unref?.())]);
      let cut = false;
      asOf[src.id] = c.value == null ? 0 : c.asOf ?? Date.now();
      if (c.value != null) {
        try { const l = listOf(c.value, from, to); cut = !!l.cut; for (const e of l) out.push({ ...e, src: src.id, color: e.ownColor ?? src.color, so: place.get(src.id) });
          leftOut.set(`${u}:${src.id}`, (typeof c.value === "string" ? texts.get(c.value)?.skipped : c.value.skipped) || 0); }
        catch (e) { c = { error: e }; }
      }
      if (c.error) {
        const why = reason(c.error);
        problems.set(`${u}:${src.id}`, why);
        failed.push({ id: src.id, name: src.name, error: why, ...(c.error.status ? { status: c.error.status } : {}), ...(c.value != null ? { stale: true } : {}) });
      } else if (c.value == null || c.stale) pending.push(src.id);
      else if (cut) partly(src);
      else problems.delete(`${u}:${src.id}`);
    }));
    out.sort((a, b) => a.at - b.at);
    let size = 0;
    const fits = out.findIndex((e) => (size += sizeOf([e])) > max);
    if (fits >= 0) { const left = new Set(out.slice(fits).map((e) => e.src)); out = out.slice(0, fits); for (const s of list) if (left.has(s.id)) partly(s); }
    return { events: out, failed, pending, asOf, sources: store.sources.map((s) => shown(s, u)), off: offOf(store) };
  }

  const routes = {
    // The events between from and to (ms). ?now reads again (not more than every 10 seconds per calendar).
    // ?wait=ms: how long to wait for calendars not read yet (at most 9 s); the ones still coming are in `pending`, to ask again.
    "GET /api/calendar/events": async (req, res, url, send) => {
      const from = Number(url.searchParams.get("from")), to = Number(url.searchParams.get("to"));
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return send(res, 400, { error: "bad-request" });
      const w = Number(url.searchParams.get("wait"));
      const wait = url.searchParams.has("wait") && Number.isFinite(w) ? Math.min(Math.max(w, 0), sourceMs + 1000) : undefined;
      send(res, 200, { ...(await events(req.user.id, from, to, { fresh: url.searchParams.has("now"), tz: str(url.searchParams.get("tz"), 64), wait, byDone: url.searchParams.get("done") === "at", only: url.searchParams.has("only") ? [url.searchParams.get("only")] : null, max: answerMax })), at: Date.now() });
    },
    // A calendar as one .ics file: { name, ics, count } (Settings → Backup). Priore tasks aren't events, so not those.
    // A CalDAV calendar is read whole, from 5 years back to 5 years ahead (a series that started before is in it).
    "GET /api/calendar/export": async (req, res, url, send) => {
      const u = req.user.id, { src } = findSrc(u, String(url.searchParams.get("src") ?? ""));
      if (!src) return send(res, 404, { error: "not-found" });
      if (src.kind === "focus") return send(res, 400, { error: "tasks" });
      try {
        let texts;
        if (src.kind === "dav") {
          const now = Date.now(), Y = 365 * 86400_000;
          texts = (await davObjects(u, src, now - 5 * Y, now + 5 * Y)).map((o) => o.data);
        } else if (src.kind === "feed" || src.kind === "upload") texts = [feedText(u, src)];
        else {
          const at = holidayUrl(src);
          texts = [await linkText(at ? { ...src, url: at } : { ...src, pub: !homeOk(u) })];
        }
        const ics = joinCalendar(texts, src.name);
        send(res, 200, { name: src.name, ics, count: (ics.match(/^BEGIN:VEVENT/gm) ?? []).length });
      } catch (e) { send(res, 502, { error: reason(e) }); }
    },
  };
  return { events, shown, problems, forget, stale, sourceEntry, routes };
}
