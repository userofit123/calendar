// Reminders: when each event's reminders go off, and getting them to the person's devices.
// - An event's own reminders come from its calendar (VALARM); an event without any gets the person's usual ones
//   (Settings → Notifications: one list for events at a time, one for whole-day events). Calendars can be left out.
// - GET /api/reminders: the ones going off between two times, for the apps to set alarms by (the page while it is
//   open, the desktop app, the Android app while closed).
// - Web Push: each browser or installed web app that turned them on gets them from here, also while it is closed.
//   The server looks every minute for the ones that went off since its last look. One that couldn't be sent, or whose
//   calendar couldn't be read, is tried again every minute until it is 15 minutes late.
// Kept in reminders.json: each person's settings, their browsers' push subscriptions (each with the reminders it got
// lately, so none comes twice, and the ones still to be sent), and the time of the last look.
import path from "node:path";
import crypto from "node:crypto";
import { bodyJson, safeFetch } from "./net.js";
import { toMoment } from "./ics.js";
import { loadKeys, sendPush, endpointOk } from "./webpush.js";
import { savedFile, isObject } from "./saved.js";
import { complain } from "./log.js";

export const TIMED_DEFAULT = [10];
export const DAY_DEFAULT = [900]; // the day before at 9:00
export const DAILY_DEFAULT = { on: true, at: 480 }; // the day's summary, at 8:00 on the device's clock
const MAX_LEAD = 4 * 7 * 1440; // minutes: a reminder at most 4 weeks before, as an event can have (calendar.js)
const LOOK_MS = 60_000, LATE_MS = 15 * 60_000; // looked for every minute; one more than 15 minutes late is dropped
const DAY = 86400_000;
const MAX_SPAN = 8 * DAY; // the longest time GET /api/reminders answers for: the Android app asks for a week (src/core/reminders.js)
const AHEAD = MAX_LEAD * 60_000 + DAY; // how far ahead an event can be whose reminder goes off now (whole days: a day more)
const ZONE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

const minutesList = (v, max = 5) => Array.isArray(v) && v.length <= max && v.every((m) => Number.isInteger(m) && m >= -1440 && m <= MAX_LEAD)
  ? [...new Set(v)].sort((a, b) => a - b) : null;
const zoneOk = (z) => { if (!ZONE.test(String(z ?? ""))) return false; try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; } };

// A calendar's own usual reminders, where the person changed them for it ({ timed, allDay }, each a list or left
// out for the usual ones): an event without reminders of its own gets these in place of the usual ones.
const calsOk = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length <= 100
  && Object.entries(v).every(([k, c]) => k.length <= 40 && c && typeof c === "object"
    && (c.timed === undefined || minutesList(c.timed)) && (c.allDay === undefined || minutesList(c.allDay)));
const dailyOk = (v) => v && typeof v === "object" && typeof v.on === "boolean" && Number.isInteger(v.at) && v.at >= 0 && v.at < 1440;

// When one event's reminders go off: { id, at, ... } for each, ms. e: an event as calendar.js lists it.
export function firesOf(e, settings, tz) {
  const own = Array.isArray(e.alarms), cal = settings.cals?.[e.src] ?? {};
  const list = own ? e.alarms : e.allDay ? cal.allDay ?? settings.allDay : cal.timed ?? settings.timed;
  // A whole day's are clock times ("9:00 that day"), also on a day the clocks change.
  const [y, m, d] = e.allDay && e.day ? e.day.split("-").map(Number) : [];
  const before = (min) => (y ? toMoment(y, m - 1, d, 0, -min, 0, tz || "UTC") : e.at - min * 60_000), start = before(0);
  return list.filter((min) => min <= MAX_LEAD).map((min) => ({
    id: crypto.createHash("sha256").update(`${e.src}|${e.uid}|${e.rid ?? e.at}|${min}`).digest("base64url").slice(0, 22),
    at: before(min), start, min,
  }));
}

