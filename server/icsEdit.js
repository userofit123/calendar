// Changing a calendar's events in their own iCalendar text, so what Calendar doesn't show (reminders, attendees,
// categories...) is kept. A repeating event can be changed or deleted for one time, that time and the ones after, or all.
//   one        the time gets its own copy (RECURRENCE-ID), or its own copy is changed; deleting it adds an EXDATE
//   following  the series ends before that time (UNTIL) and a new series starts there (in its own file)
//   all        the series itself; the change is applied from the time it was made on (moved a day on: every time moves)
// Times keep the zone they were written in (TZID), so a weekly 09:00 stays at 09:00 after a clock change.
import crypto from "node:crypto";
import { lines as unfold, prop, parseIcs, upcoming, wallOf, toMoment, resolveZone } from "./ics.js";

const DAY = 86400_000;
// Text as a calendar file holds it. Every kind of line break becomes the written "\n", so text can never start a line
// (a property) of its own; other control characters aren't allowed in a file, so they go.
export const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|[\n\v\f\r\x85\u2028\u2029]/g, "\\n").replace(/(?!\t)\p{Cc}/gu, "");
// Lines longer than 75 bytes are folded (a space at the start of the next line), without splitting a character.
export function fold(line) {
  const out = [];
  let cur = "", len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const ymd = (s) => s.replace(/-/g, "");
const pad = (n, w = 2) => String(n).padStart(w, "0");
const wallText = (w) => `${pad(w[0], 4)}${pad(w[1] + 1)}${pad(w[2])}T${pad(w[3])}${pad(w[4])}${pad(w[5])}`;
const dayOfWall = (w) => Math.floor(Date.UTC(w[0], w[1], w[2]) / DAY);
const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const dayNum = (s) => Math.floor(Date.parse(s) / DAY);
const wallMs = (w) => Date.UTC(...w);
const fromWallMs = (ms) => { const d = new Date(ms); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]; };
const wrapLines = (ls) => ls.map(fold).join("\r\n") + "\r\n";
const bad = (what) => Object.assign(new Error(what), { status: 400, bad: true });
export const notFound = () => Object.assign(new Error("not-found"), { status: 404, notFound: true });

