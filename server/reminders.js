// Reminders: when each event's reminders go off, and getting them to the person's devices.
// - An event's own reminders come from its calendar (VALARM); an event without any gets the person's usual ones
//   (Settings → Notifications: one list for events at a time, one for whole-day events). Calendars can be left out.
// - GET /api/reminders: the ones going off between two times, for the apps to set alarms by (the page while it is
//   open, the desktop app, the Android app while closed).
// - Web Push: each browser or installed web app that turned them on gets them from here, also while it is closed.
//   The server looks every minute for the ones that went off since its last look.
// Kept in reminders.json: each person's settings, their browsers' push subscriptions, and the time of the last look.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { bodyJson, safeFetch } from "./net.js";
import { toMoment } from "./ics.js";
import { loadKeys, sendPush, endpointOk } from "./webpush.js";

export const TIMED_DEFAULT = [10];
export const DAY_DEFAULT = [900]; // the day before at 9:00
const MAX_LEAD = 7 * 1440; // minutes: a reminder at most a week before
const LOOK_MS = 60_000, LATE_MS = 15 * 60_000; // looked for every minute; one found more than 15 minutes late is dropped
const DAY = 86400_000;
const ZONE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

const minutesList = (v, max = 5) => Array.isArray(v) && v.length <= max && v.every((m) => Number.isInteger(m) && m >= -1440 && m <= MAX_LEAD)
  ? [...new Set(v)].sort((a, b) => a - b) : null;
const zoneOk = (z) => { if (!ZONE.test(String(z ?? ""))) return false; try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; } };

// When one event's reminders go off: { id, at, ... } for each, ms. e: an event as calendar.js lists it.
export function firesOf(e, settings, tz) {
  const own = Array.isArray(e.alarms);
  const list = own ? e.alarms : e.allDay ? settings.allDay : settings.timed;
  let start = e.at;
  if (e.allDay && e.day) { const [y, m, d] = e.day.split("-").map(Number); start = toMoment(y, m - 1, d, 0, 0, 0, tz || "UTC"); }
  return list.filter((min) => min <= MAX_LEAD).map((min) => ({
    id: crypto.createHash("sha256").update(`${e.src}|${e.uid}|${e.rid ?? e.at}|${min}`).digest("base64url").slice(0, 22),
    at: start - min * 60_000, start, min,
  }));
}