export function createReminders(dir, { calendar, subject = process.env.PUSH_SUBJECT || "https://github.com/userofit123/calendar", fetcher = safeFetch, look = LOOK_MS,
  signedIn = () => true } = {}) { // signedIn (auth.js): whether a browser's subscription still belongs to a sign-in
  const file = savedFile(path.join(dir, "reminders.json"), { ok: (v) => isObject(v?.users) && Object.values(v.users).every((u) => isObject(u) && (u.subs === undefined || Array.isArray(u.subs))) });
  const state = file.read() ?? { users: {} };
  const save = () => file.write(state), trySave = () => file.tryWrite(state);
  const keys = loadKeys(dir);
  const userOf = (u) => (state.users[u] ??= { settings: { timed: TIMED_DEFAULT, allDay: DAY_DEFAULT, off: [], tz: "" }, subs: [] });
  // Each device has its own (Settings > Notifications, on that device): its usual reminders, its calendars that don't
  // remind and its time zone, kept by the device's id (X-Calendar-Device). A device that never set its own has the
  // person's (what every device had before devices had their own).
  const settingsOf = (u, dev) => ({ timed: TIMED_DEFAULT, allDay: DAY_DEFAULT, off: [], tz: "", cals: {}, daily: DAILY_DEFAULT, ...(state.users[u]?.settings ?? {}), ...((dev && state.users[u]?.devs?.[dev]) ?? {}) });
  const devOf = (req) => { const d = String(req.headers?.["x-calendar-device"] ?? ""); return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : null; };

  // The reminders going off from `from` to `to` (ms), oldest first: { list, unread }. unread: the calendars that couldn't
  // be read, or not yet (what they sent before is used meanwhile).
  async function lookFor(u, from, to, dev) {
    const s = settingsOf(u, dev);
    // The events are asked for by whole days (the same days all day long), so what the calendars sent is reused.
    const day0 = Math.floor(from / DAY) * DAY - DAY;
    const { events, failed = [], pending = [] } = await calendar.events(u, day0, Math.ceil(to / DAY) * DAY + AHEAD, { tz: s.tz, wait: 20_000 });
    const out = summaries(u, s, events, from, to, dev);
    for (const e of events) {
      if (s.off.includes(e.src) || e.task) continue;
      for (const f of firesOf(e, s, s.tz)) {
        if (f.at <= from || f.at > to) continue;
        out.push({ id: f.id, at: f.at, start: f.start, min: f.min, title: e.title || "(No title)", allDay: !!e.allDay,
          ...(e.day ? { day: e.day } : {}), where: e.where ?? null, src: e.src });
      }
    }
    return { list: out.sort((a, b) => a.at - b.at), unread: [...failed.map((x) => x.id), ...pending] };
  }
  const due = async (...a) => (await lookFor(...a)).list;

  // The day's summary (on by default, at the device's own time): what's on today, from the calendars that remind
  // on this device. A day with nothing on gets none.
  const ymdIn = (ms, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  function summaries(u, s, events, from, to, dev) {
    const d = s.daily ?? DAILY_DEFAULT, out = [];
    if (!d.on) return out;
    const days = new Set([ymdIn(from, s.tz), ymdIn(to, s.tz)]);
    for (let t = from; t < to; t += DAY / 2) days.add(ymdIn(t, s.tz));
    for (const day of days) {
      const [y, m, dd] = day.split("-").map(Number);
      const start = toMoment(y, m - 1, dd, 0, 0, 0, s.tz || "UTC"), end = toMoment(y, m - 1, dd + 1, 0, 0, 0, s.tz || "UTC");
      const at = toMoment(y, m - 1, dd, 0, d.at, 0, s.tz || "UTC");
      if (at <= from || at > to) continue;
      const today = events.filter((e) => !s.off.includes(e.src) && !(e.task && e.done)
        && (e.allDay ? e.day <= day && (e.endDay ?? e.day) > day : e.at < end && (e.end ?? e.at) > start));
      if (!today.length) continue;
      today.sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || (a.at ?? 0) - (b.at ?? 0));
      out.push({ id: crypto.createHash("sha256").update(`daily|${dev ?? ""}|${day}`).digest("base64url").slice(0, 22), at, start: at,
        summary: true, list: today.map((e) => ({ title: e.title || "(No title)", allDay: !!e.allDay, at: e.allDay ? null : e.at, task: !!e.task })) });
    }
    return out;
  }

  // What a reminder says, the same on every device: its name, and when and where.
  const message = (r, tz, clock = "") => {
    if (r.summary) {
      const t = (ms) => new Date(ms).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", ...(clock ? { hour12: clock === "12" } : {}), ...(tz ? { timeZone: tz } : {}) });
      const n = r.list.length, shown = r.list.slice(0, 6).map((e) => `${e.allDay ? (e.task ? "Task" : "All day") : t(e.at)} · ${e.title}`);
      if (n > 6) shown.push(`and ${n - 6} more`);
      return { kind: "summary", id: r.id, title: `Today: ${n} ${n === 1 ? "thing" : "things"}`, body: shown.join("\n"), at: r.at, start: r.start };
    }
    const when = r.allDay ? "All day" : new Date(r.start).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", ...(clock ? { hour12: clock === "12" } : {}), ...(tz ? { timeZone: tz } : {}) });
    return { kind: "reminder", id: r.id, title: r.title, body: [when, r.where].filter(Boolean).join(" · "), at: r.at, start: r.start };
  };

  // Subscriptions whose sign-in has ended go (also ones left by earlier versions, which kept them); dev, all: those of a
  // device that signed out, or every one.
  function tidy(u, { dev = null, all = false } = {}) {
    const me = state.users[u];
    if (!me?.subs?.length) return;
    const keep = me.subs.filter((x) => !all && !(dev && x.dev === dev) && signedIn(u, { session: x.session, dev: x.dev }));
    if (keep.length !== me.subs.length) { me.subs = keep; trySave(); }
  }

  // One browser's reminders: the new ones, and the ones it is still waiting for. All are noted as waiting first, then sent
  // together, so a push service that doesn't answer holds up neither the others nor the next look. Each is noted as soon
  // as it is sent.
  const nameOf = (r) => `${r.id}.${r.at}`; // (an event moved to another time reminds again)
  async function deliver(u, sub, list, since) {
    const subscribed = (x) => x.endpoint === sub.endpoint;
    if (!state.users[u].subs.some(subscribed)) return; // signed out meanwhile
    const due = list.filter((r) => !sub.sent[nameOf(r)] && (r.at > since(r) || sub.wait[nameOf(r)]));
    const fresh = due.filter((r) => !sub.wait[nameOf(r)]);
    for (const r of fresh) sub.wait[nameOf(r)] = r.at;
    if (fresh.length) trySave();
    await Promise.all(due.map(async (r) => {
      const k = nameOf(r);
      const how = await sendPush(fetcher, keys, sub, message(r, settingsOf(u, sub.dev ?? null).tz, state.users[u]?.clock ?? ""), { subject, topic: r.id });
      if (how === "ok") { sub.sent[k] = r.at; delete sub.wait[k]; trySave(); }
      else if (how === "gone" && state.users[u].subs.some(subscribed)) { state.users[u].subs = state.users[u].subs.filter((x) => !subscribed(x)); trySave(); }
    }));
  }

  // Every minute: the reminders that went off since the last look, to each person's browsers that asked for them.
  // me.last: the last look. me.behind: for a calendar that couldn't be read since, the last look that did read it; ""
  // for the day's summary, which is made of all of them.
  const SAVE_LAST = 10 * 60_000; // (the time of the last look alone is written this often)
  let running = null;
  const tick = (now = Date.now()) => (running ? Promise.resolve() : (running = lookAll(now).finally(() => (running = null))));
  async function lookAll(now) {
    for (const [u, me] of Object.entries(state.users)) {
      tidy(u);
      if (!me.subs?.length) continue;
      const from = now - LATE_MS, last = me.last ?? now - look, was = me.behind ?? {}, behind = {};
      const since = (src) => Math.max(was[src] ?? last, from);
      for (const sub of me.subs) for (const kept of [(sub.sent ??= {}), (sub.wait ??= {})]) for (const k in kept) if (kept[k] <= from - LATE_MS) delete kept[k];
      // each device's browser gets its own device's reminders
      const byDev = new Map();
      for (const sub of me.subs) byDev.set(sub.dev ?? "", [...(byDev.get(sub.dev ?? "") ?? []), sub]);
      let ok = true;
      await Promise.all([...byDev].map(async ([dev, subs]) => {
        let got;
        try { got = await lookFor(u, from, now, dev || null); }
        catch (e) { ok = false; complain("reminders:" + e.message, "Calendar: reminders couldn't be worked out, tried again in a minute:", e); return; }
        for (const src of got.unread.length ? [...got.unread, ""] : []) behind[src] = since(src);
        await Promise.all(subs.map((sub) => deliver(u, sub, got.list, (r) => since(r.src ?? ""))));
      }));
      const late = Object.keys(behind).filter((src) => src && !(src in was)).length;
      if (late) complain("unread", `Calendar: ${late === 1 ? "a calendar" : late + " calendars"} couldn't be read, so new reminders from there wait until it can (Settings > Calendars says why).`);
      me.behind = ok ? behind : { ...was, ...behind };
      if (ok) me.last = now;
      if (Math.abs(now - (me.saved ?? 0)) >= SAVE_LAST || JSON.stringify(was) !== JSON.stringify(me.behind)) { me.saved = now; trySave(); }
    }
  }
  const timer = look > 0 ? setInterval(() => tick().catch((e) => complain("tick:" + e.message, "Calendar: looking for reminders failed:", e)), look) : null;
  timer?.unref?.();

  const routes = {
    // { timed, allDay, off, tz, pushKey }: pushKey is what a browser subscribes with.
    "GET /api/reminders/settings": (req, res, url, json) => json(res, 200, { ...settingsOf(req.user.id, devOf(req)), clock: state.users[req.user.id]?.clock ?? "", pushKey: keys.pub.toString("base64url") }),
    // (this device's own, when it says which it is)
    "PUT /api/reminders/settings": async (req, res, url, json) => {
      const dev = devOf(req), b = await bodyJson(req, 10_000), me = userOf(req.user.id), s = { ...settingsOf(req.user.id, dev) };
      if (b.timed !== undefined) { const v = minutesList(b.timed); if (!v) return json(res, 400, { error: "bad-request" }); s.timed = v; }
      if (b.allDay !== undefined) { const v = minutesList(b.allDay); if (!v) return json(res, 400, { error: "bad-request" }); s.allDay = v; }
      if (b.off !== undefined) { if (!Array.isArray(b.off) || b.off.length > 100 || !b.off.every((x) => typeof x === "string" && x.length <= 40)) return json(res, 400, { error: "bad-request" }); s.off = b.off; }
      if (b.tz !== undefined) { if (b.tz && !zoneOk(b.tz)) return json(res, 400, { error: "bad-request" }); s.tz = b.tz || ""; }
      if (b.cals !== undefined) { if (!calsOk(b.cals)) return json(res, 400, { error: "bad-request" }); s.cals = Object.fromEntries(Object.entries(b.cals).map(([k, c]) => [k, { ...(c.timed ? { timed: minutesList(c.timed) } : {}), ...(c.allDay ? { allDay: minutesList(c.allDay) } : {}) }]).filter(([, c]) => Object.keys(c).length)); }
      if (b.daily !== undefined) { if (!dailyOk(b.daily)) return json(res, 400, { error: "bad-request" }); s.daily = { on: b.daily.on, at: b.daily.at }; }
      // the time's form, for the whole account (every device, and what reminders say): "24", "12", or "" as the device has it
      if (b.clock !== undefined) { if (!["", "12", "24"].includes(b.clock)) return json(res, 400, { error: "bad-request" }); me.clock = b.clock; if (Object.keys(b).length === 1) { save(); return json(res, 200, { ...s, clock: me.clock }); } }
      if (dev) { const { timed, allDay, off, tz, cals, daily } = s; (me.devs ??= {})[dev] = { timed, allDay, off, tz, cals, daily }; }
      else me.settings = s;
      save();
      json(res, 200, s);
    },
    // ?from&to (ms; at most MAX_SPAN): the reminders going off then.
    "GET /api/reminders": async (req, res, url, json) => {
      const now = Date.now(), from = Number(url.searchParams.get("from") ?? now), to = Number(url.searchParams.get("to") ?? now + DAY);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > MAX_SPAN) return json(res, 400, { error: "bad-request" });
      const dev = devOf(req), tz = settingsOf(req.user.id, dev).tz;
      json(res, 200, { reminders: (await due(req.user.id, from, to, dev)).map((r) => ({ ...r, ...message(r, tz, state.users[req.user.id]?.clock ?? "") })) });
    },
    // This browser's push subscription: { endpoint, keys: { p256dh, auth } }, as the browser gives it.
    "POST /api/reminders/push": async (req, res, url, json) => {
      const b = await bodyJson(req, 10_000), sub = b?.subscription;
      if (!endpointOk(sub?.endpoint) || typeof sub?.keys?.p256dh !== "string" || typeof sub?.keys?.auth !== "string" || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100)
        return json(res, 400, { error: "bad-request" });
      keys.keep?.();
      const me = userOf(req.user.id);
      const dev = devOf(req);
      // (the page sends it again at every start: what this browser already got stays noted)
      const { sent, wait } = me.subs.find((x) => x.endpoint === sub.endpoint) ?? {};
      if (!me.subs.length) me.last = Date.now(); // nobody was looked for until now
      me.subs = [...me.subs.filter((x) => x.endpoint !== sub.endpoint), { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, added: Date.now(), ...(dev ? { dev } : {}), ...(req.user.session ? { session: req.user.session } : {}), sent: sent ?? {}, wait: wait ?? {} }].slice(-20);
      save();
      json(res, 200, { ok: true });
    },
    "DELETE /api/reminders/push": async (req, res, url, json) => {
      const b = await bodyJson(req, 10_000), me = state.users[req.user.id];
      if (me) { me.subs = me.subs.filter((x) => x.endpoint !== String(b?.endpoint ?? "")); save(); }
      json(res, 200, { ok: true });
    },
    // A test, to this browser if it has a subscription (endpoint), else to all of the person's: { sent }.
    "POST /api/reminders/test": async (req, res, url, json) => {
      const b = await bodyJson(req, 10_000), me = state.users[req.user.id];
      const subs = (me?.subs ?? []).filter((x) => !b?.endpoint || x.endpoint === b.endpoint);
      let sent = 0;
      for (const sub of subs) if ((await sendPush(fetcher, keys, sub, { kind: "test", id: "test", title: "Calendar", body: "Reminders will show like this." }, { subject })) === "ok") sent++;
      json(res, 200, { sent, subscribed: subs.length });
    },
  };
  Object.defineProperty(routes, "tick", { value: tick });
  // For Settings > Devices: a device's reminders, in short: { push (its browser gets them while closed), calendarsOff,
  // timed, allDay }. And a device signed out: its own settings and its browser's subscription go.
  Object.defineProperty(routes, "summary", { value: (u, dev) => {
    const s = settingsOf(u, dev);
    return { push: !!state.users[u]?.subs?.some((x) => x.dev === dev), calendarsOff: s.off.length, timed: s.timed, allDay: s.allDay,
      calendarsOwn: Object.keys(s.cals ?? {}).length, daily: s.daily ?? DAILY_DEFAULT };
  } });
  Object.defineProperty(routes, "tidy", { value: tidy });
  Object.defineProperty(routes, "forgetDevice", { value: (u, dev) => {
    const me = state.users[u];
    if (!me) return;
    if (me.devs) delete me.devs[dev];
    me.subs = (me.subs ?? []).filter((x) => x.dev !== dev);
    save();
  } });
  Object.defineProperty(routes, "due", { value: due });
  // No more looks. Resolves once the one that is running is over: what it sent is then noted, and isn't sent again.
  Object.defineProperty(routes, "stop", { value: () => { clearInterval(timer); return Promise.resolve(running).catch(() => {}); } });
  return routes;
}
