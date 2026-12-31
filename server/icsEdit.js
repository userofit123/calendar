// Changing a calendar's events in their own iCalendar text, so what Calendar doesn't show (reminders, attendees,
// categories...) is kept. A repeating event can be changed or deleted for one time, that time and the ones after, or all.
//   one        the time gets its own copy (RECURRENCE-ID), or its own copy is changed; deleting it adds an EXDATE
//   following  the series ends before that time (UNTIL) and a new series starts there (in its own file)
//   all        the series itself; the change is applied from the time it was made on (moved a day on: every time moves)
// Only what a change really changes is written again; every other line stays as it was, also one Calendar can't show whole.
// When a series moves, its deleted days, its extra dates and the times changed on their own move along with it.
// Times keep the zone they were written in (TZID), so a weekly 09:00 stays at 09:00 after a clock change.
import crypto from "node:crypto";
import { lines as unfold, prop, parseIcs, parseDate, cutText, MAX_TEXT, upcoming, lengthOf, wallOf, toMoment, resolveZone } from "./ics.js";

const DAY = 86400_000;
// Text as a calendar file holds it. Every kind of line break becomes the written "\n", so text can never start a line
// (a property) of its own; other control characters aren't allowed in a file, so they go.
export const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|[\n\v\f\r\x85\u2028\u2029]/g, "\\n").replace(/(?!\t)\p{Cc}/gu, "");
// Lines longer than 75 bytes are folded (a space at the start of the next line), without splitting a character.
export function fold(line) {
  if (Buffer.byteLength(line) <= 75) return line;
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
const bad = (what, say) => Object.assign(new Error(what), { status: 400, bad: true, say });
export const notFound = () => Object.assign(new Error("not-found"), { status: 404, notFound: true });

// ---- How a time is written ----
// form: { kind: "date" } | { kind: "utc" } | { kind: "tz", tzid, zone } | { kind: "float", zone }
function formOf(p, parsed) {
  if (!p || parsed?.allDay) return { kind: "date" };
  if (/Z$/i.test(p.value)) return { kind: "utc", zone: "UTC" };
  if (p.params.TZID) return { kind: "tz", tzid: p.params.TZID, zone: parsed?.tz ?? null };
  return { kind: "float", zone: parsed?.tz ?? null };
}
const quoteParam = (v) => { const s = v.replace(/"/g, "").replace(/[\p{Cc}\u2028\u2029]+/gu, " "); return /[:;,]/.test(s) ? `"${s}"` : s; };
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
// end: "COUNT=..." or "UNTIL=...", kept from the rule it replaces
const ruleLine = (kind, end) => `RRULE:${[`FREQ=${FREQ[kind]}`, ...(kind === "weekdays" ? [`BYDAY=${WEEKDAYS}`] : []), ...(end ? [end] : [])].join(";")}`;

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
const SERIES = new Set(["RRULE", "RDATE", "EXDATE", "EXRULE"]);
const STAMPS = new Set(["DTSTAMP", "LAST-MODIFIED", "SEQUENCE"]);
const WHEN = new Set(["DTSTART", "DTEND", "DURATION"]);
const TEXTS = { title: "SUMMARY", where: "LOCATION", notes: "DESCRIPTION" };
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
// An event's lines put together again: its own properties, then the blocks inside it (its reminders).
function vevent(rest, props, inner = []) {
  const i = rest.findIndex((l) => /^BEGIN:/i.test(l)), at = i < 0 ? rest.length : i;
  return ["BEGIN:VEVENT", ...rest.slice(0, at), ...props, ...rest.slice(at), ...inner, "END:VEVENT"];
}
// What a change says of an event besides its times: only that is written again (left out, a line stays as it is).
const says = (e) => {
  const names = new Set(Object.keys(TEXTS).filter((k) => e[k] !== undefined).map((k) => TEXTS[k]));
  if (e.url !== undefined) names.add("URL");
  if (e.color !== undefined) names.add("COLOR");
  if (e.guests !== undefined) names.add("ATTENDEE");
  return (n) => names.has(n);
};
const noAlarms = (e) => e.alarms !== undefined;
const timeLines = (e, form) => (form.kind === "date" ? [timeProp("DTSTART", form, e.day), timeProp("DTEND", form, e.endDay)] : [timeProp("DTSTART", form, e.at), timeProp("DTEND", form, e.end)]);
const textLines = (e) => Object.entries(TEXTS).filter(([k]) => e[k] || (k === "title" && e.title !== undefined)).map(([k, n]) => `${n}:${esc(e[k])}`);
// The name, place, notes, link, colour and guests a change says. was: the event's guests as they are written, so one
// who is still asked, with the same answer, keeps their own line (and so do those past the 100 Calendar reads).
const MAX_GUESTS = 100;
const guestKey = (email, status) => `${email.toLowerCase()} ${status.toUpperCase()}`;
function wordLines(e, was = []) {
  const out = textLines(e);
  if (e.url) out.push(`URL:${e.url}`);
  if (e.color) out.push(`COLOR:${e.color}`);
  if (e.guests) {
    const have = new Map(was.map((l) => { const p = prop(l); return [guestKey(p.value.replace(/^mailto:/i, ""), p.params.PARTSTAT ?? "NEEDS-ACTION"), l]; }));
    for (const g of e.guests) out.push(have.get(guestKey(g.email, g.status ?? "needs-action"))
      ?? `ATTENDEE;${g.name ? `CN=${quoteParam(g.name)};` : ""}ROLE=REQ-PARTICIPANT;PARTSTAT=${(g.status ?? "needs-action").toUpperCase()}:mailto:${g.email}`);
    out.push(...was.slice(MAX_GUESTS));
  }
  return out;
}
const guestLines = (ls, b) => body(ls, b, (n) => n !== "ATTENDEE", true).lines.filter((l) => prop(l)?.name === "ATTENDEE");
// The reminders, when the change says them. No reminders at all is written as one that does nothing (ACTION:NONE,
// RFC 9074), so the calendar's usual ones don't apply to it either.
const NO_ALARM = ["BEGIN:VALARM", "ACTION:NONE", "TRIGGER;VALUE=DATE-TIME:19760401T005545Z", "END:VALARM"];
const triggerOf = (min) => { const m = Math.abs(min), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  return `${min > 0 ? "-" : ""}P${d ? d + "D" : ""}${h || mi || !d ? "T" : ""}${h ? h + "H" : ""}${mi || (!d && !h) ? mi + "M" : ""}`; };
const alarmLines = (e, title = e.title) => (!e.alarms ? [] : !e.alarms.length ? NO_ALARM
  : e.alarms.flatMap((m) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title || "Reminder")}`, `TRIGGER:${triggerOf(m)}`, "END:VALARM"]));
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
// what a new file made of some of this one's events needs from it: the clocks they are written on
const clocksOf = (ls) => [...ls.filter((l) => /^X-WR-TIMEZONE[:;]/i.test(l)), ...vtimezones(ls)];
const calendar = (events, zones = []) => wrapLines(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", ...zones, ...events.flat(), "END:VCALENDAR"]);

// A new event. repeat: one of REPEATS; tz: the person's zone, for a timed one.
export function newEvent(uid, e, { repeat = "none", tz = null, now = Date.now() } = {}) {
  const form = e.allDay ? { kind: "date" } : e.zone ? ownForm(e.zone) : repeat !== "none" ? ownForm(tz) : { kind: "utc", zone: "UTC" };
  const rule = FREQ[repeat] ? [ruleLine(repeat)] : [];
  return calendar([vevent([`UID:${esc(uid)}`, `DTSTAMP:${stamp(now)}`], [...timeLines(e, form), ...wordLines({ ...e, title: e.title ?? "" }), ...rule], alarmLines(e))]);
}

function load(text, uid) {
  const ls = unfold(text), all = blocks(ls, parseIcs(text, Infinity).events); // (its texts whole, however long)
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
// Whether a file holds what was written to it. A server may write it down in its own way (order, folding, stamps, its
// own lines added, a length for an end), so what is read from it is compared: each event, its times, rules and texts. Of
// all the rest, every line that was sent has to be there, with the same value.
const READ = new Set(["DTSTART", "DTEND", "DURATION", "RRULE", "EXDATE", "RDATE", "RECURRENCE-ID", "SUMMARY", "LOCATION", "DESCRIPTION", "UID", "CREATED", ...STAMPS]);
function saidIn(text) {
  const ls = unfold(text), when = (d) => (d ? d.day ?? d.at : null), list = (l) => [...new Set((l ?? []).map(when))].sort().join(), word = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const rule = (r) => (r ? Object.entries(r).filter(([k, v]) => !(k === "INTERVAL" && +v === 1) && !(k === "WKST" && /^MO$/i.test(v))).map(([k, v]) => `${k}=${v.toUpperCase().split(",").sort()}`).sort().join(";") : null);
  return blocks(ls, parseIcs(text, Infinity).events).map((b) => {
    const e = b.ev, rest = new Set(), moments = []; // (moments: when it was last changed, as it says)
    let depth = 0;
    for (const l of ls.slice(b.from + 1, b.to)) {
      const p = prop(l);
      if (!p) continue;
      if (p.name === "BEGIN") depth++;
      if (!depth && /^(DTSTAMP|LAST-MODIFIED)$/.test(p.name)) moments.push(`${p.name}:${p.value.trim()}`);
      if (depth || !READ.has(p.name) || (p.name === "RDATE" && p.params.VALUE === "PERIOD")) rest.add(`${p.name}:${p.value.trim().toLowerCase()}`);
      if (p.name === "END") depth--;
    }
    const times = [e.uid, when(e.recurrenceId), when(e.start), e.start ? lengthOf(e) : null, e.rrule || e.rdates.length ? e.start?.tz : null, rule(e.rrule), list(e.exdates), list(e.rdates)], words = [word(e.title), word(e.where), word(e.notes)];
    return { rest, moments, words, times: JSON.stringify(times), key: JSON.stringify([...times, ...words]) };
  }).sort((a, b) => (a.key < b.key ? -1 : 1));
}
export function sameText(there, sent) {
  if (there === sent) return true;
  const a = saidIn(there), b = saidIn(sent);
  return a.length === b.length && b.every((x, i) => a[i].key === x.key && [...x.rest].every((l) => a[i].rest.has(l)));
}
// The same, and nobody has saved it since: an app that changes an event puts a new moment in it.
export function sameWriting(there, sent) {
  const moments = (t) => saidIn(t).map((x) => x.moments.sort().join()).join("|");
  return sameText(there, sent) && moments(there) === moments(sent);
}
// Whether a file has all that a change (was → sent) changed. Lines the change left alone may be missing.
export function showsChange(there, sent, was) {
  const a = saidIn(there), b = saidIn(sent), lines = (t) => new Set(saidIn(t).flatMap((x) => [...x.rest])), now = lines(there), said = lines(sent), old = lines(was);
  return a.length === b.length && b.every((x, i) => a[i].key === x.key) && [...said].every((l) => old.has(l) || now.has(l)) && [...old].every((l) => said.has(l) || !now.has(l));
}
// Whether a file that says something else than what was sent is still that change, written down in other words: the same
// events at the same times with the same rules, and the moment of this change stands in the event it changed. (base: the
// text the change was made from; a moment that was in it already isn't this change's.) Another app can have saved in the
// same second, so each text must also still be the one sent, at most with something added or cut off. Anything less
// proves nothing.
export function savedAs(there, sent, base) {
  const now = saidIn(there), said = saidIn(sent), times = (l) => l.map((x) => x.times).sort().join();
  if (times(now) !== times(said)) return false;
  const like = (a, b) => a === b || (!!a && !!b && (a.includes(b) || b.includes(a)));
  if (!said.every((x) => now.some((y) => y.times === x.times && x.words.every((t, i) => like(y.words[i], t))))) return false;
  const was = new Set(saidIn(base).flatMap((x) => x.moments));
  return said.some((x) => x.moments.some((m) => !was.has(m) && now.some((y) => y.times === x.times && y.moments.includes(m))));
}
const BUDGET = () => ({ left: 200_000, until: Date.now() + 1000 });
// How many times a series' rule came before a time (for a COUNT carried over to the series that goes on from there).
const before = (ev, at) => upcoming([{ ...ev, recurrenceId: null, exdates: [], rdates: [] }], ev.start.at - 1, at, BUDGET()).filter((o) => o.at < at).length;
// The times a series has between two moments, deleted ones too, as RECURRENCE-ID would name them.
const keysOf = (ev, from, to) => upcoming([{ ...ev, recurrenceId: null, exdates: [] }], from, to, BUDGET()).map((o) => o.rid);

// The dates on an EXDATE or RDATE line: each as written, and as read (a PERIOD by its start).
function datesOn(l, form) {
  const p = prop(l), zone = p.params.TZID && p.params.TZID !== form.tzid ? resolveZone(p.params.TZID) ?? form.zone : form.zone;
  const read = (v) => parseDate(v, { VALUE: p.params.VALUE }, zone ?? null);
  return { head: l.slice(0, l.length - p.value.length), read, list: p.value.split(",").map((v) => ({ v, d: read(v) })) };
}
// The line with only some of its dates (as it was when all stay), or none at all.
function keepDates(l, form, ok) {
  const { head, list } = datesOn(l, form), left = list.filter((x) => !x.d || ok(keyAt(x.d)));
  return left.length === list.length ? [l] : left.length ? [head + left.map((x) => x.v).join(",")] : [];
}
// The series stops just before rid: UNTIL the day before (dates) or the second before (times); COUNT gives way to it.
// The extra dates from then on go too.
function endBefore(ls, master, rid, form, now) {
  const { lines: rest, seq } = body(ls, master, (n) => n === "RRULE" || STAMPS.has(n));
  const r = master.ev.rrule ? Object.entries(master.ev.rrule).filter(([k]) => k !== "UNTIL" && k !== "COUNT").map(([k, v]) => `${k}=${v}`) : [];
  const until = form.kind === "date" ? `UNTIL=${ymd(isoDay(dayNum(rid) - 1))}` : `UNTIL=${stamp(Number(rid) - 1000)}`;
  // (a rule that had ended before then keeps its own end)
  const { UNTIL, COUNT } = master.ev.rrule ?? {}, own = UNTIL ? parseUntil(UNTIL, master.ev.start) : null;
  const end = COUNT && before(master.ev, ridAt(rid)) >= Number(COUNT) ? `COUNT=${COUNT}` : own && own.at + (own.allDay ? DAY - 1 : 0) < ridAt(rid) ? `UNTIL=${UNTIL}` : until;
  return vevent(rest.flatMap((l) => (prop(l)?.name === "RDATE" ? keepDates(l, form, (at) => at < ridAt(rid)) : [l])), [...stamps(now, seq), ...(r.length ? [`RRULE:${[...r, end].join(";")}`] : [])]);
}
const ridAt = (rid) => (typeof rid === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rid) ? dayNum(rid) * DAY : Number(rid));
const later = (b, rid) => b.ev?.recurrenceId && keyAt(b.ev.recurrenceId) >= ridAt(rid);
const keyAt = (d) => (d.allDay ? dayNum(d.day) * DAY : d.at);

// The copy of one time of a series, changed on its own (never the series itself, which some apps save as one: see load).
const changedTime = (mine, master, rid) => (rid == null ? null : mine.find((b) => b !== master && b.ev?.recurrenceId && sameKey(keyOf(b.ev.recurrenceId), rid)) ?? null);
// The texts a change says, without those that are as the event was shown. One that was shown only in part (`cut`, ics.js)
// can't be changed: the rest of it would be lost.
function onlyNew(e, ev) {
  const out = { ...e };
  for (const k of Object.keys(TEXTS)) {
    if (e[k] === undefined) continue;
    const all = ev[k] ?? "";
    if (String(e[k] ?? "").trim() === cutText(all, MAX_TEXT).trim()) delete out[k];
    else if (all.length > MAX_TEXT) throw bad("a text too long to change", "too-long");
  }
  return out;
}
const sameForm = (a, b) => a.kind === b.kind && a.tzid === b.tzid;
const lengthIn = (e) => (e.allDay ? dayNum(e.endDay) - dayNum(e.day) : e.end - e.at); // days, or ms
const spanFrom = (d, n) => (d.allDay ? { ...d, endDay: isoDay(dayNum(d.day) + n) } : { ...d, end: d.at + n });
// Whether a change leaves an event at its time (t: { allDay, day | at }, length n, written as form).
const sameTime = (t, n, form, e, nf) => sameForm(form, nf) && !!t.allDay === !!e.allDay && (e.allDay ? t.day === e.day : t.at === e.at) && lengthIn(e) === n;

// ---- Moving a series ----
// How far a change moves a series, on its own clock (so it stays at its hour when the clocks change).
//   base: the time of the series it goes on from (its first; the one "this and following" was made on)
//   seen: the time the change was made on, as it was shown ({ allDay, day | at }, n: its length)
// Gives { still (nothing moves), nf, start, days (whole days moved), key(date) → that date moved along }.
function moveOf(master, form, base, seen, e, nf) {
  const len = lengthOf(master.ev), wall = (d) => (d.allDay ? dayNum(d.day) * DAY : wallMs(wallOf(d.at, form.zone)));
  if (sameTime(seen, seen.n, seen.form, e, seen.allDay ? { kind: "date" } : e.zone ? nf : seen.form)) return { still: true, nf: form, start: spanFrom(base, len), days: 0, key: (d) => d };
  const from = wall(base), was = wall(seen), now = e.allDay ? dayNum(e.day) * DAY : wallMs(wallOf(e.at, nf.zone));
  const dayOf = (w) => Math.floor(w / DAY), clock = (w) => w - dayOf(w) * DAY, byDays = dayOf(now) - dayOf(was);
  const to = nf.kind === "date" ? (dayOf(from) + byDays) * DAY : form.kind === "date" || seen.allDay ? (dayOf(from) + byDays) * DAY + clock(now) : from + now - was;
  const days = dayOf(to) - dayOf(from);
  const dated = (w) => (nf.kind === "date" ? { allDay: true, day: isoDay(dayOf(w)) } : { allDay: false, at: toMoment(...fromWallMs(w), nf.zone) });
  const key = (d) => {
    const w = d.allDay && form.kind !== "date" ? wall(d) + clock(from) : wall(d);
    return dated(nf.kind === "date" ? w + days * DAY : w + to - from);
  };
  // (its length stays its own when only the time was changed)
  const n = lengthIn(e) === seen.n && !!e.allDay === !!seen.allDay && !!e.allDay === (form.kind === "date") ? len : lengthIn(e);
  // the last day or moment of a rule, moved along
  const until = (u) => {
    if (u.allDay || form.kind === "date") {
      const day = (u.allDay ? dayNum(u.day) : Math.floor(u.at / DAY)) + days;
      return nf.kind === "date" ? ymd(isoDay(day)) : stamp(toMoment(...fromWallMs((day + 1) * DAY), nf.zone) - 1000);
    }
    const w = wallMs(wallOf(u.at, form.zone));
    return nf.kind === "date" ? ymd(isoDay(dayOf(w) - (clock(w) < clock(from) ? 1 : 0) + days)) : stamp(toMoment(...fromWallMs(w + to - from), nf.zone));
  };
  return { still: false, nf, start: spanFrom(dated(to), n), days, key, until, otherClock: clock(from) !== clock(to) || !sameForm(form, nf) };
}
// A rule's end, as the series goes on: "COUNT=..." (left: how many times are left), "UNTIL=...", or null.
const endOf = (r, ev, m, left) => (r.COUNT ? `COUNT=${left ?? r.COUNT}` : !r.UNTIL ? null : `UNTIL=${m.still ? r.UNTIL : m.until(parseUntil(r.UNTIL, ev.start) ?? { allDay: false, at: NaN })}`);
// A rule (RRULE, EXRULE) moved along: its end, and its weekdays or days of the month. A rule whose days can't be moved
// (the second Tuesday, the last day...) is refused rather than left on the old days. follows: its days are the start's.
function movedRule(l, ev, m, left, follows) {
  const p = prop(l), r = Object.fromEntries(p.value.split(";").map((x) => x.split("=")).map(([k, v]) => [k.toUpperCase(), v ?? ""]));
  if (m.still && left == null) return l;
  const end = endOf(r, ev, m, left);
  if (m.days) {
    const by = Object.keys(r).filter((k) => k.startsWith("BY") && !["BYHOUR", "BYMINUTE", "BYSECOND"].includes(k)), only = (k) => by.length === 1 && by[0] === k;
    const on = (wd) => WD[(((WD.indexOf(wd) + m.days) % 7) + 7) % 7];
    if (only("BYDAY") && /^(DAILY|WEEKLY)$/.test(r.FREQ) && r.BYDAY.toUpperCase().split(",").every((d) => WD.includes(d))) {
      const wds = r.BYDAY.toUpperCase().split(",");
      r.BYDAY = wds.map(on).join(",");
      if (wds.length > 1 && Number(r.INTERVAL) > 1) r.WKST = on((r.WKST || "MO").toUpperCase()); // (every 2 weeks: the same days stay in one week)
    } else if (follows) for (const k of by) delete r[k];
    else if (only("BYMONTHDAY") && r.FREQ === "MONTHLY" && r.BYMONTHDAY.split(",").every((d) => +d >= 1 && +d <= 28 && +d + m.days >= 1 && +d + m.days <= 28))
      r.BYMONTHDAY = r.BYMONTHDAY.split(",").map((d) => +d + m.days).join(",");
    else if (by.length) throw bad("a rule whose days can't be moved", "repeats");
  }
  // (one hour named by the rule is the start's own)
  if (m.otherClock) for (const k of ["BYHOUR", "BYMINUTE", "BYSECOND"]) if (r[k] && !r[k].includes(",")) delete r[k];
  return `${p.name}:${[...Object.entries(r).filter(([k]) => k !== "COUNT" && k !== "UNTIL").map(([k, v]) => `${k}=${v}`), ...(end ? [end] : [])].join(";")}`;
}
const keyProp = (name, form, d) => timeProp(name, form, form.kind === "date" ? d.day : d.at);

// A series with a change applied, from `base` on: { series: its lines, others: Map(changed time → its lines) }.
// o: { ls, master, others (its times changed on their own that go with it), form, m (moveOf), e, opened, kind, was, now, tail }
//   tail: set for a new series that goes on from base: { uid, left (times left of a COUNT), ended (its rule was over by then) }
function remake({ ls, master, others, form, m, e, opened, kind, was, now, tail }) {
  const ev = master.ev, { nf } = m, from = tail ? keyAt(tail.base) : -Infinity;
  const { lines: all, seq } = body(ls, master, (n) => says(e)(n) || STAMPS.has(n) || n === "RECURRENCE-ID" || (tail && n === "UID") || (WHEN.has(n) && (tail || !m.still)), noAlarms(e));
  const is = (l, ...ns) => ns.includes(prop(l)?.name), rest = [], rules = [], dates = [], ex = [];
  let depth = 0;
  for (const l of all) {
    if (is(l, "BEGIN")) depth++;
    if (depth || !SERIES.has(prop(l)?.name)) rest.push(l);
    else (is(l, "RRULE", "EXRULE") ? rules : is(l, "RDATE") ? dates : ex).push(l);
    if (is(l, "END")) depth--;
  }
  const same = kind === was.kind, props = [];
  if (kind !== "none") {
    if (!tail?.ended) for (const l of rules) {
      const own = is(l, "RRULE");
      if (same || !own) props.push(movedRule(l, ev, m, own ? tail?.left ?? null : null, own && was.kind !== "custom"));
    }
    if (!same) props.push(ruleLine(kind, ev.rrule && !tail?.ended ? endOf(ev.rrule, ev, m, tail?.left) : null));
    for (const l of dates) props.push(...keepDates(l, form, (at) => at > from).flatMap((x) => movedDates(x, form, m)));
  }
  const times = tail || !m.still ? timeLines(m.start, nf) : [];
  // Where each time is now. A monthly or yearly time can land a day beside where the days say (30 April moved 2 days
  // on is 2 May, the series' own is 1 May): then it is the series' time next to it.
  const shifted = !m.still || !same, moved = (d) => (shifted ? near(m.key(d)) : d);
  const keyed = others.filter((b) => b.ev.recurrenceId).map((b) => b.ev.recurrenceId);
  const deleted = ex.flatMap((l) => keepDates(l, form, (at) => at >= from));
  const exdates = deleted.flatMap((l) => datesOn(l, form).list.map((x) => x.d).filter(Boolean));
  let have = [];
  if (shifted && kind !== "none" && keyed.length + exdates.length) {
    const at = [...keyed, ...exdates].map((d) => keyAt(m.key(d)));
    const plain = parseIcs(calendar([vevent([], [...times.length ? times : body(ls, master, (n) => !WHEN.has(n), true).lines, ...props])], clocksOf(ls))).events[0];
    have = keysOf(plain, Math.min(...at) - 4 * DAY, Math.max(...at) + 4 * DAY);
  }
  function near(d) {
    const k = keyOf(d), at = keyAt(d);
    if (have.includes(k) || !same || !/^(MONTHLY|YEARLY)$/.test(ev.rrule?.FREQ)) return d;
    const best = have.map((x) => [Math.abs(ridAt(x) - at), x]).sort((a, b) => a[0] - b[0])[0];
    return best && best[0] <= 3 * DAY ? (d.allDay ? { allDay: true, day: best[1] } : { allDay: false, at: best[1] }) : d;
  }
  if (kind !== "none") for (const l of deleted) props.push(...(m.still ? [l] : datesOn(l, form).list.filter((x) => x.d).map((x) => keyProp("EXDATE", nf, moved(x.d)))));

  // The times changed on their own: gone when the series stops repeating; otherwise they move along, and take its new
  // name, place and notes where they still had the old ones.
  const put = new Map(), extra = [];
  for (const b of others) {
    if (kind === "none") { put.set(b, []); continue; }
    const mine = b === opened, set = {};
    for (const k of Object.keys(TEXTS)) if (e[k] !== undefined && (mine || (b.ev[k] ?? "") === (ev[k] ?? ""))) set[k] = e[k];
    const rid = b.ev.recurrenceId, key = moved(rid), again = shifted && kept(rid, key), t = !m.still && b.ev.start ? alongside(b, key) : null;
    // one that no longer falls on a day of the series gets that day added to it, so every app goes on showing it
    if (again) extra.push(keyProp("RDATE", nf, key));
    if (!tail && m.still && !Object.keys(set).length) continue; // (nothing of it changes)
    // (RANGE: a change another app made for that time and the ones after it)
    const range = b.rid.params.RANGE, name = range ? `RECURRENCE-ID;RANGE=${range}` : "RECURRENCE-ID";
    const drop = says(set), { lines: r, seq: n0 } = body(ls, b, (n) => drop(n) || STAMPS.has(n) || (tail && n === "UID") || (!m.still && n === "RECURRENCE-ID") || (t && WHEN.has(n)));
    put.set(b, vevent(r, [...(tail ? [`UID:${tail.uid}`] : []), ...(m.still ? [] : [keyProp(name, nf, key)]), ...stamps(now, n0), ...(t ?? []), ...textLines(set)]));
  }
  function kept(rid, key) {
    if (have.includes(keyOf(key))) return false;
    const at = keyAt(rid);
    return keysOf(ev, at - DAY, at + DAY).some((k) => sameKey(k, keyOf(rid)));
  }
  // a time changed on its own, moved as far as the series; it keeps its own length and the zone it is written in
  function alongside(b, key) {
    const st = b.ev.start, f = formOf(b.start, st), days = m.days + Math.round((keyAt(key) - keyAt(m.key(b.ev.recurrenceId))) / DAY), n = b === opened && lengthIn(e) !== lengthOf(b.ev) ? lengthIn(e) : lengthOf(b.ev);
    const day = dayNum(st.allDay ? st.day : isoDay(dayOfWall(wallOf(st.at, form.zone)))) + days, whole = (x) => ({ allDay: true, day: isoDay(day), endDay: isoDay(day + x) });
    const series = m.start.allDay ? lengthIn(m.start) : m.start.end - m.start.at;
    if (n === null) return timeLines(m.start, nf);
    if (nf.kind === "date") return timeLines(whole(st.allDay ? n : series), nf);
    if (st.allDay && form.kind !== "date") return timeLines(whole(n), f);
    if (st.allDay) { const w = wallOf(m.start.at, nf.zone), at = toMoment(...fromWallMs(day * DAY).slice(0, 3), ...w.slice(3), nf.zone); return timeLines({ at, end: at + series }, nf); }
    if (form.kind === "date") { const w = wallMs(wallOf(st.at, f.zone)) + days * DAY, at = toMoment(...fromWallMs(w), f.zone); return timeLines({ at, end: at + n }, f); }
    const at = sameForm(f, form) ? m.key(st).at + (days - m.days) * DAY : st.at + key.at - b.ev.recurrenceId.at;
    return timeLines({ at, end: at + n }, sameForm(f, form) ? nf : f);
  }
  const series = vevent(tail ? [`UID:${tail.uid}`, ...rest] : rest, [...stamps(now, tail ? -1 : seq), ...times, ...wordLines(e, guestLines(ls, master)), ...props, ...extra], alarmLines(e, e.title ?? ev.title));
  return { series, put };
}
// An RDATE line's dates moved along (a PERIOD's end too).
function movedDates(l, form, m) {
  if (m.still) return [l];
  const { list, read } = datesOn(l, form);
  return list.filter((x) => x.d).map(({ v, d }) => {
    const end = v.split("/")[1];
    if (!end || m.nf.kind === "date") return keyProp("RDATE", m.nf, m.key(d));
    return `RDATE;VALUE=PERIOD:${stamp(m.key(d).at)}/${/^[+-]?P/i.test(end) ? end : stamp(m.key(read(end)).at)}`;
  });
}

// Change an event. o: { uid?, rid?, scope: "one" | "following" | "all", e (eventInput), repeat? (REPEATS or "keep"), tz?, now? }.
// Returns { uid, text } and, for "following", next: { uid, text } (the new series, for a file of its own).
export function changeEvent(text, o) {
  const { ls, mine, master, repeats, uid } = load(text, o.uid);
  const now = o.now ?? Date.now(), opened = changedTime(mine, master, o.rid);
  if (!master && !opened) throw notFound();
  const shown = opened ?? master, e = onlyNew(o.e, shown.ev), drop = says(e);
  let scope = repeats ? o.scope : "one";
  if (repeats && o.rid == null) scope = "all";
  if (scope === "following" && sameKey(keyOf(master.ev.start), o.rid)) scope = "all";
  if (!["one", "following", "all"].includes(scope)) throw bad("scope");
  const was = master ? repeatOf(master.ev) : { kind: "none" };
  const kind = !o.repeat || o.repeat === "keep" ? was.kind : o.repeat;
  if (![...REPEATS, "custom"].includes(kind) || (kind === "custom" && was.kind !== "custom")) throw bad("repeat");

  if (scope === "one") {
    const target = opened ?? (repeats ? null : master);
    if (target) {
      const form = formOf(target.start, target.ev.start), starts = !repeats && target === master && kind !== "none";
      // a time made to repeat is written on the person's clock (Calendar writes a single time in UTC), so it follows clock changes
      const nf = starts && !e.zone && form.kind === "utc" && !e.allDay && o.tz ? ownForm(o.tz) : formFor(form, e, o.tz);
      const stays = target.ev.start && sameTime(target.ev.start, lengthOf(target.ev), form, e, nf);
      const { lines: rest, seq } = body(ls, target, (n) => drop(n) || STAMPS.has(n) || (!stays && WHEN.has(n)) || (target === master && n === "RECURRENCE-ID"), noAlarms(e));
      const lines = vevent(rest, [...stamps(now, seq), ...(stays ? [] : timeLines(e, nf)), ...wordLines(e, guestLines(ls, target)), ...(starts ? [ruleLine(kind)] : [])], alarmLines(e, e.title ?? target.ev.title));
      return { uid, text: wrapLines(rebuild(ls, new Map([[target, lines]]))) };
    }
    if (o.rid == null) throw notFound();
    // a copy of the series for this one time, named by the time it replaces (written as the series writes its start)
    const form = formOf(master.start, master.ev.start);
    const { lines: rest } = body(ls, master, (n) => drop(n) || STAMPS.has(n) || WHEN.has(n) || SERIES.has(n) || n === "RECURRENCE-ID", noAlarms(e));
    const rid = timeProp("RECURRENCE-ID", form, form.kind === "date" ? String(o.rid) : Number(o.rid));
    const copy = vevent(rest, [rid, ...stamps(now, 0), ...timeLines(e, formFor(form, e, o.tz)), ...wordLines(e, guestLines(ls, master))], alarmLines(e, e.title ?? master.ev.title));
    return { uid, text: wrapLines(rebuild(ls, new Map(), new Map([[master, copy]]))) };
  }

  const form = formOf(master.start, master.ev.start), first = master.ev.start;
  if (!first) throw notFound();
  const at = o.rid == null ? first : form.kind === "date" ? { allDay: true, day: String(o.rid) } : { allDay: false, at: Number(o.rid) };
  const seen = opened?.ev.start ? { ...opened.ev.start, n: lengthOf(opened.ev), form: formOf(opened.start, opened.ev.start) } : { ...at, n: lengthOf(master.ev), form };
  const base = scope === "all" ? first : at;
  const m = moveOf(master, form, base.allDay ? { allDay: true, day: base.day } : { allDay: false, at: base.at }, seen, e, formFor(form, e, o.tz));
  const all = { ls, master, form, m, e, opened, kind, was, now };

  if (scope === "following") {
    // The new series goes on with the rule from this time: a COUNT with the times that are left; a rule that was over
    // by then (only extra dates are left) not at all. A time that isn't the rule's own can't start it.
    const r = master.ev.rrule, count = r?.COUNT ? Number(r.COUNT) - before(master.ev, ridAt(o.rid)) : null;
    const until = r?.UNTIL ? parseUntil(r.UNTIL, first) : null;
    const ended = !r || (count !== null && count <= 0) || (until && until.at + (until.allDay ? DAY - 1 : 0) < ridAt(o.rid));
    if (!ended && !keysOf({ ...master.ev, rdates: [] }, ridAt(o.rid) - 1, ridAt(o.rid) + 1).some((k) => sameKey(k, o.rid))) throw bad("not one of the rule's times", "repeats");
    // (over by then, and not an extra date either: it was changed since it was shown, e.g. by a first try at this)
    if (ended && !opened && !master.ev.rdates.some((d) => sameKey(keyOf(d), o.rid))) throw Object.assign(new Error("that time isn't there any more"), { status: 412, changed: true });
    // (named after the file it comes from, so trying again after a failure doesn't make another one)
    const newUid = `${crypto.createHash("sha256").update(`${uid}\n${o.rid}\n${text}`).digest("hex").slice(0, 32)}@calendar-app`;
    const go = mine.filter((b) => b !== master && later(b, o.rid));
    const { series, put } = remake({ ...all, others: go, tail: { uid: newUid, base: at, left: count, ended } });
    const old = new Map([[master, endBefore(ls, master, o.rid, form, now)], ...go.map((b) => [b, []])]);
    return { uid, text: wrapLines(rebuild(ls, old)), next: { uid: newUid, text: calendar([series, ...put.values()].filter((x) => x.length), clocksOf(ls)) } };
  }
  const { series, put } = remake({ ...all, others: mine.filter((b) => b !== master && b.ev?.recurrenceId) });
  return { uid, text: wrapLines(rebuild(ls, new Map([[master, series], ...put]))) };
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
  const override = changedTime(mine, master, o.rid);
  let put;
  if (scope === "all" || !master) put = new Map((scope === "all" ? mine : [override].filter(Boolean)).map((b) => [b, []]));
  else if (scope === "one") {
    const form = formOf(master.start, master.ev.start);
    const { lines: rest, seq } = body(ls, master, (n) => STAMPS.has(n));
    const ex = timeProp("EXDATE", form, form.kind === "date" ? String(o.rid) : Number(o.rid));
    put = new Map([[master, vevent(rest, [ex, ...stamps(o.now ?? Date.now(), seq)])]]);
    if (override) put.set(override, []);
  } else {
    put = new Map([[master, endBefore(ls, master, o.rid, formOf(master.start, master.ev.start), o.now ?? Date.now())]]);
    for (const b of mine) if (b !== master && later(b, o.rid)) put.set(b, []);
  }
  if (!put.size) throw notFound();
  const left = all.filter((b) => !put.has(b) || put.get(b).length);
  if (!left.length) return { gone: true };
  return { text: wrapLines(rebuild(ls, put)) };
}
