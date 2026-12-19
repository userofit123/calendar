// The server, inside the page: the same calendar code the real server runs, with its files kept in this browser.
import fs from "./shims/fs.js";
import { createCalendar } from "../../server/calendar.js";
import { createReminders } from "../../server/reminders.js";
import { newEvent } from "../../server/icsEdit.js";
import { CALENDARS, seed } from "./shims/caldav.js";

const ME = { id: "me", name: "Demo", admin: true };
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const calendar = createCalendar("/data", { hostName: "", containers: async () => [], changed: (u, what) => listeners.forEach((f) => f(what)) });
// Reminders: the page shows them itself while it is open (no push in the demo).
const reminders = createReminders("/data", { calendar, look: 0 });
const routes = { ...calendar, ...reminders };

// The first visit: two calendars from the pretend server, with a few made-up events around today.
if (!fs.existsSync("/data/calendar.json")) {
  const [personal, work] = CALENDARS;
  const source = (id, cal, color) => ({ id, kind: "dav", name: cal.name, color, hidden: false, url: cal.url, dav: { server: "demo", user: null, pass: null } });
  fs.writeFileSync("/data/calendar.json", JSON.stringify({ sources: [source("personal", personal, 9), source("work", work, 14)], holidaysChosen: true }));
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const day = (n) => { const d = new Date(monday); d.setDate(monday.getDate() + n); return d; };
  const at = (n, h, m = 0) => { const d = day(n); d.setHours(h, m); return d.getTime(); };
  const ymd = (n) => { const d = day(n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const add = (cal, e, repeat = "none", own = null) => {
    const uid = own ?? `${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)}@calendar-app`;
    seed(`${cal.url}${uid.replace(/@/, "-")}.ics`, newEvent(uid, { where: "", notes: "", ...e }, { repeat, tz }));
  };
  add(work, { title: "Team meeting", at: at(0, 10), end: at(0, 10, 45) }, "weekly");
  add(work, { title: "Project review", where: "Room 2", at: at(2, 14), end: at(2, 15) });
  add(work, { title: "Report due", allDay: true, day: ymd(4), endDay: ymd(5) });
  add(work, { title: "Planning", at: at(8, 11), end: at(8, 12) });
  add(personal, { title: "Gym", at: at(1, 18, 30), end: at(1, 19, 30) }, "weekly");
  add(personal, { title: "Gym", at: at(3, 18, 30), end: at(3, 19, 30) }, "weekly");
  add(personal, { title: "Lunch with a friend", at: at(4, 12, 30), end: at(4, 13, 30) });
  add(personal, { title: "Weekend trip", notes: "Pack the night before.", allDay: true, day: ymd(12), endDay: ymd(14) });
  add(personal, { title: "Dentist", at: at(10, 9), end: at(10, 9, 30) });
  // as a Motus calendar link sends them (EventPanel.vue shows them as tiles)
  add(personal, { title: "Morning walk", notes: "42 min · 5210 steps", at: at(5, 8), end: at(5, 8, 42) }, "none", "activity-demo1@motus");
  add(personal, { title: "Upper body", notes: "50 min · 14 sets", at: at(6, 17), end: at(6, 17, 50) }, "none", "workout-demo1@motus");
}

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

// One request the app made to /api/...: answered as the server would.
export async function answer(path, search, init = {}) {
  const method = String(init.method ?? "GET").toUpperCase();
  const key = `${method} ${path}`;
  if (key === "GET /api/auth/status") return json(200, { mode: "off", setup: false, user: ME, via: "off" });
  if (path.startsWith("/api/auth/")) return json(200, { ok: true });
  // places in the demo: one pretend point (the real server asks OpenStreetMap, server/geo.js)
  if (key === "GET /api/geo") return json(200, { found: { lat: 51.5074, lon: -0.1278, label: "Demo place" } });
  const route = routes[key];
  if (!route) return json(404, { error: "not-found" });
  const req = { method, headers: {}, user: ME, bodyText: typeof init.body === "string" ? init.body : "", on() {} };
  const res = { headersSent: false };
  let out = null;
  const send = (r, status, data) => { if (!out) { out = { status, data }; r.headersSent = true; } };
  try { await route(req, res, new URL(path + search, "http://x"), send); }
  catch (e) { out ??= { status: 503, data: { error: "failed", detail: e.message } }; }
  return json(out?.status ?? 500, out?.data ?? {});
}