export function createReminders(dir, { calendar, subject = process.env.PUSH_SUBJECT || "https://github.com/userofit123/calendar", fetcher = safeFetch, look = LOOK_MS } = {}) {
  const file = path.join(dir, "reminders.json");
  let state;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); if (typeof state?.users !== "object") throw 0; } catch { state = { users: {} }; }
  const save = () => { fs.writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 }); fs.renameSync(file + ".tmp", file); };
  const keys = loadKeys(dir);
  const userOf = (u) => (state.users[u] ??= { settings: { timed: TIMED_DEFAULT, allDay: DAY_DEFAULT, off: [], tz: "" }, subs: [] });
  // Each device has its own (Settings > Notifications, on that device): its usual reminders, its calendars that don't
  // remind and its time zone, kept by the device's id (X-Calendar-Device). A device that never set its own has the
  // person's (what every device had before devices had their own).
  const settingsOf = (u, dev) => ({ timed: TIMED_DEFAULT, allDay: DAY_DEFAULT, off: [], tz: "", ...(state.users[u]?.settings ?? {}), ...((dev && state.users[u]?.devs?.[dev]) ?? {}) });
  const devOf = (req) => { const d = String(req.headers?.["x-calendar-device"] ?? ""); return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : null; };

  // The reminders going off from `from` to `to` (ms), oldest first.
  async function due(u, from, to, dev) {
    const s = settingsOf(u, dev);
    // The events are asked for by whole days (the same days all day long), so what the calendars sent is reused.
    const day0 = Math.floor(from / DAY) * DAY - DAY;
    const { events } = await calendar.events(u, day0, Math.max(day0 + 10 * DAY, Math.ceil(to / DAY) * DAY + 8 * DAY), { tz: s.tz, wait: 20_000 });
    const out = [];
    for (const e of events) {
      if (s.off.includes(e.src) || e.task) continue;
      for (const f of firesOf(e, s, s.tz)) {
        if (f.at <= from || f.at > to) continue;
        out.push({ id: f.id, at: f.at, start: f.start, min: f.min, title: e.title || "(No title)", allDay: !!e.allDay,
          ...(e.day ? { day: e.day } : {}), where: e.where ?? null, src: e.src });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }

  // What a reminder says, the same on every device: its name, and when and where.
  const message = (r, tz, clock = "") => {
    const when = r.allDay ? "All day" : new Date(r.start).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", ...(clock ? { hour12: clock === "12" } : {}), ...(tz ? { timeZone: tz } : {}) });
    return { kind: "reminder", id: r.id, title: r.title, body: [when, r.where].filter(Boolean).join(" · "), at: r.at, start: r.start };
  };

  async function pushTo(u, data, subs) {
    const me = state.users[u];
    if (!me?.subs?.length) return 0;
    let sent = 0, gone = false;
    await Promise.all((subs ?? me.subs).map(async (sub) => {
      const r = await sendPush(fetcher, keys, sub, data, { subject });
      if (r === "ok") sent++;
      if (r === "gone") { sub.gone = true; gone = true; }
    }));
    if (gone) { me.subs = me.subs.filter((x) => !x.gone); save(); }
    return sent;
  }

  // Every minute: the reminders that went off since the last look, to each person's browsers that asked for them.
  let busy = false;
  async function tick(now = Date.now()) {
    if (busy) return;
    busy = true;
    try {
      for (const [u, me] of Object.entries(state.users)) {
        if (!me.subs?.length) continue;
        const last = Math.max(me.last ?? now - look, now - LATE_MS);
        // each device's browser gets its own device's reminders
        const byDev = new Map();
        for (const sub of me.subs) byDev.set(sub.dev ?? "", [...(byDev.get(sub.dev ?? "") ?? []), sub]);
        let ok = true;
        for (const [dev, subs] of byDev) {
          let list;
          try { list = await due(u, last, now, dev || null); } catch { ok = false; continue; }
          for (const r of list) await pushTo(u, message(r, settingsOf(u, dev || null).tz, state.users[u]?.clock ?? ""), subs);
        }
        if (ok) me.last = now;
      }
      save();
    } finally { busy = false; }
  }
  const timer = look > 0 ? setInterval(() => tick().catch(() => {}), look) : null;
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
      // the time's form, for the whole account (every device, and what reminders say): "24", "12", or "" as the device has it
      if (b.clock !== undefined) { if (!["", "12", "24"].includes(b.clock)) return json(res, 400, { error: "bad-request" }); me.clock = b.clock; if (Object.keys(b).length === 1) { save(); return json(res, 200, { ...s, clock: me.clock }); } }
      if (dev) { const { timed, allDay, off, tz } = s; (me.devs ??= {})[dev] = { timed, allDay, off, tz }; }
      else me.settings = s;
      save();
      json(res, 200, s);
    },
    // ?from&to (ms; at most 3 days): the reminders going off then.
    "GET /api/reminders": async (req, res, url, json) => {
      const now = Date.now(), from = Number(url.searchParams.get("from") ?? now), to = Number(url.searchParams.get("to") ?? now + DAY);
      if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 3 * DAY) return json(res, 400, { error: "bad-request" });
      const dev = devOf(req), tz = settingsOf(req.user.id, dev).tz;
      json(res, 200, { reminders: (await due(req.user.id, from, to, dev)).map((r) => ({ ...r, ...message(r, tz, state.users[req.user.id]?.clock ?? "") })) });
    },
    // This browser's push subscription: { endpoint, keys: { p256dh, auth } }, as the browser gives it.
    "POST /api/reminders/push": async (req, res, url, json) => {
      const b = await bodyJson(req, 10_000), sub = b?.subscription;
      if (!endpointOk(sub?.endpoint) || typeof sub?.keys?.p256dh !== "string" || typeof sub?.keys?.auth !== "string" || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100)
        return json(res, 400, { error: "bad-request" });
      const me = userOf(req.user.id);
      const dev = devOf(req);
      me.subs = [...me.subs.filter((x) => x.endpoint !== sub.endpoint), { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, added: Date.now(), ...(dev ? { dev } : {}) }].slice(-20);
      me.last ??= Date.now();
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
    return { push: !!state.users[u]?.subs?.some((x) => x.dev === dev), calendarsOff: s.off.length, timed: s.timed, allDay: s.allDay };
  } });
  Object.defineProperty(routes, "forgetDevice", { value: (u, dev) => {
    const me = state.users[u];
    if (!me) return;
    if (me.devs) delete me.devs[dev];
    me.subs = (me.subs ?? []).filter((x) => x.dev !== dev);
    save();
  } });
  Object.defineProperty(routes, "due", { value: due });
  Object.defineProperty(routes, "stop", { value: () => clearInterval(timer) });
  return routes;
}
