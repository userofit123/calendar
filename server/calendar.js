// The calendars: one list of calendars per person, set up once and the same on every device. Kinds of calendar ("sources"):
//   dav      a calendar on a CalDAV server found here (Radicale, Baïkal, Nextcloud...): read and written.
//   ics      any .ics / webcal link (Google's secret address, Outlook, Proton...): read only.
//   holiday  one of the public holiday lists in holidays.js: read only, picked by switches.
//   focus    tasks with a due date from Priore (app.priore.app) through its API key: read only.
//   feed     events another app sends here (POST /api/calendar/feed with the calendar's own key): read only.
//   upload   the events of an .ics file put in once (POST /api/calendar/upload), named after the file: read only;
//            removing it removes them all.
// Everything secret (addresses, passwords, keys) stays in calendar.json / calendar-<id>.json; the browser gets names,
// (what a feed sent is kept apart, in calendar-feeds/<user>.<id>.ics, so calendar.json stays small: it is read on every request)
// colours and hosts. The CalDAV servers are found among Docker's containers (services.js) and their addresses come only
// from Docker, never from a request, so what a browser sends can't choose where a password goes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { parseIcs, upcoming, faulty, cutText, MAX_TEXT } from "./ics.js";
import { esc, fold, newEvent, changeEvent, removeEvent, repeatOf, sameText, sameWriting, savedAs, showsChange, REPEATS } from "./icsEdit.js";
import { guard, body, bodyJson } from "./net.js";
import { findServices, KINDS } from "./services.js";
import { probe, listCalendars, sameProvider, calendarObjects, repeatingObjects, wholeCalendar, getObject, putObject, deleteObject } from "./caldav.js";
import { COUNTRIES, OTHER, suggestCountry } from "./holidays.js";
import { joinCalendar, splitForImport } from "./icsFile.js";
import { secretBox } from "./secrets.js";
import { savedFile, writeWhole } from "./saved.js";
import { prioreTask, prioreChoices, editBody, prioreSaid, archivedPlaces, inArchived } from "./prioreTask.js";

