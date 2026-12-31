// What a request says about an event, checked before anything is written: its texts, times, reminders and guests, how it
// repeats, and which times of a series a change is for. For the event form (calendarWrite.js) and for events another app
// sends (calendarFeed.js).
import { cutText, MAX_TEXT, zoneOk } from "./ics.js";
import { REPEATS } from "./icsEdit.js";

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// a day there is (30 February has the right shape, and would quietly become 2 March)
export const realDay = (d) => { const t = DAY_RE.test(d ?? "") ? Date.parse(d) : NaN; return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
export const str = (v, n) => cutText(String(v ?? ""), n);

// What an event says, checked: { title, where, notes, allDay, day, endDay } or { ..., at, end } (ms), and when given:
// url, color, guests, alarms (minutes before), zone. Left out, each stays as the event has it (the name, place and
// notes too). null if wrong.
const EMAIL = /^[^\s\p{Cc}@:;,<>"\\]{1,100}@[^\s\p{Cc}@:;,<>"\\]{1,150}$/u;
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
  if (b?.zone) { const z = str(b.zone, 64); if (!zoneOk(z)) return null; x.zone = z; }
  return x;
}

// what a calendar file can name: four-digit years
const FIRST = Date.parse("0000-01-01");
export const LAST = Date.parse("9999-12-31");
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
export const tooLong = (b) => [b?.title, b?.where, b?.notes].some((t) => String(t ?? "").length > MAX_TEXT);
// How a change applies to a repeating event, and which time it was made on (its day, or its moment).
export const scopeOf = (b) => (["one", "following", "all"].includes(b?.scope) ? b.scope : "all");
export const ridOf = (b) => (typeof b?.rid === "string" && DAY_RE.test(b.rid) ? b.rid : Number.isFinite(b?.rid) ? b.rid : null);
export const repeatIn = (b) => (b?.repeat == null ? "keep" : [...REPEATS, "keep"].includes(b.repeat) ? b.repeat : null);