// ---- How a time is written ----
// form: { kind: "date" } | { kind: "utc" } | { kind: "tz", tzid, zone } | { kind: "float", zone }
function formOf(p, parsed) {
  if (!p || parsed?.allDay) return { kind: "date" };
  if (/Z$/i.test(p.value)) return { kind: "utc", zone: "UTC" };
  if (p.params.TZID) return { kind: "tz", tzid: p.params.TZID, zone: parsed?.tz ?? null };
  return { kind: "float", zone: parsed?.tz ?? null };
}
const quoteParam = (v) => { const s = v.replace(/[\p{Cc}\u2028\u2029"]+/gu, " "); return /[:;,]/.test(s) ? `"${s}"` : s; };
// x: a day ("YYYY-MM-DD") for a date form, a moment (ms) for the others
function timeProp(name, form, x) {
  if (form.kind === "date") return `${name};VALUE=DATE:${ymd(typeof x === "string" ? x : isoDay(Math.floor(x / DAY)))}`;
  if (form.kind === "utc") return `${name}:${stamp(x)}`;
  if (form.kind === "tz") return `${name};TZID=${quoteParam(form.tzid)}:${wallText(wallOf(x, form.zone))}`;
  return `${name}:${wallText(wallOf(x, form.zone))}`;
}
// A new timed event is written on the person's own clock (their device's zone), so its repeats follow clock changes.
const ownForm = (tz) => { const z = resolveZone(tz); return z && z !== "UTC" ? { kind: "tz", tzid: z, zone: z } : { kind: "utc", zone: "UTC" }; };
const sameKey = (a, b) => a != null && b != null && String(a) === String(b);
const keyOf = (d) => (d ? (d.allDay ? d.day : d.at) : null);

// ---- Repeats, the simple ones the form offers ----
const WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKDAYS = "MO,TU,WE,TH,FR";
export const REPEATS = ["none", "daily", "weekly", "weekdays", "monthly", "yearly"];
// What the form shows for a series: one of REPEATS (with how often: every 2 weeks...), or "custom" (kept as it is).
export function repeatOf(ev) {
  if (!ev?.rrule) return ev?.rdates?.length ? { kind: "custom" } : { kind: "none" };
  const r = ev.rrule, keys = Object.keys(r).filter((k) => !["FREQ", "INTERVAL", "UNTIL", "COUNT", "WKST"].includes(k));
  const w = ev.start?.wall ?? [];
  const wd = w.length ? WD[new Date(Date.UTC(w[0], w[1], w[2])).getUTCDay()] : null;
  const every = Math.max(1, Number(r.INTERVAL) || 1);
  const only = (...ks) => keys.every((k) => ks.includes(k));
  const custom = { kind: "custom" };
  if (ev.rdates?.length) return custom;
  switch (r.FREQ) {
    case "DAILY": return keys.length ? custom : { kind: "daily", every };
    case "WEEKLY":
      if (!keys.length || (only("BYDAY") && r.BYDAY.toUpperCase() === wd)) return { kind: "weekly", every };
      if (only("BYDAY") && every === 1 && r.BYDAY.toUpperCase().split(",").sort().join() === WEEKDAYS.split(",").sort().join()) return { kind: "weekdays", every };
      return custom;
    case "MONTHLY": return !keys.length || (only("BYMONTHDAY") && +r.BYMONTHDAY === w[2]) ? { kind: "monthly", every } : custom;
    case "YEARLY": return !keys.length || (only("BYMONTH", "BYMONTHDAY") && +r.BYMONTH === w[1] + 1 && (!r.BYMONTHDAY || +r.BYMONTHDAY === w[2])) ? { kind: "yearly", every } : custom;
    default: return custom;
  }
}
const FREQ = { daily: "DAILY", weekly: "WEEKLY", weekdays: "WEEKLY", monthly: "MONTHLY", yearly: "YEARLY" };
// end: { until?: parsed date, count? } kept from the rule it replaces; form: how the start is written (UNTIL must match it)
function ruleLine(kind, every, end, form) {
  const parts = [`FREQ=${FREQ[kind]}`];
  if (every > 1 && kind !== "weekdays") parts.push(`INTERVAL=${every}`);
  if (kind === "weekdays") parts.push(`BYDAY=${WEEKDAYS}`);
  if (end?.count) parts.push(`COUNT=${end.count}`);
  else if (end?.until) parts.push(`UNTIL=${form.kind === "date" ? ymd(end.until.day ?? isoDay(Math.floor(end.until.at / DAY))) : stamp(end.until.allDay ? end.until.at + DAY - 1000 : end.until.at)}`);
  return `RRULE:${parts.join(";")}`;
}

// ---- The file's events ----
// Each VEVENT: its first and last line, its UID, and what parseIcs read from it (in the same order).
function blocks(ls, parsed) {
  const out = [];
  let cur = null, depth = 0;
  ls.forEach((l, i) => {
    if (/^BEGIN:VEVENT$/i.test(l)) { cur = { from: i, uid: null, start: null, rid: null }; depth = 0; return; }
    if (!cur) return;
    const p = prop(l);
    if (!p) return;
    if (p.name === "BEGIN") { depth++; return; }
    if (p.name === "END" && depth) { depth--; return; }
    if (depth) return;
    if (p.name === "END") { cur.to = i; out.push(cur); cur = null; return; }
    if (p.name === "UID") cur.uid = p.value;
    else if (p.name === "DTSTART") cur.start = p;
    else if (p.name === "RECURRENCE-ID") cur.rid = p;
  });
  out.forEach((b, i) => { b.ev = parsed[i]; });
  return out;
}
const OWN = new Set(["DTSTART", "DTEND", "DURATION", "SUMMARY", "LOCATION", "DESCRIPTION", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE"]);
const SERIES = new Set(["RRULE", "RDATE", "EXDATE", "EXRULE"]);
// The lines of one event, without the properties named in drop (only its own ones: a reminder's are kept), and
// without its reminders (VALARM blocks) when noAlarms.
function body(ls, b, drop, noAlarms = false) {
  const out = [];
  let depth = 0, seq = 0, skip = false;
  for (let i = b.from + 1; i < b.to; i++) {
    const l = ls[i], p = prop(l), name = p?.name ?? "";
    if (name === "BEGIN") { depth++; if (depth === 1 && noAlarms && /^VALARM$/i.test(p.value)) skip = true; }
    if (!depth) {
      if (name === "SEQUENCE") seq = parseInt(p.value, 10) || 0;
      if (drop(name)) continue;
    }
    const was = skip;
    if (name === "END" && depth) { depth--; if (!depth) skip = false; }
    if (!was) out.push(l);
  }
  return { lines: out, seq };
}
// What a change writes again: the times, name, place and notes always; a link, colour, guests and reminders only when
// it says them (left out, they stay as they are, as written by another app).
const owned = (e) => (n) => OWN.has(n) || (e.url !== undefined && n === "URL") || (e.color !== undefined && n === "COLOR") || (e.guests !== undefined && n === "ATTENDEE");
const noAlarms = (e) => e.alarms !== undefined;
const own = (e, form, endForm = form) => [
  form.kind === "date" ? timeProp("DTSTART", form, e.day) : timeProp("DTSTART", form, e.at),
  endForm.kind === "date" ? timeProp("DTEND", endForm, e.endDay) : timeProp("DTEND", endForm, e.end),
  `SUMMARY:${esc(e.title)}`,
  ...(e.where ? [`LOCATION:${esc(e.where)}`] : []),
  ...(e.notes ? [`DESCRIPTION:${esc(e.notes)}`] : []),
  ...extras(e),
];
// A link, a colour, the guests (listed: nobody is emailed from here) and the reminders, when the change says them.
// No reminders at all is written as one that does nothing (ACTION:NONE, RFC 9074), so the calendar's usual ones
// don't apply to it either.
const NO_ALARM = ["BEGIN:VALARM", "ACTION:NONE", "TRIGGER;VALUE=DATE-TIME:19760401T005545Z", "END:VALARM"];
const triggerOf = (min) => { const m = Math.abs(min), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  return `${min > 0 ? "-" : ""}P${d ? d + "D" : ""}${h || mi || !d ? "T" : ""}${h ? h + "H" : ""}${mi || (!d && !h) ? mi + "M" : ""}`; };
function extras(e) {
  const out = [];
  if (e.url) out.push(`URL:${e.url}`);
  if (e.color) out.push(`COLOR:${e.color}`);
  for (const g of e.guests ?? []) out.push(`ATTENDEE;${g.name ? `CN=${quoteParam(g.name)};` : ""}ROLE=REQ-PARTICIPANT;PARTSTAT=${(g.status ?? "needs-action").toUpperCase()}:mailto:${g.email}`);
  if (e.alarms) {
    if (!e.alarms.length) out.push(...NO_ALARM);
    for (const m of e.alarms) out.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(e.title || "Reminder")}`, `TRIGGER:${triggerOf(m)}`, "END:VALARM");
  }
  return out;
}
const stamps = (now, seq) => [`DTSTAMP:${stamp(now)}`, `LAST-MODIFIED:${stamp(now)}`, `SEQUENCE:${seq + 1}`];
// The form a changed event is written in: whole days as dates; a time keeps the event's own zone, or takes the person's.
// An event given its own zone (e.zone) is written in that zone.
const formFor = (form, e, tz) => (e.allDay ? { kind: "date" } : e.zone ? ownForm(e.zone) : form.kind === "date" ? ownForm(tz) : form);
const vtimezones = (ls) => {
  const out = [];
  let on = false;
  for (const l of ls) {
    if (/^BEGIN:VTIMEZONE$/i.test(l)) on = true;
    if (on) out.push(l);
    if (/^END:VTIMEZONE$/i.test(l)) on = false;
  }
  return out;
};
const calendar = (events, zones = []) => wrapLines(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", ...zones, ...events.flat(), "END:VCALENDAR"]);

// A new event. repeat: one of REPEATS; tz: the person's zone, for a timed one.
export function newEvent(uid, e, { repeat = "none", tz = null, now = Date.now() } = {}) {
  const form = e.allDay ? { kind: "date" } : e.zone ? ownForm(e.zone) : repeat !== "none" ? ownForm(tz) : { kind: "utc", zone: "UTC" };
  const rule = FREQ[repeat] ? [ruleLine(repeat, 1, null, form)] : [];
  return calendar([["BEGIN:VEVENT", `UID:${esc(uid)}`, `DTSTAMP:${stamp(now)}`, ...own(e, form), ...rule, "END:VEVENT"]]);
}

function load(text, uid) {
  const ls = unfold(text), all = blocks(ls, parseIcs(text).events);
  const id = uid ?? all[0]?.uid;
  const mine = all.filter((b) => b.uid === id);
  if (!mine.length) throw notFound();
  // (a changed time with no series beside it is the series itself: see upcoming in ics.js)
  const master = mine.find((b) => !b.ev?.recurrenceId) ?? mine.find((b) => b.ev?.rrule || b.ev?.rdates?.length) ?? (mine.length === 1 ? mine[0] : null);
  const repeats = !!(master && (master.ev.rrule || master.ev.rdates?.length));
  return { ls, all, mine, master, repeats, uid: id };
}
// Lines with some events taken out and others put in place of them: put = Map(block → new lines), adds after a block.
function rebuild(ls, put, after = new Map()) {
  const out = [];
  const at = new Map([...put].map(([b, v]) => [b.from, { b, v }]));
  const add = new Map([...after].map(([b, v]) => [b.to, v]));
  for (let i = 0; i < ls.length; i++) {
    const x = at.get(i);
    if (x) { out.push(...x.v); i = x.b.to; }
    else out.push(ls[i]);
    if (add.has(i)) out.push(...add.get(i));
  }
  return out;
}
// How many times a series came before a time (for a COUNT carried over to the series that goes on from there).
const before = (ev, ridAt) => upcoming([{ ...ev, exdates: [] }], ev.start.at - 1, ridAt, { left: 200_000, until: Date.now() + 1000 }).filter((o) => o.at < ridAt).length;
// The series stops just before rid: UNTIL the day before (dates) or the second before (times); COUNT gives way to it.
function endBefore(ls, master, rid, form) {
  const { lines: rest } = body(ls, master, (n) => n === "RRULE");
  const r = master.ev.rrule ? Object.entries(master.ev.rrule).filter(([k]) => k !== "UNTIL" && k !== "COUNT").map(([k, v]) => `${k}=${v}`) : [];
  const until = form.kind === "date" ? `UNTIL=${ymd(isoDay(dayNum(rid) - 1))}` : `UNTIL=${stamp(Number(rid) - 1000)}`;
  return ["BEGIN:VEVENT", ...(r.length ? [`RRULE:${[...r, until].join(";")}`] : []), ...rest, "END:VEVENT"];
}
const ridAt = (rid) => (typeof rid === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rid) ? dayNum(rid) * DAY : Number(rid));
const later = (b, rid) => b.ev?.recurrenceId && keyAt(b.ev.recurrenceId) >= ridAt(rid);
const keyAt = (d) => (d.allDay ? dayNum(d.day) * DAY : d.at);

// Change an event. o: { uid?, rid?, scope: "one" | "following" | "all", e (eventInput), repeat? (REPEATS or "keep"), tz?, now? }.
// Returns { text } and, for "following", next: { uid, text } (the new series, for a file of its own).
export function changeEvent(text, o) {
  const { ls, mine, master, repeats, uid } = load(text, o.uid);
  const now = o.now ?? Date.now(), e = o.e, mineOwn = owned(e), na = noAlarms(e);
  const override = o.rid == null ? null : mine.find((b) => b.ev?.recurrenceId && sameKey(keyOf(b.ev.recurrenceId), o.rid)) ?? null;
  let scope = repeats ? o.scope : master ? "all" : "one";
  if (repeats && o.rid == null) scope = "all";
  if (scope === "following" && master && sameKey(keyOf(master.ev.start), o.rid)) scope = "all";
  if (!["one", "following", "all"].includes(scope)) throw bad("scope");

  if (scope === "one") {
    const target = override ?? (master && !repeats ? master : null);
    if (target) {
      const form = formOf(target.start, target.ev.start);
      const { lines: rest, seq } = body(ls, target, mineOwn, na);
      return { text: wrapLines(rebuild(ls, new Map([[target, ["BEGIN:VEVENT", ...rest, ...stamps(now, seq), ...own(e, formFor(form, e, o.tz)), "END:VEVENT"]]]))) };
    }
    if (!master || o.rid == null) throw notFound();
    // a copy of the series for this one time, named by the time it replaces (written as the series writes its start)
    const form = formOf(master.start, master.ev.start);
    const { lines: rest } = body(ls, master, (n) => mineOwn(n) || SERIES.has(n) || n === "RECURRENCE-ID", na);
    const rid = timeProp("RECURRENCE-ID", form, form.kind === "date" ? String(o.rid) : Number(o.rid));
    const copy = ["BEGIN:VEVENT", ...rest, rid, ...stamps(now, 0), ...own(e, formFor(form, e, o.tz)), "END:VEVENT"];
    return { text: wrapLines(rebuild(ls, new Map(), new Map([[master, copy]]))) };
  }

  const form = formOf(master.start, master.ev.start);
  const was = repeatOf(master.ev);
  const kind = !o.repeat || o.repeat === "keep" ? was.kind : o.repeat;
  if (![...REPEATS, "custom"].includes(kind) || (kind === "custom" && was.kind !== "custom")) throw bad("repeat");
  // a time made to repeat is written on the person's clock (Calendar writes a single time in UTC), so it follows clock changes
  const nf = !e.zone && kind !== "none" && form.kind === "utc" && !e.allDay && o.tz ? ownForm(o.tz) : formFor(form, e, o.tz);
  // The rule the series goes on with: a custom one as it was; a simple one written again (its "which day" follows the start).
  const rrule = (ev, end) => (kind === "none" ? [] : kind === "custom" ? body(ls, master, (n) => !SERIES.has(n)).lines
    : [ruleLine(kind, kind === was.kind ? was.every ?? 1 : 1, end, nf)]);
  const ends = (count) => ({ until: master.ev.rrule?.UNTIL ? parseUntil(master.ev.rrule.UNTIL, master.ev.start) : null, count });

  if (scope === "following") {
    const count = master.ev.rrule?.COUNT ? Math.max(1, Number(master.ev.rrule.COUNT) - before(master.ev, ridAt(o.rid))) : null;
    const newUid = `${crypto.randomUUID()}@calendar-app`;
    const { lines: rest } = body(ls, master, (n) => mineOwn(n) || SERIES.has(n) || n === "UID" || n === "RECURRENCE-ID", na);
    const next = ["BEGIN:VEVENT", `UID:${newUid}`, ...rest, ...stamps(now, -1), ...own(e, nf), ...rrule(master.ev, ends(count)), "END:VEVENT"];
    const put = new Map([[master, endBefore(ls, master, o.rid, form)]]);
    for (const b of mine) if (b !== master && later(b, o.rid)) put.set(b, []);
    return { text: wrapLines(rebuild(ls, put)), next: { uid: newUid, text: calendar([next], nf.kind === "tz" && form.kind === "tz" && nf.tzid === form.tzid ? vtimezones(ls) : []) } };
  }

  // All: the series' start moves as this time was moved (a day on, an hour earlier...), with this time's length.
  const ms = master.ev.start;
  let start;
  if (o.rid == null || master.ev.rrule == null && !master.ev.rdates?.length) start = e;
  else {
    const ridDay = form.kind === "date" ? dayNum(String(o.rid)) : dayOfWall(wallOf(Number(o.rid), form.zone));
    const shift = (e.allDay ? dayNum(e.day) : dayOfWall(wallOf(e.at, nf.zone))) - ridDay;
    const firstDay = dayOfWall(ms.wall) + shift;
    if (e.allDay) start = { ...e, day: isoDay(firstDay), endDay: isoDay(firstDay + dayNum(e.endDay) - dayNum(e.day)) };
    else {
      const w = wallOf(e.at, nf.zone), we = wallOf(e.end, nf.zone);
      const sWall = Date.UTC(...fromWallMs(firstDay * DAY).slice(0, 3), w[3], w[4], w[5]);
      const eWall = sWall + (wallMs(we) - wallMs(w));
      start = { ...e, at: toMoment(...fromWallMs(sWall), nf.zone), end: toMoment(...fromWallMs(eWall), nf.zone) };
    }
  }
  const moved = form.kind !== nf.kind || (form.kind === "date" ? ms.day !== start.day : ms.at !== start.at);
  const old = { title: master.ev.title ?? "", where: master.ev.where ?? "", notes: master.ev.notes ?? "" };
  const keepSeries = kind === "custom" ? (n) => n === "RRULE" || n === "EXRULE" : () => false;
  // (RECURRENCE-ID: only on a series saved as a changed time; changing the whole series puts it right)
  const { lines: rest, seq } = body(ls, master, (n) => mineOwn(n) || n === "RECURRENCE-ID" || (SERIES.has(n) && !keepSeries(n) && (n === "RRULE" || moved || kind === "none")), na);
  const count = master.ev.rrule?.COUNT ? Number(master.ev.rrule.COUNT) : null;
  const put = new Map([[master, ["BEGIN:VEVENT", ...rest, ...stamps(now, seq), ...own(start, nf), ...(kind === "custom" ? [] : rrule(master.ev, ends(count))), "END:VEVENT"]]]);
  // The times changed on their own: gone when the series moved or stopped repeating; otherwise they take its new name,
  // place and notes where they still had the old ones.
  for (const b of mine) {
    if (b === master) continue;
    if (moved || kind === "none") { put.set(b, []); continue; }
    const swap = { SUMMARY: [old.title, e.title], LOCATION: [old.where, e.where], DESCRIPTION: [old.notes, e.notes] };
    const { lines: r2 } = body(ls, b, () => false);
    const ev = b.ev, now2 = { SUMMARY: ev.title ?? "", LOCATION: ev.where ?? "", DESCRIPTION: ev.notes ?? "" };
    const out = r2.filter((l) => { const n = prop(l)?.name; return !(n in swap && now2[n] === swap[n][0]); });
    for (const [n, [a, z]] of Object.entries(swap)) if (now2[n] === a && z) out.push(`${n}:${esc(z)}`);
    put.set(b, ["BEGIN:VEVENT", ...out, "END:VEVENT"]);
  }
  return { text: wrapLines(rebuild(ls, put)) };
}
function parseUntil(v, start) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v ?? "");
  if (!m) return null;
  if (!m[4]) return { allDay: true, day: `${m[1]}-${m[2]}-${m[3]}`, at: Date.UTC(+m[1], m[2] - 1, +m[3]) };
  const w = [+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]];
  return { allDay: false, at: m[7] ? Date.UTC(...w) : toMoment(...w, start?.tz ?? null) };
}

// Delete an event: { uid?, rid?, scope }. Returns { text } or { gone: true } (nothing left in the file: delete it).
export function removeEvent(text, o) {
  const { ls, all, mine, master, repeats } = load(text, o.uid);
  let scope = repeats && o.rid != null ? o.scope : "all";
  if (scope === "following" && master && sameKey(keyOf(master.ev.start), o.rid)) scope = "all";
  if (!["one", "following", "all"].includes(scope)) throw bad("scope");
  const override = o.rid == null ? null : mine.find((b) => b.ev?.recurrenceId && sameKey(keyOf(b.ev.recurrenceId), o.rid)) ?? null;
  let put;
  if (scope === "all" || !master) put = new Map((scope === "all" ? mine : [override].filter(Boolean)).map((b) => [b, []]));
  else if (scope === "one") {
    const form = formOf(master.start, master.ev.start);
    const { lines: rest, seq } = body(ls, master, (n) => n === "DTSTAMP" || n === "SEQUENCE" || n === "LAST-MODIFIED");
    const ex = timeProp("EXDATE", form, form.kind === "date" ? String(o.rid) : Number(o.rid));
    put = new Map([[master, ["BEGIN:VEVENT", ...rest, ex, ...stamps(o.now ?? Date.now(), seq), "END:VEVENT"]]]);
    if (override) put.set(override, []);
  } else {
    put = new Map([[master, endBefore(ls, master, o.rid, formOf(master.start, master.ev.start))]]);
    for (const b of mine) if (b !== master && later(b, o.rid)) put.set(b, []);
  }
  if (!put.size) throw notFound();
  const left = all.filter((b) => !put.has(b) || put.get(b).length);
  if (!left.length) return { gone: true };
  return { text: wrapLines(rebuild(ls, put)) };
}