const HOLIDAYS = [...COUNTRIES, ...OTHER];
export const COLORS = 22; // colours are picked from the app's palette (src/lib/calendar.js), by number, or are a calendar's own
// a new calendar's colour: the next of the offered ones (8-21; 0-7 are the look's, kept only for calendars that have one)
const nextColor = (n) => 8 + (n % (COLORS - 8));
const HEX = /^#[0-9a-f]{6}$/i;
const colorIn = (c) => (typeof c === "string" && HEX.test(c) ? c.toLowerCase() : Number.isInteger(c) ? Math.abs(c) % COLORS : null);
const MAX_SOURCES = 30, MAX_RANGE = 120 * 86400_000;
const WORK_STEPS = 1_000_000, WORK_MS = 1500; // working out repeats, for one calendar and stretch of days
// Lists of events are counted by about how many bytes they take (sizeOf). ANSWER_MAX: one look's answer (some 100,000
// usual events). HELD_MAX, HELD_MS: what is kept only to be quick, all together, and for how long unused.
const EVENT_SIZE = 400, ANSWER_MAX = 60_000_000, HELD_MAX = 48_000_000, HELD_MS = 10 * 60_000;
const sizeOf = (list) => list.reduce((n, e) => n + EVENT_SIZE + (e.title?.length ?? 0) + (e.where?.length ?? 0) + (e.notes?.length ?? 0), 0);
// One calendar may take SOURCE_MS to answer; what was read is kept LINK_MS (links) or RANGED_MS (CalDAV, Priore), a failure FAIL_MS.
const WHOLE_MS = 2 * 60_000, REPEAT_MS = 10 * 60_000, SOURCE_MS = 8000, LINK_MS = 5 * 60_000, RANGED_MS = 2 * 60_000, FAIL_MS = 60_000;
const newId = () => crypto.randomBytes(6).toString("base64url");
const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
const host = (u) => { try { return new URL(u).host; } catch { return ""; } };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// a day there is (30 February has the right shape, and would quietly become 2 March)
const realDay = (d) => { const t = DAY_RE.test(d ?? "") ? Date.parse(d) : NaN; return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
const str = (v, n) => cutText(String(v ?? ""), n);

// ---- Writing iCalendar ----
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const ymd = (s) => s.replace(/-/g, "");

// What an event says, checked: { title, where, notes, allDay, day, endDay } or { ..., at, end } (ms), and when given:
// url, color, guests, alarms (minutes before), zone. Left out, each stays as the event has it (the name, place and
// notes too). null if wrong.
const EMAIL = /^[^\s\p{Cc}@:;,<>"\\]{1,100}@[^\s\p{Cc}@:;,<>"\\]{1,150}$/u;
const ZONE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;
function extrasIn(b) {
  const x = {};
  if (b?.url !== undefined) { const u = str(b.url, 1000).trim(); if (u && !/^https?:\/\/[^\s\p{Cc}]+$/iu.test(u)) return null; x.url = u || null; }
  if (b?.color !== undefined) { const c = str(b.color, 40).trim().toLowerCase(); if (c && !/^([a-z]{3,30}|#[0-9a-f]{6})$/.test(c)) return null; x.color = c || null; }
  if (b?.guests !== undefined) {
    if (!Array.isArray(b.guests) || b.guests.length > 100) return null;
    x.guests = [];
    for (const g of b.guests) {
      const email = str(g?.email, 250).trim(), name = str(g?.name, 100).replace(/[\x00-\x1f"]/g, "").trim();
      if (!EMAIL.test(email)) return null;
      const status = ["accepted", "declined", "tentative", "needs-action"].includes(g?.status) ? g.status : "needs-action";
      x.guests.push({ email, name: name || null, status });
    }
  }
  if (b?.alarms === null) x.alarms = null; // the usual reminders: the event's own are taken away
  else if (b?.alarms !== undefined) {
    if (!Array.isArray(b.alarms) || b.alarms.length > 5 || !b.alarms.every((m) => Number.isInteger(m) && Math.abs(m) <= 4 * 7 * 1440)) return null;
    x.alarms = [...new Set(b.alarms)].sort((a, z) => a - z);
  }
  if (b?.zone) { const z = str(b.zone, 64); if (!ZONE.test(z)) return null; try { new Intl.DateTimeFormat("en", { timeZone: z }); } catch { return null; } x.zone = z; }
  return x;
}
const FIRST = Date.parse("0000-01-01"), LAST = Date.parse("9999-12-31"); // what a calendar file can name: four-digit years
export function eventInput(b) {
  const x = extrasIn(b);
  if (!x) return null;
  const e = { ...x };
  if (b?.title !== undefined) e.title = str(b.title, MAX_TEXT).trim();
  if (b?.where !== undefined) e.where = str(b.where, MAX_TEXT).trim();
  if (b?.notes !== undefined) e.notes = str(b.notes, MAX_TEXT);
  if (b?.allDay) {
    if (!realDay(b.day) || !realDay(b.endDay) || b.endDay <= b.day) return null;
    if (Date.parse(b.endDay) - Date.parse(b.day) > 366 * 86400_000) return null;
    return { ...e, allDay: true, day: b.day, endDay: b.endDay };
  }
  const at = Number(b?.at), end = Number(b?.end);
  if (!(at >= FIRST) || !(end <= LAST) || end < at || end - at > 366 * 86400_000) return null;
  return { ...e, allDay: false, at, end };
}
// a text the person wrote is refused when it is too long, never cut
const tooLong = (b) => [b?.title, b?.where, b?.notes].some((t) => String(t ?? "").length > MAX_TEXT);
const eventLines = (e) => [
  e.allDay ? `DTSTART;VALUE=DATE:${ymd(e.day)}` : `DTSTART:${stamp(e.at)}`,
  e.allDay ? `DTEND;VALUE=DATE:${ymd(e.endDay)}` : `DTEND:${stamp(e.end)}`,
  `SUMMARY:${esc(e.title ?? "")}`,
  ...(e.where ? [`LOCATION:${esc(e.where)}`] : []),
  ...(e.notes ? [`DESCRIPTION:${esc(e.notes)}`] : []),
];
const wrap = (events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", ...events.flat(), "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
export const newIcs = (uid, e, now = Date.now()) => wrap([["BEGIN:VEVENT", `UID:${esc(uid)}`, `DTSTAMP:${stamp(now)}`, ...eventLines(e), "END:VEVENT"]]);
// An event changed in its own text (icsEdit.js), so what Calendar doesn't show is kept.
export const patchIcs = (text, e, now = Date.now()) => changeEvent(text, { scope: "all", e, now }).text;

// Events another app sends as JSON, made into iCalendar so they are read like every other calendar.
// { events: [{ id, title, start: "2026-12-24" | ISO time, end?, allDay?, where?, notes? }] }
export function feedToIcs(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const y of list.slice(0, 2000)) {
    const x = { ...y, title: str(y?.title, 200), where: str(y?.where, 200) };
    const allDay = x?.allDay === true || DAY_RE.test(String(x?.start ?? ""));
    let e;
    if (allDay) {
      const day = String(x.start ?? "").slice(0, 10);
      const next = DAY_RE.test(day) && Date.parse(day) <= LAST ? new Date(Date.parse(day) + 86400_000).toISOString().slice(0, 10) : "";
      e = eventInput({ ...x, allDay: true, day, endDay: DAY_RE.test(String(x.end ?? "")) && x.end > day ? x.end : next });
    } else {
      const time = (v) => (/^\d{4}-\d{2}-\d{2}/.test(v) && !realDay(String(v).slice(0, 10)) ? NaN : Date.parse(v));
      const at = time(x?.start), end = x?.end ? time(x.end) : at;
      e = eventInput({ ...x, allDay: false, at, end });
    }
    if (!e || !e.title) continue;
    out.push(["BEGIN:VEVENT", `UID:${esc(str(x.id, 200) || newId())}`, `DTSTAMP:${stamp(Date.now())}`, ...eventLines(e), "END:VEVENT"]);
  }
  return wrap(out);
}


const FOCUS_URL = "https://app.priore.app";
const PRIORE_TASKS = 10_000, PRIORE_MS = 45_000; // read for one stretch of days, at most
// a task's priority as a rank, so a day's tasks show the urgent ones first (4: none)
const PRI_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

export function createCalendar(dir, opts = {}) {
  const sourceMs = opts.sourceMs ?? SOURCE_MS, linkMs = opts.linkMs ?? LINK_MS; // tests make them short
  const net = guard(opts), { check, get } = net, request = opts.request ?? net.request; // (opts.request: a test's own calendar server)
  const file = (u) => path.join(dir, u === "me" ? "calendar.json" : `calendar-${u}.json`);
  // CalDAV passwords and Priore keys are kept encrypted in the file (secrets.js), and plain only while in use here.
  const box = secretBox(dir);
  // The only two places a saved password or key is taken out to be sent. One that can't be opened now (secrets.js) stops here.
  const usable = (v) => { if (box.locked?.(v)) throw Object.assign(new Error("its password can't be opened without the secret key"), { reason: "locked", login: true, untouched: true }); return v; };
  const credsOf = (src) => ({ user: src.dav.user, pass: usable(src.dav.pass) });
  const keysOf = (src) => ({ authorization: `Bearer ${usable(src.key)}`, accept: "application/json" });
  const sealed = (v) => ({ ...v, sources: v.sources.map((x) => (x.dav?.pass ? { ...x, dav: { ...x.dav, pass: box.seal(x.dav.pass) } } : x.key ? { ...x, key: box.seal(x.key) } : x)) });
  const opened = (v) => { for (const x of v.sources) { if (x.dav?.pass) x.dav.pass = box.open(x.dav.pass); if (x.key) x.key = box.open(x.key); } return v; };
  const files = new Map();
  const saved = (u) => files.get(u) ?? files.set(u, savedFile(file(u), { ok: (v) => Array.isArray(v?.sources) })).get(u);
  const write = (u, v) => saved(u).write(sealed(v));
  // null: nothing saved yet. A file that can't be read at all (a disk error) fails the request, so nothing is written either.
  const exists = (u) => {
    const v = saved(u).read();
    if (saved(u).trouble) throw new Error(`a person's calendars: the file ${saved(u).trouble}`);
    return v ? opened(v) : null;
  };
  const feedDir = path.join(dir, "calendar-feeds");
  const feedFile = (u, id) => path.join(feedDir, `${u}.${id}.ics`);
  const feedText = (u, src) => { try { return fs.readFileSync(feedFile(u, src.id), "utf8"); } catch { return src.feed?.ics ?? ""; } };
  // A person's calendars. holidaysChosen: a person who never chose gets their country's holidays (from the device's
  // time zone) the first time they open the calendar.
  // Switches over the calendars (R): all of them, and each kind (calendar server, holidays, web links, Priore, other
  // apps). Off hides them (and their reminders) without changing each calendar's own switch, which comes back as it was.
  const KINDS = ["dav", "holiday", "ics", "focus", "feed", "upload"];
  const offOf = (store) => ({ all: !!store.off?.all, kinds: (store.off?.kinds ?? []).filter((k) => KINDS.includes(k)) });
  const muted = (store, s) => !!store.off?.all || !!store.off?.kinds?.includes(s.kind);
  function read(u) {
    const had = exists(u);
    if (had) return had;
    const s = { sources: [], holidaysChosen: false };
    saved(u).tryWrite(sealed(s));
    return s;
  }

  // What the browser sees of a calendar: never its address (only the host), password or key.
  // problem: why it couldn't be read the last time it was (see reason() below), so the calendars sheet can say.
  // skipped: how many of its events are left out because their times make no sense.
  // (part: it was read, but has too much to show it all)
  const problemOf = (p) => (p === "part" ? { problem: "too-big", part: true } : { problem: p });
  const shown = (x, u) => ({ id: x.id, kind: x.kind, name: x.name, color: x.color, hidden: !!x.hidden, ...(u ? problemOf(problems.get(`${u}:${x.id}`)) : {}), skipped: (u && leftOut.get(`${u}:${x.id}`)) || undefined,
    host: x.kind === "holiday" || x.kind === "feed" || x.kind === "upload" ? undefined : host(x.url), holiday: x.holiday, server: x.dav?.server ?? (x.dav?.address ? `addr:${x.dav.address}` : undefined),
    writable: x.kind === "dav", hasKey: x.kind === "focus" ? !!x.key : undefined, received: x.kind === "feed" ? x.feed?.at ?? null : x.kind === "upload" ? x.at ?? null : undefined });

  // ---- Calendar servers here ----
  const LOCAL = { insecure: true };
  const hostName = opts.hostName ?? process.env.HOST_NAME ?? "";
  const where = new Map(); // container name → the address its CalDAV answered at
  let boxes = null; // the container list, kept a few seconds
  const containers = async () => {
    if (boxes && Date.now() - boxes.at < 10_000) return boxes.list;
    const list = await opts.containers?.();
    boxes = { at: Date.now(), list };
    return list;
  };
  async function servers(only) {
    let list = [];
    try { list = findServices(await containers(), "caldav", hostName); } catch {}
    if (only) list = list.filter((s) => s.id === only);
    return Promise.all(list.map(async (s) => {
      // All asked at once; the best address that answers wins. A better one that is slow to fail (a container's name
      // outside Docker can take seconds to not resolve) gets a short grace, then the best answer so far wins.
      const stop = new AbortController();
      const tries = s.addresses.map((a) => probe(request, a, { ...LOCAL, signal: stop.signal }).then((state) => ({ state }), () => null));
      const got = new Array(tries.length);
      const r = await new Promise((resolve) => {
        let grace = null;
        const decide = (force) => {
          for (let i = 0; i < got.length; i++) {
            if (got[i] === undefined && !force) return;
            if (got[i]) { clearTimeout(grace); return resolve({ i, ...got[i] }); }
          }
          if (got.every((x) => x !== undefined)) resolve(null);
        };
        tries.forEach((t, i) => t.then((x) => { got[i] = x; if (x && !grace) grace = setTimeout(() => decide(true), 800); decide(false); }));
      });
      try {
        if (r) { where.set(s.id, s.addresses[r.i]); return { id: s.id, name: s.name, product: s.product, state: r.state }; }
        where.delete(s.id);
        return { id: s.id, name: s.name, product: s.product, state: "unreachable" };
      } finally { stop.abort(); }
    }));
  }
  // Where phones and computers reach the same calendars (DAVx⁵, GNOME, Thunderbird): the container's published port.
  async function devices() {
    try {
      return (await containers() ?? []).flatMap((c) => {
        const svc = findServices([c], "caldav", hostName)[0];
        if (!svc) return [];
        const known = KINDS.caldav.find((k) => k.product === svc.product || k.name === svc.product);
        const p = (c.Ports ?? []).find((x) => x.PublicPort && (!known || x.PrivatePort === known.port)) ?? (c.Ports ?? []).find((x) => x.PublicPort);
        return p ? [{ product: svc.product, port: p.PublicPort, path: known?.path ?? "/", host: hostName || null }] : [];
      });
    } catch { return []; }
  }

  // A container's address can change when it is recreated: then the calendar is looked for again at its new one
  // (only ever an address Docker gave for the same container), and that is kept.
  // A calendar's events for a stretch of time: what its server sends for it, and every repeating event of it besides,
  // worked out here (a server can miss repeats in later years: R's yearly birthdays showed their first year only).
  // The repeating ones are kept a while (REPEAT_MS) and read again after any change made through Calendar.
  const repeating = new Map(); // `${user}:${source}` → { at, list }
  const whole = new Map(); // `${user}:${source}` → { at, used, list } (a whole calendar), or false: too big, read by stretches
  const changes = new Map(); // `${user}:${source}` → how often it changed here: what was asked before a change isn't kept after it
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
  async function davRanged(u, src, from, to) {
    const creds = credsOf(src);
    try { return await calendarObjects(request, src.url, creds, from, to, tls(src)); }
    catch (e) {
      if (e.login || e.elsewhere || !src.dav.server) throw e;
      await servers(src.dav.server);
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

  // ---- Reading events ----
  // Every calendar is read on its own and kept (stale-while-revalidate): what was read last shows at once while a
  // newer copy is fetched behind it, and no calendar waits on another. One that takes longer than sourceMs is
  // reported as slow; its answer, if it still comes, is kept for the next look. A failure is kept too (a minute), with
  // its reason, so a calendar that can't be read doesn't make every look wait again.
  // CalDAV and Priore calendars are read for a stretch of time: the "home window" (about 6 weeks back to 11 weeks ahead) covers
  // this month in the app and every calendar widget, so they share one copy; other months are read on their own.
  const kept = new Map(); // `${user}:${source}:…` → { at, value, error, job, run, home }
  const KEPT_MAX = 300;
  const outdated = (k) => { changes.set(k, (changes.get(k) ?? 0) + 1); repeating.delete(k); whole.delete(k); };
  const forget = (u, id) => { for (const k of [...kept.keys()]) if (k.startsWith(`${u}:${id}:`)) { kept.delete(k); letGo(k); } outdated(`${u}:${id}`); };
  // Something on the calendar changed through Calendar: it is read again, but what was read before still shows until
  // the new copy is in (so a list doesn't lose half its events, and its place, for a moment). Its look waits for it.
  // A read already under way asked before the change: its answer no longer counts.
  // (its repeating events too, read again with it: a deleted series stayed on screen for 10 minutes, R)
  const stale = (u, id) => { for (const [k, c] of kept) if (k.startsWith(`${u}:${id}:`)) { c.at = 0; c.stale = true; c.run = c.job = null; } outdated(`${u}:${id}`); };

  // What is kept only to be quick (months other than the home window's, times worked out from a text) is given back:
  // the longest unused first when it is more than HELD_MAX together, and all that wasn't used for HELD_MS.
  const heldMax = opts.heldMax ?? HELD_MAX, heldMs = opts.heldMs ?? HELD_MS;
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
  function tidyLater() {
    tidying ??= setTimeout(() => {
      tidying = null;
      const idle = (at) => Date.now() - at >= heldMs;
      for (const [k, h] of held) { if (!idle(h.used)) break; letGo(k).drop(); }
      for (const [k, w] of whole) if (w.list && !w.job && idle(w.used)) whole.delete(k);
      for (const [k, t] of texts) if (idle(t.used)) texts.delete(k);
      if (held.size || texts.size || [...whole.values()].some((w) => w.list)) tidyLater();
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
      // second miss in a row is told; a refusal, like a wrong password, is told at once)
      const land = (value, error) => {
        if (error && passing(error) && !c.missed) { c.missed = true; c.at = 0; c.error = null; c.stale = false; return; }
        c.missed = !!error; c.at = Date.now(); c.error = error; c.stale = false;
        if (error) return;
        c.value = value;
        if (stretch && kept.get(k) === c) hold(k, sizeOf(value), () => kept.delete(k));
      };
      // One read at a time: one that is slower than sourceMs goes on, and the next look waits for the same one.
      if (!c.run) {
        const run = (c.run = {});
        const end = (value, error) => { if (c.run === run) { c.run = null; land(value, error); } };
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
  // what can pass by itself: too slow, not reached, the server's own trouble (5xx)
  const passing = (e) => { const r = reason(e); return r === "timeout" || r === "unreachable" || r === "server-error"; };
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
  // A web link's or holiday list's text is read once, not on every look: its events grouped when the text is first
  // seen, and the times worked out for each stretch of days asked for, until the text changes (audit 2026-12-19: 24ms
  // a look for a big holiday list, three looks a screen, and every minute for reminders; on the phone's own account
  // that ran on the screen's thread). A stretch cut short by the time limit says so (cut).
  // (one is cut short alone, never for another calendar's work: each has its own limit. It is tried again in a minute.)
  const texts = new Map(); // text → { id, used, groups, skipped, spans: Map(`from:to` → events) }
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

  // A link's text: an iCalendar file with events in it, or a reason it isn't one.
  async function linkText(src) {
    const r = await request(src.url.replace(/^webcal:/i, "https:"), { time: sourceMs, publicOnly: !!src.pub });
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
    const text = r.body.toString("utf8");
    if (!/BEGIN:VCALENDAR/i.test(text)) throw Object.assign(new Error("not a calendar"), { reason: "not-calendar" });
    if (/BEGIN:VFREEBUSY/i.test(text) && !/BEGIN:VEVENT/i.test(text)) throw Object.assign(new Error("free/busy"), { reason: "freebusy" });
    return text;
  }

  // Focus keeps a due date as Unix seconds: a date-only one is midnight where it was set (older ones: midnight UTC).
  // It is made into its day here, in the person's time zone (the device's, sent as ?tz), so it never shifts a day.
  const dayIn = (ms, tz) => {
    if (ms % 86400_000 === 0) return new Date(ms).toISOString().slice(0, 10);
    try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }
    catch { return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }
  };
  const nextDay = (d) => new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10);
  // Focus's API is at app.priore.app; priore.app itself is only its website (every /api address there is "not found").
  // Calendars added with the old built-in address are read from the right place.
  const focusBase = (url) => (/^https:\/\/(www\.)?priore\.app\/?$/i.test(url) ? FOCUS_URL : url);
  // byDone: a done task shows when it was done (at that time, as a short item) in place of on its due day: every task
  // done in the range then, whatever its due date (R). Priore can't be asked by when a task was done, so the done ones
  // come newest changed first, page by page, until they changed before the range (a task is done before it last changed).
  async function focusTasks(src, from, to, tz, byDone = false) {
    // the open tasks and the done ones (a done task stays on its day, faded, with when it was done: R)
    const page = async (completed, q) => {
      const u = new URL("/api/v1/tasks", focusBase(src.url));
      Object.entries({ ...q, completed, archived: "false", limit: 200 })
        .forEach(([k, v]) => u.searchParams.set(k, v));
      const r = await request(u.href, { keys: keysOf(src), time: sourceMs, publicOnly: !!src.pub });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error("key"), { status: r.status, reason: "key" });
      if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
      let l;
      try { l = JSON.parse(r.body.toString("utf8"))?.data; } catch { l = null; }
      if (!Array.isArray(l)) throw Object.assign(new Error("not Focus"), { reason: "not-focus" });
      return l;
    };
    // Every task asked for, page by page, until a page isn't full (or `past` says the rest isn't needed). There is a limit,
    // in tasks and in time; reaching it is said (cut).
    const until = Date.now() + PRIORE_MS;
    let cut = false;
    const pages = async (completed, q, past = () => false) => {
      const out = new Map();
      for (let offset = 0; ; offset += 200) {
        const l = await page(completed, { ...q, offset }), had = out.size;
        for (const t of l) out.set(t?.id ?? Symbol(), t);
        if (l.length < 200 || out.size === had || past(l[l.length - 1])) break;
        if (offset + 200 >= PRIORE_TASKS || Date.now() > until) { cut = true; break; }
      }
      return [...out.values()];
    };
    const byDue = { due_after: Math.floor(from / 1000) - 1, due_before: Math.ceil(to / 1000), sort: "due_date" };
    const doneByTime = async () => (await pages("true", { sort: "updated_at", dir: "desc" }, (t) => !Number.isFinite(t?.updated_at) || t.updated_at * 1000 < from))
      .filter((t) => Number.isFinite(t?.completed_at) && t.completed_at * 1000 >= from && t.completed_at * 1000 < to);
    // (an older Priore that can't be asked for the done ones this way: the open ones show all the same)
    const [open, finished] = await Promise.all([pages("false", byDue), (byDone ? doneByTime() : pages("true", byDue)).catch((e) => { if (e.reason || passing(e)) throw e; return []; })]);
    const seen = new Set(open.map((t) => t?.id));
    const list = [...open, ...finished.filter((t) => !seen.has(t?.id))];
    // the tasks of an archived list, folder or workspace stay out, as in Priore
    const gone = await archivedPlaces(async (p, q = {}) => {
      const a = new URL(p, focusBase(src.url));
      for (const [k, v] of Object.entries(q)) a.searchParams.set(k, v);
      const x = await request(a.href, { keys: keysOf(src), time: sourceMs, publicOnly: !!src.pub });
      if (x.status < 200 || x.status >= 300) throw Object.assign(new Error(`answered ${x.status}`), { status: x.status });
      return JSON.parse(x.body.toString("utf8"));
    });
    const when = (t) => (byDone && t.completed_at ? t.completed_at : t.due_date);
    const tasks = list.filter((t) => Number.isFinite(when(t)) && !inArchived(t, gone)).map((t) => {
      if (byDone && (t.is_done || t.completed_at) && Number.isFinite(t.completed_at)) {
        const at = t.completed_at * 1000, day = dayIn(at, tz);
        const place = { client: t.client_name ? str(t.client_name, 100) : null, workspace: t.workspace_name ? str(t.workspace_name, 100) : null,
          folder: t.folder_name ? str(t.folder_name, 100) : null, list: t.project_name ? str(t.project_name, 100) : null };
        return { title: str(t.title, 200), where: t.project_name ? str(t.project_name, 100) : null, place, at, end: at + 15 * 60_000, allDay: false, day,
          task: true, done: true, doneAt: at, due: Number.isFinite(t.due_date) ? t.due_date * 1000 : null, uid: `focus-${t.id}`, pri: PRI_RANK[t.priority] ?? 4, link: /^https:\/\//.test(t.url ?? "") ? t.url : null };
      }
      const day = dayIn(t.due_date * 1000, tz);
      // where it is in Priore, for the line under its name: client, workspace, folder, list (each may be missing)
      const place = { client: t.client_name ? str(t.client_name, 100) : null, workspace: t.workspace_name ? str(t.workspace_name, 100) : null,
        folder: t.folder_name ? str(t.folder_name, 100) : null, list: t.project_name ? str(t.project_name, 100) : null };
      return { title: str(t.title, 200), where: t.project_name ? str(t.project_name, 100) : null, place, at: t.due_date * 1000, end: t.due_date * 1000,
      allDay: true, day, endDay: nextDay(day), task: true, done: !!(t.is_done || t.completed_at), doneAt: Number.isFinite(t.completed_at) ? t.completed_at * 1000 : null, uid: `focus-${t.id}`, pri: PRI_RANK[t.priority] ?? 4, link: /^https:\/\//.test(t.url ?? "") ? t.url : null };
    });
    tasks.cut = cut;
    return tasks;
  }

  // One calendar's cache entry for this look: { value, error, job }. value: a list of events (CalDAV, Priore) or iCalendar text.
  function sourceEntry(u, src0, from, to, fresh, tz, byDone = false) {
    const src = src0.kind === "ics" || src0.kind === "focus" ? { ...src0, pub: !homeOk(u) } : src0;
    if (src.kind === "dav" || src.kind === "focus") {
      const [hf, ht] = home();
      const atHome = from >= hf && to <= ht, [f, t] = atHome ? [hf, ht] : [from, to];
      const how = src.kind === "focus" ? ":" + tz + (byDone ? ":done" : "") : "";
      return keep(`${u}:${src.id}:${f}:${t}${how}`, RANGED_MS, async () => {
        if (src.kind === "focus") return focusTasks(src, f, t, tz, byDone);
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
    if (src.kind === "feed" || src.kind === "upload") return { value: feedText(u, src), error: null, job: null };
    // a holiday list is read from where that list is now (a list can move to a better source), not the address saved
    const now = src.kind === "holiday" ? HOLIDAYS.find((h) => h.id === src.holiday)?.url : null;
    return keep(`${u}:${src.id}:`, linkMs, () => linkText(now ? { ...src, url: now } : src), { force: fresh });
  }
  function listOf(value, from, to) {
    if (typeof value === "string") return expandKept(value, from, to);
    const list = value.filter((e) => (e.end ?? e.at) >= from - 86400_000 && e.at < to + 86400_000);
    list.cut = value.cut;
    return list;
  }

  // Why a calendar couldn't be read, as a code the browser puts into words.
  const problems = new Map(); // `${user}:${source}` → the last reason (for the calendars sheet)
  const leftOut = new Map(); // `${user}:${source}` → how many of its events can't be shown (for the calendars sheet)
  function reason(e) {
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

  // Every shown calendar's events between from and to, soonest first. only: the ids to read (else all that are shown).
  // wait: how long to wait for calendars that have nothing kept yet; those still being read are listed in `pending`.
  async function events(u, from, to, { only = null, fresh = false, tz = "", wait = sourceMs + 500, byDone = false, max = Infinity } = {}) {
    to = Math.min(to, from + MAX_RANGE);
    const store = read(u);
    const list = store.sources.filter((s) => (only ? only.includes(s.id) : !s.hidden && !muted(store, s)));
    const failed = [], pending = [];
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
    return { events: out, failed, pending, sources: store.sources.map((s) => shown(s, u)), off: offOf(store) };
  }

  // A link someone typed: checked by the network guard before it is kept.
  const linkOk = (url, pub = false) => { try { check(new URL(url.replace(/^webcal:/i, "https:")), pub); return /^(https?|webcal):\/\//i.test(url); } catch { return false; } };
  // Links and Priore addresses on the home network (another machine, a router): only an admin's, unless HOME_LINKS=all.
  // Anyone else's are read only from the internet, so a person can't use Calendar to look around the home network.
  const homeOk = (u) => process.env.HOME_LINKS === "all" || (opts.isAdmin ? !!opts.isAdmin(u) : true);
  const linkFor = (u, url) => (linkOk(url, !homeOk(u)) ? null : linkOk(url) ? "home-only" : "blocked");
  const failedLogins = new Map(); // `${user}:${server}:${calendar user}` → when sign-ins there were wrong, this last minute
  // (base: where it would go now. A password given to a server with a certificate isn't sent to one without)
  const savedLogin = (u, server, base) => read(u).sources.find((x) => (x.dav?.server === server || (x.dav?.address && `addr:${x.dav.address}` === server)) && x.dav.user && !box.locked?.(x.dav.pass)
    && (/^https:/i.test(base) || !/^https:/i.test(x.url ?? "")))?.dav;
  // A try at a calendar server's sign-in: { wait: seconds } when there were too many wrong ones, else { take }, which takes
  // this try back when it was a good one. It counts as a miss before it is sent, so many sent at once can't all get by.
  function tryLogin(u, server, user) {
    const k = `${u}:${server}:${String(user).slice(0, 200)}`, at = Date.now();
    const misses = (failedLogins.get(k) ?? []).filter((t) => at - t < 60_000);
    if (misses.length >= 5) return { wait: Math.ceil((misses[0] + 60_000 - at) / 1000) };
    failedLogins.set(k, [...misses, at]);
    return { take() { const now = failedLogins.get(k); if (now?.includes(at)) now.splice(now.indexOf(at), 1); } };
  }
  // Why a server's calendars couldn't be listed. 422, not 401: a 401 would read as this person being signed out of Calendar.
  // It answered, but not as a calendar server does (a 405 or 502 from a proxy in front of it): its answer, not
  // "isn't answering"; it didn't answer: why not (refused, timed out, name not found, certificate)
  function notListed(res, send, e) {
    const error = e.login ? "login" : e.blocked ? "blocked" : e.status === 404 || e.elsewhere ? "not-caldav" : e.status ? "answered" : "unreachable";
    send(res, e.login ? 422 : 502, { error, ...(error === "answered" ? { status: e.status } : error === "unreachable" ? { detail: netWhy(e) } : {}) });
  }
  // A CalDAV server by its address (Radicale, Baïkal, Nextcloud somewhere else): the address the person typed, http(s),
  // and one the guard allows. "addr:<address>" names it like a server found here.
  const davAddress = (v) => {
    try {
      const u = new URL(String(v ?? "").trim());
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
      check(u);
      u.hash = ""; u.search = "";
      return u.href.replace(/\/?$/, "/");
    } catch { return null; }
  };
  // A server by address is checked like any https site. One with its own certificate (Caddy's local one, a self-made
  // one) is used only once the person has said to trust that certificate, seen by its fingerprint: it is asked first
  // with no password (to see the certificate), and from then on its certificate is the root it is checked against.
  // Why a server didn't answer, as the network said it (shown to the person, who chose the address)
  const netWhy = (e) => String(e?.cause?.code ?? e?.code ?? e?.message ?? "").slice(0, 200);
  async function certOf(address, how = LOCAL) {
    if (!address.startsWith("https:")) return null;
    const r = await request(address, { method: "PROPFIND", headers: { depth: "0" }, ...how, peer: true, noBody: true, hops: 0, time: sourceMs }); // (this server's own: not that of one it leads to)
    if (!r.cert) throw new Error("no certificate");
    return r.cert;
  }
  // How a calendar's server is asked: one found here as before; one by address with the certificate trusted for it.
  // A server found in Docker over https (pin): with a certificate of its own, that certificate, trusted the first time it
  // was used (and kept), is the only one accepted from then on. With one that is valid as it is, only a valid one. Either
  // way it must be for the same name as then (certName), whatever address Docker gives the server. No password is ever
  // sent without that check.
  // A calendar on another host of the provider than the address typed (caldav.js, sameProvider) is never one at home.
  // Nobody gave the password for that host but the server that named it, so only a valid certificate will do there.
  const elsewhere = ({ dav, url }) => !dav?.server && !!dav?.address && new URL(url).origin !== new URL(dav.address).origin;
  const tls = ({ dav, url }) => (elsewhere({ dav, url }) ? { publicOnly: true } : !dav?.server ? (dav?.ca ? { ca: dav.ca } : {}) : dav.ca ? { ca: dav.ca, anyName: dav.certName || true }
    : dav.certName && /^https:/i.test(url ?? "") ? { anyName: dav.certName } : {});
  // The certificate a server found in Docker had, kept the first time it is used. (certName "": it names nothing usable)
  // Asked with no password. Calendars added before this was kept get it on their next read.
  const certKept = (cert, address) => (cert.trusted ? { certName: new URL(address).hostname.replace(/^\[|\]$/g, "") } : { ca: cert.pem, fingerprint: cert.fingerprint, certName: cert.host ?? "" });
  // A kept name that no check may ever accept (one with a space, a number address) is looked at once more: it was
  // kept by an earlier version, from a certificate that names nothing usable.
  const looked = new Set();
  const doubtful = (d) => !!d.ca && /^[\d.]+$|:|[^\x21-\x7f]/.test(d.certName ?? "");
  async function pin(u, src) {
    if (!src.dav?.server || !/^https:/i.test(src.url ?? "")) return;
    const again = doubtful(src.dav) && !looked.has(`${u}:${src.id}`);
    if (src.dav.certName !== undefined && !again) return;
    const cert = await certOf(new URL(src.url).origin + "/", src.dav.ca ? { ca: src.dav.ca, anyName: true } : LOCAL);
    if (again) looked.add(`${u}:${src.id}`);
    const got = src.dav.ca ? { certName: cert.host ?? "" } : certKept(cert, src.url);
    src.dav = { ...src.dav, ...got };
    const all = read(u), saved = all.sources.find((x) => x.id === src.id);
    if (saved?.dav) { Object.assign(saved.dav, got); write(u, all); }
  }
  // A CalDAV calendar that couldn't be read because of its server's certificate: not the one trusted for it (or no
  // longer a valid one), or one past its date. (Node's codes, and the phone's words)
  const certTrouble = (src, e) => {
    if (src.kind !== "dav" || e?.status || e?.reason) return null;
    const said = `${e?.code ?? ""} ${e?.message ?? ""}`;
    const why = /CERT_HAS_EXPIRED|certificate (has )?expired|CertificateExpired/i.test(said) ? "cert-expired"
      : /SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)|CERT_(SIGNATURE|UNTRUSTED|REJECTED)|INVALID_(CA|PURPOSE)|ALTNAME|trust anchor|CertPath|not verified/i.test(said) ? "cert-changed" : null;
    return why && elsewhere(src) ? "cert-invalid" : why; // (that one can't be trusted by hand)
  };
  const findSrc = (u, id) => { const all = read(u); return { all, src: all.sources.find((s) => s.id === id) }; };
  const newKey = (u, id) => { const secret = crypto.randomBytes(24).toString("base64url"); return { key: `calfeed.${u}.${id}.${secret}`, hash: hash(secret).toString("hex") }; };

  // The event's place on its server must be one .ics file right inside the calendar's own folder: not the folder itself,
  // no encoded slashes, no ".." (also once decoded), nothing after it.
  const inside = (src, href) => {
    if (/%2f|%5c|\\/i.test(href)) return false;
    try {
      const h = new URL(href), c = new URL(src.url), folder = c.pathname.replace(/\/?$/, "/");
      if (h.origin !== c.origin || h.search || h.hash || !h.pathname.startsWith(folder)) return false;
      const name = decodeURIComponent(h.pathname.slice(folder.length));
      return /^[^/\\]+\.ics$/i.test(name) && !name.split(/[/\\]/).includes(".."); // one name, no folder above it
    } catch { return false; }
  };
  // What went wrong, as it was (R: a delete said "isn't answering" though the server had answered): the server's own
  // answer (its number), too slow, or truly not reached; and a line in the server's log, for when the reason matters.
  const writeErr = (res, send, e) => {
    const code = e.exists ? "exists" : e.changed ? "changed" : e.twice ? "twice" : e.notFound ? "not-found" : e.bad ? e.say ?? "bad-request" : e.reason === "locked" ? "locked" : e.login ? "login"
      : /in time/.test(e?.message ?? "") ? "timeout" : e?.status ? "refused" : "unreachable";
    if (!e.changed && !e.twice && !e.bad) console.warn(`calendar: a change couldn't be saved (${code}${e?.status ? " " + e.status : ""}): ${e?.message ?? e}`);
    // at: where an event being moved is now (moveFile), or "twice": the times from the changed one on may show twice
    send(res, e.changed || e.twice ? 409 : e.notFound ? 404 : e.bad ? 400 : e.login ? 422 : 502, { error: code, ...(e?.status ? { status: e.status } : {}), ...(e.at ? { at: e.at } : {}), ...(e.tried ? { tried: true } : {}) });
  };
  // ---- Changing a file on a calendar server without losing an event ----
  // A request whose answer never came (or came from a proxy that got none) may have been done all the same.
  const unclear = (e) => !e.blocked && (!e.status || e.status === 502 || e.status === 504);
  // Nothing can have been done: refused here before anything was sent, no connection, or the password turned away.
  const unsent = (e) => !!e.blocked || e.reason === "locked" || !!e.unread || /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/.test(e.code ?? "");
  const missing = (e) => !!e.notFound || e.status === 404 || e.status === 410;
  // A server, or something in front of it (a sign-in page, a proxy), can also answer "200" with a page and have done
  // nothing. So what a file holds is only believed from a calendar, and `odd` is told apart from "not there".
  const odd = () => new Error("it answered with something that isn't a calendar");
  async function getFile(src, href, time) {
    const now = await getObject(request, href, credsOf(src), { ...tls(src), ...time });
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(now.data)) throw odd();
    return now;
  }
  const holds = (data, uid) => parseIcs(data).events.some((x) => x.uid?.trim() === uid?.trim());
  // The answer to a change that says by itself that it was done: "created", "no content", or the new version and no page.
  // Any other 2xx is looked after.
  const proves = (r) => r.status === 201 || r.status === 204 || (!!r.etag && !r.body?.length);
  // A copy of an event whose texts were shown only in part: the parts give way to the whole texts, read where it is
  // (c: { src, ref?, uid, rid }). false when it isn't there any more as it was shown.
  async function wholeTexts(u, c, e) {
    const { src } = findSrc(u, String(c?.src ?? "")), href = String(c?.ref?.href ?? ""), rid = ridOf(c);
    if (!src || src.kind === "focus" || (src.kind === "dav" && !inside(src, href))) return false;
    let text;
    if (src.kind === "dav") text = (await getFile(src, href)).data;
    else { const now = Date.now(), s = sourceEntry(u, src, now, now, false, ""); if (s.value == null) await s.job; text = s.value; }
    const list = parseIcs(String(text ?? ""), Infinity).events.filter((x) => (x.uid ?? "").slice(0, 1000) === c.uid);
    const from = list.find((x) => x.recurrenceId && rid !== null && (x.recurrenceId.day ?? x.recurrenceId.at) === rid) ?? list.find((x) => !x.recurrenceId) ?? list[0];
    if (!from) return false;
    for (const k of ["title", "where", "notes"]) {
      const all = from[k] ?? "";
      if (all.length <= MAX_TEXT) continue;
      if ((e[k] ?? "").trim() !== cutText(all, MAX_TEXT).trim()) return false;
      e[k] = all;
    }
    return true;
  }
  // What a file holds now: { etag, data }, { gone: true }, or { error } when that can't be told.
  const look = async (src, href, time = 10_000) => {
    try { return await getFile(src, href, { time }); }
    catch (e) { return missing(e) ? { gone: true } : { error: e }; }
  };
  // The moment a change is made, as it is written into the event: no two changes made here have the same second, so a
  // file that carries it holds that change (savedAs).
  let lastMoment = 0;
  const moment = () => (lastMoment = Math.max(Date.now(), lastMoment + 1000));
  // Writes a file (etag: the version it must still be, old: what that holds; null: a new one). With no clear answer it is
  // asked once more. A server can also do it and still answer with an error, or not do it and answer with a page, so after
  // any answer that doesn't prove it the file is read back: if it holds what was sent, it was done (was: before this).
  // On the error: `there`, what the file holds instead, and `untouched`: this clearly didn't change it, and can't any more.
  // base: the text this change was made from, when `old` isn't it ("": a wholly new event; null: nothing in it is new).
  async function putFile(src, href, text, etag, old = null, base = old) {
    const creds = credsOf(src), ask = () => putObject(request, href, text, etag, creds, tls(src));
    let lost = false, empty = false, e;
    try {
      const r = await ask().catch((x) => { if (!unclear(x)) throw x; lost = !unsent(x); return ask(); });
      if (proves(r)) return { was: false, etag: r.etag };
      empty = !r.body?.length;
      e = odd();
    } catch (x) { e = x; }
    const never = !lost && unsent(e), now = never ? {} : await look(src, href), has = now.data != null;
    if (has && sameText(now.data, text)) return { was: !lost && !!e.status };
    const asItWas = etag === null ? now.gone : has && old !== null && sameText(now.data, old);
    // (a bare "OK", and all that this changed is there, though the server left out other lines, or put its own moment in)
    if (empty && has && !asItWas && showsChange(now.data, text, base || text)) return { was: false };
    // (or it wrote the event down with other words: its times are those sent, and it carries this change's own moment)
    if (has && base !== null && (lost || !e.changed) && savedAs(now.data, text, base)) return { was: false };
    throw Object.assign(e, { there: has ? now : null, untouched: never || (!lost && !!(asItWas || (e.changed && has))) });
  }
  // Takes a file away, asked and looked after in the same way. On the error: `gone`, it wasn't there to begin with;
  // `still`: the server clearly didn't do it, and has the event (uid).
  async function dropFile(src, href, etag, uid) {
    const creds = credsOf(src), ask = () => deleteObject(request, href, etag, creds, tls(src));
    let lost = false, e;
    try {
      if (proves(await ask().catch((x) => { if (!unclear(x)) throw x; lost = !unsent(x); return ask(); }))) return;
      e = odd();
    } catch (x) { e = x; }
    const now = !lost && unsent(e) ? {} : await look(src, href);
    if (now.gone && (lost || !missing(e))) return;
    throw Object.assign(e, { gone: !!now.gone, still: !lost && now.data != null && holds(now.data, uid) });
  }
  // A change that failed on the way may have left something: the calendars are read again, on every screen.
  const unsure = (u, ...srcs) => { for (const s of srcs) stale(u, s.id); opts.changed?.(u, "calendar"); };
  // An event to another calendar: written there and read back, and only then taken out of the old one. When that fails,
  // the new copy goes again only if the old calendar clearly refused and clearly still has the event; otherwise both
  // stay. So it is always in at least one of them, and moving it again finishes the move without a second copy.
  // `at` on the error says where it is: "old", "maybe" (the old one, and perhaps the new one too) or "both" (the new
  // one, and perhaps the old one too).
  // copy: { src, href, texts }, the new file, as it is known afterwards (tries, below). there: what an earlier try left in
  // it, which this one takes the place of (written: it is this very change, so only the old one still has to go).
  async function moveFile(u, from, href, etag, to, out, base, copy, there, written) {
    const uid = String(out.uid ?? crypto.randomUUID()), fail = (e, at) => { throw Object.assign(e, { at }); };
    if (there) {
      if (!written) await putFile(to, copy.href, out.text, there.etag, there.data, base).catch((e) => fail(e, "maybe"));
    } else {
      try { const put = await putNew(to, uid, out.text, base); copy.href = put.href; copy.etag = put.etag; }
      catch (e) { copy.href = e.href; fail(Object.assign(e, { exists: !!e.changed }), e.untouched ? "old" : "maybe"); }
    }
    const now = await look(to, copy.href);
    if (now.data == null || !holds(now.data, out.uid)) fail(now.error ?? new Error("the new calendar doesn't show it"), "maybe");
    if (!written && sameWriting(now.data, out.text)) copy.etag = now.etag;
    try { await dropFile(from, href, etag, out.uid); }
    catch (e) {
      if (!e.gone) fail(e, e.still && await dropFile(to, copy.href, null, out.uid).then(() => true, (x) => x.gone) ? "old" : "both");
    }
  }
  // The last change tried on each file, kept for a while: its answer can get lost, and the person presses Save again with
  // the event as it was before. The very same change is then only finished, and any other one is refused by the file's
  // version, as always. What a try may have left besides that file (a copy in another calendar, a series that goes on) is
  // `left`: a later change of the same event clears it away, or says that it may be there twice.
  // `[user, calendar, file]` → { wish, ref, before, want, left, answer }: the change asked for, the version and the text it
  // was made from, and the files as it leaves them: { src, href, texts (the last one, or an earlier try's), etag?, split? },
  // or no texts for one that goes.
  const tries = new Map(), turns = new Map();
  // Whether a file is exactly as a try left it: that version, or (when none is known) that text, with its moment.
  const asLeft = (f, now, texts = f.texts) => now.data != null && (f.etag && now.etag ? sameVersion(f.etag, now.etag) : texts.some((t) => sameWriting(now.data, t)));
  const lookAt = async (u, f, time) => { const { src } = findSrc(u, f.src); return !src || !f.href ? { gone: true } : look(src, f.href, time); };
  const sure = (now) => { if (now.error) throw now.error; return now; };
  // Once a change is saved: takes away what earlier tries left. `twice` in the answer: something is (or may be) there still.
  // What can't be looked at or taken away now waits for the next change; what was changed elsewhere since is theirs.
  async function clearLeft(u, t) {
    const stays = [];
    let twice = false;
    await Promise.all(t.left.map(async (f) => {
      const now = await lookAt(u, f, 4000);
      if (now.gone) return;
      if (now.error || asLeft(f, now)) {
        if (!now.error && await dropFile(findSrc(u, f.src).src, f.href, now.etag, f.uid).then(() => true, (e) => e.gone)) return;
        stays.push(f);
      }
      twice = true;
    }));
    t.left = stays;
    return twice ? { twice } : {};
  }
  // One change of a file at a time: a form that got no answer in time can ask again while the first is still at it.
  async function inTurn(k, work) {
    const mine = (turns.get(k) ?? Promise.resolve()).then(work), over = mine.catch(() => {});
    turns.set(k, over);
    try { return await mine; } finally { if (turns.get(k) === over) turns.delete(k); }
  }
  // Versions (ETags). A proxy that compresses an answer marks its version as weak (W/"5") or adds how it was packed
  // ("5-gzip"): still the same version. The one from the calendar's list is the server's own, so that one is sent back.
  const bare = (t) => String(t ?? "").trim().replace(/^W\//i, "").replace(/[-;]{1,2}(?:gzip|br|deflate|zstd|df)(?="?$)/i, "");
  const sameVersion = (a, b) => bare(a) === bare(b);
  // How a change applies to a repeating event, and which time it was made on (its day, or its moment).
  const scopeOf = (b) => (["one", "following", "all"].includes(b?.scope) ? b.scope : "all");
  const ridOf = (b) => (typeof b?.rid === "string" && DAY_RE.test(b.rid) ? b.rid : Number.isFinite(b?.rid) ? b.rid : null);
  const repeatIn = (b) => (b?.repeat == null ? "keep" : [...REPEATS, "keep"].includes(b.repeat) ? b.repeat : null);
  const newHref = (src, uid) => new URL(`${uid.replace(/@/, "-")}.ics`, src.url.replace(/\/?$/, "/")).href;
  // A new file for an event that has its own UID: named after it, as far as a file's name can hold it. Two UIDs can come
  // out the same ("a/1" and "a:1"), so when that file is there and holds another event, this one's is named by the
  // UID's hash. Gives its place (was: the same event was there already); `changed` when it is there and says something else.
  async function putNew(src, uid, text, base = null) {
    const names = [uid.replace(/[^\w.@-]/g, "_"), hash(uid).toString("hex").slice(0, 40)];
    for (const name of names) {
      const href = newHref(src, name);
      try { const r = await putFile(src, href, text, null, null, base); return { href, was: !!r.was, etag: r.etag }; }
      catch (e) {
        e.href = href;
        if (!e.changed || e.uid || name === names[1]) throw e;
        // (it can't be read, though the server answers: taken for the event itself, as nothing says otherwise)
        const there = e.there ?? await getFile(src, href).catch((x) => { if (unclear(x)) throw Object.assign(x, { href }); return null; });
        if (!there || holds(there.data, uid)) throw e;
      }
    }
  }
  const done = (u, src, res, send, extra = {}) => { stale(u, src.id); opts.changed?.(u, "calendar"); send(res, 200, { ok: true, ...extra }); };

  // The calendar a request's key fills ({ u, id, secret }), or null when the key isn't one of a calendar's own.
  function feedKey(req) {
    const m = /^Bearer\s+calfeed\.([\w-]{1,64})\.([\w-]{1,32})\.([\w-]{20,64})$/.exec(req.headers.authorization ?? "");
    if (!m) return null;
    const [, u, id, secret] = m;
    const src = exists(u)?.sources.find((s) => s.id === id && s.kind === "feed");
    return keyFits(src, secret) ? { u, id, secret } : null;
  }
  // Whether a secret is a feed calendar's key. A stored hash that isn't one (a hand-edited or damaged file) fits nothing,
  // rather than throwing where nobody catches it (the sign-in-off check in index.js).
  function keyFits(src, secret) {
    const want = Buffer.from(String(src?.feed?.hash ?? ""), "hex"), got = hash(secret);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  const routes = {
    // The person's calendars, and the holiday lists to pick from (the country suggested from the device).
    "GET /api/calendar/sources": async (req, res, url, send) => {
      const s = read(req.user.id);
      const suggested = suggestCountry(url.searchParams.get("tz") ?? "", url.searchParams.get("lang") ?? "");
      if (!s.holidaysChosen && suggested && s.sources.length < MAX_SOURCES) {
        const h = COUNTRIES.find((c) => c.id === suggested);
        s.sources.push({ id: newId(), kind: "holiday", name: h.name, color: nextColor(s.sources.length), hidden: false, url: h.url, holiday: h.id });
      }
      if (!s.holidaysChosen) { s.holidaysChosen = true; write(req.user.id, s); }
      send(res, 200, { off: offOf(s), sources: s.sources.map((x) => shown(x, req.user.id)), holidays: { suggested, countries: COUNTRIES.map(({ id, name }) => ({ id, name })), other: OTHER.map(({ id, name }) => ({ id, name })) },
        devices: await devices() });
    },
    // Calendar servers running here (slower: each one is asked whether it answers).
    "GET /api/calendar/servers": async (req, res, url, send) => send(res, 200, { servers: await servers() }),
    // The calendars on one of those servers. A name and password sent here are only used to ask; adding keeps them.
    "POST /api/calendar/browse": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const address = b?.address ? davAddress(b.address) : null;
      if (b?.address && !address) return send(res, 400, { error: "address" });
      const server = address ? `addr:${address}` : String(b?.server ?? "");
      if (!address && !where.has(server)) await servers(server);
      const base = address ?? where.get(server);
      if (!base) return send(res, 404, { error: "unreachable" });
      // Guessing passwords through here is slowed down: 5 wrong ones a minute, per person, server and calendar user name.
      // A good sign-in only takes back its own try, so it never frees guesses made at another account.
      const guess = b.user ? tryLogin(req.user.id, server, b.user) : { take() {} };
      if (guess.wait) return send(res, 429, { error: "too-many", wait: guess.wait });
      const creds = b.user ? { user: String(b.user).slice(0, 200), pass: String(b.pass ?? "").slice(0, 500) } : savedLogin(req.user.id, server, base);
      // a server by address with a certificate that isn't trusted as it is: nothing is sent until the person trusts it
      let how = {};
      if (address || /^https:/i.test(base)) {
        let cert;
        try { cert = await certOf(base); } catch (e) { return send(res, 502, { error: e.blocked ? "blocked" : "unreachable", detail: netWhy(e) }); }
        const kept = creds?.ca && creds.fingerprint === cert?.fingerprint ? creds.ca : null;
        if (cert && !cert.trusted && !kept && b.trust !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name, why: cert.why });
        how = cert && !cert.trusted ? { ca: cert.pem, ...(address ? {} : { anyName: cert.host || true }) } : {};
      }
      try { send(res, 200, { calendars: (await listCalendars(request, base, creds, how)).slice(0, 50) }); guess.take(); }
      catch (e) { if (!e.login && !e.status) guess.take(); notListed(res, send, e); }
    },
    // Add a calendar. { kind, name, color, url } (+ dav: { server, url, user, pass } | key for Priore).
    // A feed's key is shown this once; only its hash is kept.
    "POST /api/calendar/sources": async (req, res, url, send) => {
      const b = await bodyJson(req, 20_000);
      const u = req.user.id, all = read(u);
      if (all.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      const s = { id: newId(), kind: b?.kind, name: str(b?.name, 60).trim(), color: colorIn(b?.color) ?? nextColor(all.sources.length), hidden: false };
      let key = null;
      if (s.kind === "dav") {
        // a server found here (its address comes from Docker), or one by the address the person typed
        const address = b.dav?.address ? davAddress(b.dav.address) : null;
        const base = address ?? where.get(String(b.dav?.server ?? ""));
        let cal;
        try { cal = new URL(String(b.dav?.url ?? "")); } catch { return send(res, 400, { error: "address" }); }
        const moved = !!base && cal.origin !== new URL(base).origin; // on another host of the same provider (iCloud)
        if (!base || (moved && !(address && sameProvider(base, cal.href)))) return send(res, 400, { error: "address" });
        if (all.sources.some((x) => x.kind === "dav" && x.url === cal.href)) return send(res, 409, { error: "exists" });
        const login = b.dav.user ? { user: str(b.dav.user, 200), pass: str(b.dav.pass, 500) } : savedLogin(u, address ? `addr:${address}` : b.dav.server, base) ?? {};
        // its certificate, when the person trusted one: checked again now, and kept to check it against from now on
        let trust = {};
        if (address || /^https:/i.test(base)) {
          let cert;
          try { cert = await certOf(base); } catch (e) { return send(res, 502, { error: "unreachable", detail: netWhy(e) }); }
          if (cert && !cert.trusted) {
            if (b.dav.trust !== cert.fingerprint && login.fingerprint !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name });
            trust = { ca: cert.pem, fingerprint: cert.fingerprint };
          }
          if (cert && !address) trust = certKept(cert, base);
        }
        // the sign-in goes to that host only when the server it was given for, signed in to, names the calendar itself
        if (moved) {
          const server = `addr:${address}`, guess = b.dav.user ? tryLogin(u, server, b.dav.user) : { take() {} };
          if (guess.wait) return send(res, 429, { error: "slow", wait: guess.wait });
          try {
            const there = (await listCalendars(request, base, login, trust.ca ? { ca: trust.ca } : {})).some((x) => x.url === cal.href);
            guess.take();
            if (!there) return send(res, 400, { error: "address" });
          } catch (e) { if (!e.login && !e.status) guess.take(); return notListed(res, send, e); }
        }
        Object.assign(s, { url: cal.href, dav: { ...(address ? { address } : { server: String(b.dav.server) }), user: login.user ?? null, pass: login.pass ?? null, ...trust } });
      } else if (s.kind === "ics") {
        s.url = str(b.url, 2000).trim();
        const why = linkFor(u, s.url);
        if (why) return send(res, 400, { error: why });
        s.name ||= host(s.url);
      } else if (s.kind === "focus") {
        // a kept key (keyId: one typed before, for a calendar or a widget), or one typed now, which is kept too
        const kept = b.keyId ? opts.keys?.resolve(u, b.keyId) : null;
        if (b.keyId && !kept) return send(res, 400, { error: "key" });
        s.url = focusBase(kept ? kept.url : str(b.url || FOCUS_URL, 500).trim());
        s.key = kept ? kept.key : str(b.key, 300).trim();
        if (!/^https?:\/\//.test(s.url)) return send(res, 400, { error: "blocked" });
        const why = linkFor(u, s.url);
        if (why) return send(res, 400, { error: why });
        if (!s.key) return send(res, 400, { error: "key" });
        if (all.sources.some((x) => x.kind === "focus" && focusBase(x.url) === s.url && x.key === s.key)) return send(res, 409, { error: "exists" });
        // named after the Priore account, so two accounts can be told apart
        const who = await opts.keys?.whose(s.url, s.key);
        if (who?.error === "key") return send(res, 400, { error: "bad-key" });
        s.name ||= who?.account ? `Priore · ${who.account}` : "Priore tasks";
        opts.keys?.remember(u, s.url, s.key);
      } else if (s.kind === "feed") {
        if (!s.name) return send(res, 400, { error: "name" });
        const k = newKey(u, s.id);
        key = k.key; s.feed = { hash: k.hash, at: null };
      } else return send(res, 400, { error: "bad-request" });
      s.name ||= "Calendar";
      // Read again: the checks above may have waited on a server, and the file may have changed meanwhile (another
      // device added or changed a calendar). Writing the copy read at the start would undo that.
      const now = read(u);
      if (now.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      if (s.kind === "dav" && now.sources.some((x) => x.kind === "dav" && x.url === s.url)) return send(res, 409, { error: "exists" });
      if (s.kind === "focus" && now.sources.some((x) => x.kind === "focus" && focusBase(x.url) === s.url && x.key === s.key)) return send(res, 409, { error: "exists" });
      now.sources.push(s);
      write(u, now);
      send(res, 200, { source: shown(s), key });
    },
    // Change a calendar's name, colour, whether it shows, or Priore's key and address.
    "PATCH /api/calendar/sources": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (!src) return send(res, 404, { error: "not-found" });
      if (b.name != null && str(b.name, 60).trim()) src.name = str(b.name, 60).trim();
      if (colorIn(b.color) != null) src.color = colorIn(b.color);
      if (typeof b.hidden === "boolean") src.hidden = b.hidden;
      if (src.kind === "focus" && b.url) {
        const v = str(b.url, 500).trim(), why = linkFor(req.user.id, v);
        if (why) return send(res, 400, { error: why });
        // a key only goes where it was given for: another address needs it typed again
        if (!b.key && new URL(focusBase(v)).origin !== new URL(focusBase(src.url)).origin) return send(res, 400, { error: "key" });
        src.url = v;
      }
      if (src.kind === "focus" && b.key) { src.key = str(b.key, 300).trim(); opts.keys?.remember(req.user.id, src.url, src.key); }
      write(req.user.id, all);
      forget(req.user.id, src.id);
      send(res, 200, { source: shown(src, req.user.id) });
    },
    // A calendar whose server's certificate changed: the new one, trusted in its place. ?id=, { trust: its fingerprint }.
    // Without trust, or with another one's, the answer is the question (409 cert), as when adding. No password is sent.
    // It holds for the person's other calendars there that had the same one: { ids: those that can be read again }.
    "POST /api/calendar/sources/cert": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000), u = req.user.id;
      const { src } = findSrc(u, url.searchParams.get("id"));
      if (src?.kind !== "dav" || !/^https:/i.test(src.url)) return send(res, 404, { error: "not-found" });
      const at = new URL(src.url);
      if (src.dav.server) { // (Docker may have given it another address since)
        await servers(src.dav.server);
        const now = where.get(src.dav.server);
        if (now?.startsWith("https:")) at.host = new URL(now).host;
      }
      const base = at.origin + "/", old = src.dav;
      const answers = (dav) => request(base, { method: "PROPFIND", headers: { depth: "0" }, ...tls({ dav, url: at.href }), noBody: true, hops: 0, time: sourceMs });
      let got = null;
      try {
        // (it may be right again: then there is nothing to ask)
        if (!(await answers(old).then(() => true, (e) => { if (!certTrouble(src, e)) throw e; return false; }))) {
          if (elsewhere(src)) return send(res, 409, { error: "cert-invalid" });
          const cert = await certOf(base);
          if (!cert.trusted && b.trust !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name, why: cert.why });
          got = old.server ? certKept(cert, base) : cert.trusted ? {} : { ca: cert.pem, fingerprint: cert.fingerprint };
          await answers({ ...old, ca: undefined, fingerprint: undefined, certName: undefined, ...got });
        }
      } catch (e) { return send(res, 502, { error: e.blocked ? "blocked" : "unreachable", detail: netWhy(e) }); }
      const all = read(u), ids = [];
      for (const s of all.sources) {
        if (s.kind !== "dav" || s.dav.server !== old.server || s.dav.address !== old.address || s.dav.ca !== old.ca || s.dav.certName !== old.certName || new URL(s.url).origin !== new URL(src.url).origin) continue;
        if (got) { const { ca, fingerprint, certName, ...rest } = s.dav; s.dav = { ...rest, ...got }; }
        ids.push(s.id);
      }
      if (got) write(u, all);
      for (const id of ids) { forget(u, id); problems.delete(`${u}:${id}`); }
      opts.changed?.(u, "calendar");
      send(res, 200, { ids });
    },
    // An .ics file's events as a calendar of their own (R), named after the file: { name, ics } → { source, count }.
    "POST /api/calendar/upload": async (req, res, url, send) => {
      const b = await bodyJson(req, 6_000_000);
      const text = typeof b?.ics === "string" ? b.ics : "";
      if (!/BEGIN:VCALENDAR/.test(text)) return send(res, 400, { error: "not-calendar" });
      let count;
      try { count = parseIcs(text).events.length; } catch { return send(res, 400, { error: "not-calendar" }); }
      if (!count) return send(res, 400, { error: "empty" });
      const u = req.user.id, now = read(u);
      if (now.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      const name = (str(b?.name ?? "", 60).replace(/\.(ics|ical|ifb|icalendar)$/i, "").trim() || "Uploaded events");
      const s = { id: newId(), kind: "upload", name, color: nextColor(now.sources.length), hidden: false, at: Date.now() };
      fs.mkdirSync(feedDir, { recursive: true, mode: 0o700 });
      writeWhole(feedFile(u, s.id), text);
      now.sources.push(s); write(u, now);
      opts.changed?.(u, "calendar");
      send(res, 200, { source: shown(s, u), count });
    },
    // The switches over the calendars: { all } and/or { kinds: [the kinds that are off] }.
    "PUT /api/calendar/sources/off": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const s = read(req.user.id), was = offOf(s);
      const next = { all: typeof b?.all === "boolean" ? b.all : was.all, kinds: Array.isArray(b?.kinds) ? [...new Set(b.kinds.filter((k) => KINDS.includes(k)))] : was.kinds };
      s.off = next; write(req.user.id, s);
      opts.changed?.(req.user.id, "calendar");
      send(res, 200, { off: offOf(s) });
    },
    // The calendars in the order given ({ ids }): a day's whole-day events show in this order. Ids not given keep their place after.
    "PUT /api/calendar/sources/order": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      if (!Array.isArray(b?.ids)) return send(res, 400, { error: "bad-request" });
      const all = read(req.user.id), at = new Map(b.ids.slice(0, MAX_SOURCES).map((id, i) => [String(id), i]));
      all.sources = all.sources.map((s, i) => ({ s, k: at.get(s.id) ?? MAX_SOURCES + i })).sort((x, y) => x.k - y.k).map((x) => x.s);
      write(req.user.id, all);
      opts.changed?.(req.user.id, "calendar");
      send(res, 200, { sources: all.sources.map((x) => shown(x, req.user.id)) });
    },
    "DELETE /api/calendar/sources": (req, res, url, send) => {
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (!src) return send(res, 404, { error: "not-found" });
      all.sources = all.sources.filter((s) => s !== src);
      write(req.user.id, all);
      forget(req.user.id, src.id);
      if (/^[\w-]+$/.test(src.id)) fs.rmSync(feedFile(req.user.id, src.id), { force: true });
      send(res, 200, { ok: true });
    },
    // A new key for a feed (the old one stops working).
    "POST /api/calendar/sources/key": (req, res, url, send) => {
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (src?.kind !== "feed") return send(res, 404, { error: "not-found" });
      const k = newKey(req.user.id, src.id);
      src.feed.hash = k.hash;
      write(req.user.id, all);
      send(res, 200, { key: k.key });
    },
    // Which holiday lists show: { ids: ["us", "jewish"] }. The ones switched off go; the new ones are added.
    "PUT /api/calendar/holidays": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const ids = new Set((Array.isArray(b?.ids) ? b.ids : []).map(String).filter((id) => HOLIDAYS.some((h) => h.id === id)));
      const all = read(req.user.id);
      all.sources = all.sources.filter((s) => s.kind !== "holiday" || ids.has(s.holiday));
      for (const id of ids) {
        if (all.sources.some((s) => s.holiday === id) || all.sources.length >= MAX_SOURCES) continue;
        const h = HOLIDAYS.find((x) => x.id === id);
        all.sources.push({ id: newId(), kind: "holiday", name: h.name, color: nextColor(all.sources.length), hidden: false, url: h.url, holiday: id });
      }
      all.holidaysChosen = true;
      write(req.user.id, all);
      send(res, 200, { sources: all.sources.map((x) => shown(x, req.user.id)) });
    },
    // The events between from and to (ms). ?now reads again (not more than every 10 seconds per calendar).
    // ?wait=ms: how long to wait for calendars not read yet (at most 9 s); the ones still coming are in `pending`, to ask again.
    "GET /api/calendar/events": async (req, res, url, send) => {
      const from = Number(url.searchParams.get("from")), to = Number(url.searchParams.get("to"));
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return send(res, 400, { error: "bad-request" });
      const w = Number(url.searchParams.get("wait"));
      const wait = url.searchParams.has("wait") && Number.isFinite(w) ? Math.min(Math.max(w, 0), sourceMs + 1000) : undefined;
      send(res, 200, { ...(await events(req.user.id, from, to, { fresh: url.searchParams.has("now"), tz: str(url.searchParams.get("tz"), 64), wait, byDone: url.searchParams.get("done") === "at", only: url.searchParams.has("only") ? [url.searchParams.get("only")] : null, max: opts.answerMax ?? ANSWER_MAX })), at: Date.now() });
    },
    // One task of a Priore calendar in full, for the popup a press on it opens (prioreTask.js): ?src=<calendar>&id=<task>.
    "GET /api/calendar/priore-task": async (req, res, url, send) => {
      const found = exists(req.user.id)?.sources.find((x) => x.id === url.searchParams.get("src") && x.kind === "focus" && x.key);
      if (!found) return send(res, 404, { error: "not-found" });
      const src = { ...found, pub: !homeOk(req.user.id) };
      const base = focusBase(src.url);
      const ask = async (p, query = {}) => {
        const u = new URL(p, base);
        for (const [k, v] of Object.entries(query)) if (v != null && v !== "") u.searchParams.set(k, v);
        const r = await request(u.href, { keys: keysOf(src), time: sourceMs, publicOnly: !!src.pub });
        if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
        return JSON.parse(r.body.toString("utf8"));
      };
      try { send(res, 200, await prioreTask(ask, url.searchParams.get("id"))); }
      catch (e) { send(res, e.reason === "locked" ? 422 : e.status === 404 ? 404 : e.status === 400 ? 400 : 502, { error: e.reason === "locked" ? "locked" : e.status === 404 ? "not-found" : e.status === 401 || e.status === 403 ? "key" : e.blocked ? "blocked" : "unreachable" }); }
    },
    // The statuses a task in one list can be given: ?src=<calendar>&list=<list id>.
    "GET /api/calendar/priore-statuses": async (req, res, url, send) => {
      const found = exists(req.user.id)?.sources.find((x) => x.id === url.searchParams.get("src") && x.kind === "focus" && x.key);
      if (!found) return send(res, 404, { error: "not-found" });
      const src = { ...found, pub: !homeOk(req.user.id) };
      const base = focusBase(src.url);
      const ask = async (p, query = {}) => {
        const u = new URL(p, base);
        for (const [k, v] of Object.entries(query)) if (v != null && v !== "") u.searchParams.set(k, v);
        const r = await request(u.href, { keys: keysOf(src), time: sourceMs, publicOnly: !!src.pub });
        if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
        return JSON.parse(r.body.toString("utf8"));
      };
      try { send(res, 200, await prioreChoices(ask, url.searchParams.get("list"))); }
      catch (e) { send(res, e.reason === "locked" ? 422 : e.status === 400 ? 400 : 502, { error: e.reason === "locked" ? "locked" : e.status === 401 || e.status === 403 ? "key" : e.blocked ? "blocked" : "unreachable" }); }
    },
    // A change to one Priore task from its popup: { src, id, title?, description?, due? } (prioreTask.js editBody).
    "PATCH /api/calendar/priore-task": async (req, res, url, send) => {
      const b = await bodyJson(req, 40_000);
      const src = exists(req.user.id)?.sources.find((x) => x.id === String(b?.src ?? "") && x.kind === "focus" && x.key);
      if (!src) return send(res, 404, { error: "not-found" });
      const id = String(b?.id ?? "");
      const body = editBody(b);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || !body) return send(res, 400, { error: "bad-request" });
      try {
        const r = await request(new URL(`/api/v1/tasks/${id}`, focusBase(src.url)).href, { method: "PATCH", body: JSON.stringify(body),
          keys: { ...keysOf(src), "content-type": "application/json" }, time: sourceMs, publicOnly: !homeOk(req.user.id) });
        if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status, said: prioreSaid(r) });
        stale(req.user.id, src.id);
        opts.changed?.(req.user.id, "priore");
        send(res, 200, { ok: true });
      } catch (e) {
        if (e.reason === "locked") return send(res, 422, { error: "locked" });
        send(res, e.status === 401 || e.status === 403 ? 403 : e.status === 404 ? 404 : e.status === 400 ? 400 : 502, { error: e.status === 403 ? "read-only" : e.status === 404 ? "not-found" : e.blocked ? "blocked" : "unreachable", said: e.said ?? prioreSaid(null, e) });
      }
    },
    // A new event on a CalDAV calendar: { src, title, where, notes, allDay, day, endDay | at, end, repeat?, tz?, copy? }.
    // copy: { src, ref?, uid, rid }, the event it is a copy of, when that one's texts were too long to be shown whole.
    "POST /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 100_000);
      const { src } = findSrc(req.user.id, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      if (tooLong(b)) return send(res, 400, { error: "too-long" });
      const e = eventInput(b);
      if (!e) return send(res, 400, { error: "bad-request" });
      const repeat = repeatIn(b);
      if (!repeat || repeat === "keep" && b.repeat != null) return send(res, 400, { error: "bad-request" });
      // (the form's own name for it, the same each time it is sent, so it can look for it after no answer: createEvent.js)
      const uid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}@calendar-app$/.test(b.uid) ? b.uid : `${crypto.randomUUID()}@calendar-app`;
      try {
        if (b.copy && !(await wholeTexts(req.user.id, b.copy, e))) return send(res, 409, { error: "changed" });
        await pin(req.user.id, src);
        await putFile(src, newHref(src, uid), newEvent(uid, e, { repeat: repeat === "keep" ? "none" : repeat, tz: str(b.tz, 64) }), null, null, "");
        done(req.user.id, src, res, send, { uid });
      } catch (err) {
        // (it may be there all the same: told as "timeout", so the form looks for it before it adds it again)
        if (err.untouched === false && !(err.status >= 400 && err.status < 500)) { unsure(req.user.id, src); return send(res, 502, { error: "timeout" }); }
        writeErr(res, send, err);
      }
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
          const at = src.kind === "holiday" ? HOLIDAYS.find((h) => h.id === src.holiday)?.url : null;
          texts = [await linkText(at ? { ...src, url: at } : { ...src, pub: !homeOk(u) })];
        }
        const ics = joinCalendar(texts, src.name);
        send(res, 200, { name: src.name, ics, count: (ics.match(/^BEGIN:VEVENT/gm) ?? []).length });
      } catch (e) { send(res, 502, { error: reason(e) }); }
    },
    // Put the events of an .ics file into a CalDAV calendar: { src, ics }. Each event (with its changed times) becomes a
    // file of its own; one already there (the same UID) is left as it is. { added, existed, failed, total }.
    "POST /api/calendar/import": async (req, res, url, send) => {
      const b = await bodyJson(req, 6_000_000);
      const u = req.user.id, { src } = findSrc(u, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const text = typeof b?.ics === "string" ? b.ics : "";
      if (!/BEGIN:VCALENDAR/i.test(text)) return send(res, 400, { error: "not-calendar" });
      const { list, total } = splitForImport(text, 2000);
      if (!list.length) return send(res, 400, { error: "empty" });
      await pin(u, src).catch(() => {}); // (not reached: each event below says so)
      let added = 0, existed = 0, failed = 0, stop = null;
      for (let i = 0; i < list.length && !stop; i += 4) {
        await Promise.all(list.slice(i, i + 4).map(async (x) => {
          try { if ((await putNew(src, x.uid, x.text)).was) existed++; else added++; }
          catch (e) { if (e.changed) existed++; else if (e.login) stop = e; else failed++; }
        }));
      }
      if (stop && !added) return send(res, 422, { error: stop.reason === "locked" ? "locked" : "login" });
      done(u, src, res, send, { added, existed, failed, total, skipped: total - list.length });
    },
    // Change an event: { src, ref: { href, etag }, uid?, rid?, scope?, repeat?, tz?, ...what it says } (icsEdit.js changeEvent).
    // Refused (409 changed) when it changed elsewhere since. "This and following" starts a new series in a file of its own.
    // to: another of the person's calendars it moves to (any CalDAV one, on this server or another), with its changes:
    // the whole event, every time of a series.
    // The very same request again (its answer was lost): saved, when the files are still as it left them. `tried` with
    // "changed": an earlier try from the same version may be what changed it. "twice": one left the event in two places, and
    // the copy this one would write to was changed since. `twice` with "ok": saved, and an earlier try's copy may be there.
    "PUT /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 100_000), u = req.user.id;
      const { src } = findSrc(u, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      if (tooLong(b)) return send(res, 400, { error: "too-long" });
      const e = eventInput(b), href = String(b?.ref?.href ?? "");
      if (!e || !inside(src, href)) return send(res, 400, { error: "bad-request" });
      const to = b?.to != null && String(b.to) !== src.id ? findSrc(u, String(b.to)).src : null;
      if (b?.to != null && String(b.to) !== src.id && to?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const repeat = repeatIn(b);
      if (!repeat) return send(res, 400, { error: "bad-request" });
      try {
        const k = JSON.stringify([u, src.id, href]);
        await inTurn(k, async () => {
          const t = tries.get(k), wish = hash(JSON.stringify(b)).toString("hex"), ref = b.ref.etag || null, tried = !!t && t.ref === ref;
          const answer = (x) => { stale(u, src.id); done(u, to ?? src, res, send, x); };
          if (t?.wish === wish) {
            let all = true;
            for (const f of t.want) { const there = sure(await lookAt(u, f)); all &&= f.texts ? asLeft(f, there, f.texts.slice(-1)) : !!there.gone; }
            if (all) { t.left = t.left.filter((f) => !t.want.includes(f)); return answer({ ...t.answer, ...(await clearLeft(u, t)) }); }
          }
          const now = await getFile(src, href).catch((err) => { throw missing(err) ? Object.assign(err, { tried }) : err; });
          if (ref && now.etag && !sameVersion(now.etag, ref)) throw Object.assign(new Error("it changed"), { changed: true, tried });
          const etag = ref || now.etag || null;
          const out = changeEvent(now.data, { uid: b.uid ? str(b.uid, 1000) : undefined, rid: ridOf(b), scope: to ? "all" : scopeOf(b), e, repeat, tz: str(b.tz, 64), now: moment() });
          const next = out.next ? newHref(src, out.next.uid) : null, there = to?.id ?? src.id;
          // What an earlier try left goes only once this one is written, so a calendar that doesn't answer now is in nobody's
          // way. (a series that goes on from a time: only while this file is still whole, or it has the only copy of its times)
          const left = (t?.left ?? []).filter((f) => !f.split || sameText(now.data, t.before));
          const to1 = left.findIndex((f) => f.src === there && (to ? !f.split : f.href === next));
          let mine = null; // (the one this change writes to itself)
          if (to1 >= 0) {
            const [f] = left.splice(to1, 1), at = await lookAt(u, f);
            if (at.error) throw Object.assign(at.error, { at: to ? "maybe" : "twice" });
            if (!at.gone && !asLeft(f, at)) { t.left = t.left.filter((x) => x !== f); throw Object.assign(new Error("an earlier try left it twice"), { twice: true }); }
            if (!at.gone) mine = { f, at };
          }
          const same = !!mine && t.wish === wish && asLeft(mine.f, mine.at, mine.f.texts.slice(-1));
          const text = out.next?.text ?? out.text, known = (x) => (x?.etag && !sameVersion(x.etag, etag) ? x.etag : null); // (a version that changes with the file)
          const own = { src: src.id, href, texts: to ? null : [out.text] };
          const copy = to || next ? { src: there, href: next ?? mine?.f.href, uid: out.next?.uid ?? out.uid, split: !!next, texts: same ? mine.f.texts : [...(mine?.f.texts ?? []), text].slice(-5), etag: same ? mine.f.etag : null } : null;
          const change = { wish, ref, before: now.data, want: [own, copy].filter(Boolean), left: [...left, copy].filter(Boolean), answer: to ? { moved: to.id } : next ? { uid: out.next.uid } : {} }; // (uid: the new series, which has the time that was changed)
          tries.delete(k);
          if (now.data.length < 500_000) tries.set(k, change);
          if (tries.size > 50) tries.delete(tries.keys().next().value);
          try {
            if (to) {
              await pin(u, to).catch(() => {});
              try { await moveFile(u, src, href, etag, to, out, now.data, copy, mine?.at, same); }
              finally { copy.etag = known(copy); }
            } else {
              // The new series first: if that fails, the old one is still whole. It goes again only when the old one clearly
              // wasn't shortened: else the times from here on would be in neither. When both may be there, that is said.
              // (one that is there already and isn't an earlier try's as it was left: someone changed it, and it stays)
              if (next && !same) {
                try { copy.etag = known(await putFile(src, next, text, mine?.at.etag ?? null, mine?.at.data ?? null, now.data)); }
                catch (err) { throw err.untouched && !mine && !(err.changed && err.there) ? err : Object.assign(err, { at: "twice" }); }
              }
              try { own.etag = known(await putFile(src, href, out.text, etag, now.data)); }
              catch (err) {
                const undone = !next || (err.untouched && await dropFile(src, next, null, out.next.uid).then(() => true, (x) => x.gone));
                throw undone ? err : Object.assign(err, { at: "twice" });
              }
            }
          } catch (err) {
            if (!err.at || err.at === "old") change.left = left; // (nothing of this one stayed)
            unsure(u, src, ...(to ? [to] : []));
            throw err;
          }
          change.left = left;
          answer({ ...change.answer, ...(await clearLeft(u, change)) });
        });
      } catch (err) { writeErr(res, send, err); }
    },
    // Delete an event: { src, ref, uid?, rid?, scope? } (icsEdit.js removeEvent).
    "DELETE /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const { src } = findSrc(req.user.id, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const href = String(b?.ref?.href ?? ""), etag = String(b?.ref?.etag ?? "");
      if (!inside(src, href) || !etag) return send(res, 400, { error: "bad-request" });
      try {
        // A whole event's file goes; one time of a series (or the times from one on) is taken out of the file.
        const now = await getFile(src, href);
        if (now.etag && !sameVersion(now.etag, etag)) return send(res, 409, { error: "changed" });
        const out = removeEvent(now.data, { uid: b.uid ? str(b.uid, 1000) : undefined, rid: ridOf(b), scope: scopeOf(b), now: moment() });
        if (out.gone) await dropFile(src, href, etag);
        else await putFile(src, href, out.text, etag, now.data);
        done(req.user.id, src, res, send);
      } catch (err) { writeErr(res, send, err); }
    },
    // Another app sends its events: Authorization: Bearer <the calendar's key>, and either
    // JSON { events: [...] } (see feedToIcs) or an iCalendar file (content-type text/calendar). It replaces what it sent before.
    // Needs no sign-in: the key is the sign-in, and it can only fill this one calendar.
    "POST /api/calendar/feed": async (req, res, url, send) => {
      const nope = () => send(res, 401, { error: "key" });
      const k = feedKey(req);
      if (!k) return nope();
      const { u, id, secret } = k;
      const text = await body(req, 1_000_000);
      let ics;
      let sent = null;
      if (/text\/calendar/i.test(req.headers["content-type"] ?? "")) ics = /BEGIN:VCALENDAR/.test(text) ? text : null;
      else { try { const list = JSON.parse(text)?.events; ics = feedToIcs(list); sent = list?.length; } catch { ics = null; } }
      if (ics == null) return send(res, 400, { error: "bad-request" });
      // Read again now the body is in: the person may have changed their calendars meanwhile (or removed this one,
      // or made a new key). Only this calendar's "last sent" changes; its events go in their own file.
      const now = exists(u), mine = now?.sources.find((s) => s.id === id && s.kind === "feed");
      if (!mine || !keyFits(mine, secret)) return nope();
      fs.mkdirSync(feedDir, { recursive: true, mode: 0o700 });
      writeWhole(feedFile(u, id), ics);
      delete mine.feed.ics;
      mine.feed.at = Date.now();
      write(u, now);
      stale(u, id);
      opts.changed?.(u, "calendar");
      const events = parseIcs(ics).events.length;
      send(res, 200, { ok: true, events, ...(sent > events ? { skipped: sent - events } : {}) }); // (skipped: no name, a day or time there isn't, or past the 2000th)
    },
  };
  // The person's Priore calendars with their keys (server side only), for the kept keys (prioreKeys.js).
  Object.defineProperty(routes, "prioreSources", { value: (u) => (exists(u)?.sources ?? []).filter((x) => x.kind === "focus" && x.key).map((x) => ({ url: focusBase(x.url), key: x.key, name: x.name })) });
  Object.defineProperty(routes, "events", { value: events });
  // Whether a request carries a calendar's own key (index.js lets it in with sign-in off, from any page).
  Object.defineProperty(routes, "feedKeyOk", { value: (req) => !!feedKey(req) });
  return routes;
}
