// Reads calendar files (.ics, as given by Nextcloud, Google "secret address", Outlook, Proton...): events and tasks.
// Repeating events (daily, weekly, monthly, yearly, with their "which days" rules) are spread out over the days asked for.
// Repeats are worked out on the event's own wall clock (its TZID), so a 09:00 meeting stays at 09:00 after a clock change.
import { stamp } from "./icsText.js";

// Long lines are folded: a line starting with a space continues the one before.
export function lines(text) {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter(Boolean);
}

export function prop(line) {
  // the value starts at the first ":" that isn't inside a quoted parameter (TZID="a:b" happens)
  let c = -1, q = false;
  for (let i = 0; i < line.length; i++) { if (line[i] === '"') q = !q; else if (line[i] === ":" && !q) { c = i; break; } }
  if (c < 0) return null;
  const [name, ...ps] = line.slice(0, c).split(";");
  const params = Object.fromEntries(ps.map((p) => { const e = p.indexOf("="); return e < 0 ? [p, ""] : [p.slice(0, e), p.slice(e + 1)]; })
    .map(([k, v]) => [k.toUpperCase(), v.replace(/"/g, "")]));
  return { name: name.toUpperCase(), params, value: line.slice(c + 1) };
}

// Someone on an event (ORGANIZER, ATTENDEE): their address and name.
const person = (p) => ({ email: p.value.replace(/^mailto:/i, "").slice(0, 200), name: (p.params.CN ?? "").slice(0, 200) || null });
const unescape = (s) => s.replace(/\\([\\;,n])/gi, (m, c) => (/n/i.test(c) ? "\n" : c)); // (in one go: "C:\\\\new" is a backslash and "new")

// ---- Time zones ----

// Outlook and Exchange name zones the Windows way. The common ones, to their IANA names (from CLDR windowsZones).
export const WINDOWS_ZONES = {
  "Dateline Standard Time": "Etc/GMT+12", "UTC-11": "Etc/GMT+11", "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage", "Pacific Standard Time": "America/Los_Angeles", "Pacific Standard Time (Mexico)": "America/Tijuana",
  "US Mountain Standard Time": "America/Phoenix", "Mountain Standard Time": "America/Denver", "Mountain Standard Time (Mexico)": "America/Mazatlan",
  "Central America Standard Time": "America/Guatemala", "Central Standard Time": "America/Chicago", "Central Standard Time (Mexico)": "America/Mexico_City",
  "Canada Central Standard Time": "America/Regina", "SA Pacific Standard Time": "America/Bogota", "Eastern Standard Time": "America/New_York",
  "Eastern Standard Time (Mexico)": "America/Cancun", "US Eastern Standard Time": "America/Indiana/Indianapolis", "Venezuela Standard Time": "America/Caracas",
  "Atlantic Standard Time": "America/Halifax", "SA Western Standard Time": "America/La_Paz", "Pacific SA Standard Time": "America/Santiago",
  "Paraguay Standard Time": "America/Asuncion", "Newfoundland Standard Time": "America/St_Johns", "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires", "SA Eastern Standard Time": "America/Cayenne", "Greenland Standard Time": "America/Godthab",
  "Montevideo Standard Time": "America/Montevideo", "Azores Standard Time": "Atlantic/Azores", "Cape Verde Standard Time": "Atlantic/Cape_Verde",
  "UTC": "Etc/UTC", "Coordinated Universal Time": "Etc/UTC", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
  "Morocco Standard Time": "Africa/Casablanca", "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris", "Central European Standard Time": "Europe/Warsaw", "W. Central Africa Standard Time": "Africa/Lagos",
  "GTB Standard Time": "Europe/Bucharest", "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev",
  "Egypt Standard Time": "Africa/Cairo", "South Africa Standard Time": "Africa/Johannesburg", "Israel Standard Time": "Asia/Jerusalem",
  "Jordan Standard Time": "Asia/Amman", "Middle East Standard Time": "Asia/Beirut", "Syria Standard Time": "Asia/Damascus",
  "Turkey Standard Time": "Europe/Istanbul", "Belarus Standard Time": "Europe/Minsk", "Arabic Standard Time": "Asia/Baghdad",
  "Arab Standard Time": "Asia/Riyadh", "Russian Standard Time": "Europe/Moscow", "E. Africa Standard Time": "Africa/Nairobi",
  "Iran Standard Time": "Asia/Tehran", "Arabian Standard Time": "Asia/Dubai", "Azerbaijan Standard Time": "Asia/Baku",
  "Georgian Standard Time": "Asia/Tbilisi", "Caucasus Standard Time": "Asia/Yerevan", "Mauritius Standard Time": "Indian/Mauritius",
  "Afghanistan Standard Time": "Asia/Kabul", "West Asia Standard Time": "Asia/Tashkent", "Ekaterinburg Standard Time": "Asia/Yekaterinburg",
  "Pakistan Standard Time": "Asia/Karachi", "India Standard Time": "Asia/Kolkata", "Sri Lanka Standard Time": "Asia/Colombo",
  "Nepal Standard Time": "Asia/Kathmandu", "Central Asia Standard Time": "Asia/Almaty", "Bangladesh Standard Time": "Asia/Dhaka",
  "Myanmar Standard Time": "Asia/Yangon", "SE Asia Standard Time": "Asia/Bangkok", "N. Central Asia Standard Time": "Asia/Novosibirsk",
  "North Asia Standard Time": "Asia/Krasnoyarsk", "China Standard Time": "Asia/Shanghai", "North Asia East Standard Time": "Asia/Irkutsk",
  "Singapore Standard Time": "Asia/Singapore", "W. Australia Standard Time": "Australia/Perth", "Taipei Standard Time": "Asia/Taipei",
  "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "Yakutsk Standard Time": "Asia/Yakutsk",
  "Cen. Australia Standard Time": "Australia/Adelaide", "AUS Central Standard Time": "Australia/Darwin", "E. Australia Standard Time": "Australia/Brisbane",
  "AUS Eastern Standard Time": "Australia/Sydney", "West Pacific Standard Time": "Pacific/Port_Moresby", "Tasmania Standard Time": "Australia/Hobart",
  "Vladivostok Standard Time": "Asia/Vladivostok", "Central Pacific Standard Time": "Pacific/Guadalcanal", "New Zealand Standard Time": "Pacific/Auckland",
  "Fiji Standard Time": "Pacific/Fiji", "Tonga Standard Time": "Pacific/Tongatapu", "Samoa Standard Time": "Pacific/Apia",
  "Aleutian Standard Time": "America/Adak", "Marquesas Standard Time": "Pacific/Marquesas", "UTC-09": "Etc/GMT+9", "UTC-08": "Etc/GMT+8",
  "Yukon Standard Time": "America/Whitehorse", "Easter Island Standard Time": "Pacific/Easter", "Cuba Standard Time": "America/Havana",
  "Haiti Standard Time": "America/Port-au-Prince", "Turks And Caicos Standard Time": "America/Grand_Turk", "Central Brazilian Standard Time": "America/Cuiaba",
  "Tocantins Standard Time": "America/Araguaina", "Saint Pierre Standard Time": "America/Miquelon", "Magallanes Standard Time": "America/Punta_Arenas",
  "Bahia Standard Time": "America/Bahia", "UTC-02": "Etc/GMT+2", "Mid-Atlantic Standard Time": "Etc/GMT+2", "Sao Tome Standard Time": "Africa/Sao_Tome",
  "Libya Standard Time": "Africa/Tripoli", "Namibia Standard Time": "Africa/Windhoek", "Sudan Standard Time": "Africa/Khartoum",
  "South Sudan Standard Time": "Africa/Juba", "West Bank Standard Time": "Asia/Hebron", "Kaliningrad Standard Time": "Europe/Kaliningrad",
  "Volgograd Standard Time": "Europe/Volgograd", "Astrakhan Standard Time": "Europe/Astrakhan", "Russia Time Zone 3": "Europe/Samara",
  "Saratov Standard Time": "Europe/Saratov", "Qyzylorda Standard Time": "Asia/Qyzylorda", "Omsk Standard Time": "Asia/Omsk",
  "Altai Standard Time": "Asia/Barnaul", "W. Mongolia Standard Time": "Asia/Hovd", "Tomsk Standard Time": "Asia/Tomsk",
  "Ulaanbaatar Standard Time": "Asia/Ulaanbaatar", "North Korea Standard Time": "Asia/Pyongyang", "Aus Central W. Standard Time": "Australia/Eucla",
  "Transbaikal Standard Time": "Asia/Chita", "Lord Howe Standard Time": "Australia/Lord_Howe", "Bougainville Standard Time": "Pacific/Bougainville",
  "Russia Time Zone 10": "Asia/Srednekolymsk", "Magadan Standard Time": "Asia/Magadan", "Norfolk Standard Time": "Pacific/Norfolk",
  "Sakhalin Standard Time": "Asia/Sakhalin", "Russia Time Zone 11": "Asia/Kamchatka", "Kamchatka Standard Time": "Asia/Kamchatka", "UTC+12": "Etc/GMT-12",
  "Chatham Islands Standard Time": "Pacific/Chatham", "UTC+13": "Etc/GMT-13", "Line Islands Standard Time": "Pacific/Kiritimati",
};

const MAX_ZONE = 255; // no zone has a longer name; one in a file can be of any length, and is asked for with every date
const fmts = new Map(); // by the name in small letters: Intl takes any case, and each one kept is big
function formatter(name) {
  if (!name || name.length > MAX_ZONE) return null;
  const tz = name.toLowerCase();
  if (!fmts.has(tz)) {
    if (fmts.size >= 5000) fmts.clear(); // (names no zone has are kept too: a file can hold any number of them)
    let f = null;
    try { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }); } catch {}
    fmts.set(tz, f);
  }
  return fmts.get(tz);
}
const validZone = (tz) => !!tz && !!formatter(tz);
// Whether a zone sent to the server (an event's, a device's) is one: stricter than a calendar file's, which can also hold an
// offset like "+05:00".
const ZONE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;
export const zoneOk = (z) => { if (!ZONE.test(String(z ?? ""))) return false; try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; } };

// A TZID as written in the file → a zone Intl knows, or null (then the calendar's own zone or the server's is used).
export function resolveZone(name, aliases = {}) {
  if (!name || name.length > MAX_ZONE) return null;
  name = name.trim();
  if (/^(Z|UTC|GMT|Etc\/UTC)$/i.test(name)) return "UTC";
  if (validZone(name)) return name;
  if (Object.hasOwn(WINDOWS_ZONES, name)) return WINDOWS_ZONES[name];
  const own = Object.hasOwn(aliases, name) ? aliases[name] : null;
  if (own && !isRules(own)) return own;
  // "/mozilla.org/20050126_1/Europe/Berlin", "/citadel.org/.../America/New_York": the IANA name is at the end
  const parts = name.split("/").filter(Boolean);
  for (let n = Math.min(3, parts.length); n >= 2; n--) { const tail = parts.slice(-n).join("/"); if (validZone(tail)) return tail; }
  if (own) return own; // a name nobody knows, but the file says what its hours are
  // "(UTC+01:00) Amsterdam, Berlin..." (an Outlook display name): a fixed offset is better than nothing
  const m = /^\(?(?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d{2}))?/i.exec(name);
  if (m && !+(m[3] ?? 0)) return +m[2] === 0 ? "UTC" : `Etc/GMT${m[1] === "+" ? "-" : "+"}${+m[2]}`;
  return null;
}

// A zone only its file describes (VTIMEZONE), written as a name of its own: "rules:" and its changes, each
// [the wall clock when it first happens (as if UTC, ms), offset before, offset after, its RRULE or null, its RDATEs].
const RULES = "rules:", MAX_CHANGES = 2000, MAX_RULES = 100; // (changes in a zone, zones like this in a file)
export const isRules = (tz) => !!tz && tz.startsWith(RULES);
const rulesZones = new Map(); // the name → { offset(ms) }
function rulesZone(tz) {
  let z = rulesZones.get(tz);
  if (z) return z;
  const changes = JSON.parse(tz.slice(RULES.length)).map(([at, before, after, rrule, rdates]) => {
    // (a rule's end is a moment, its times are the wall clock's)
    const end = rrule?.UNTIL?.endsWith("Z") ? parseDate(rrule.UNTIL, {}, "UTC") : null;
    if (end) rrule.UNTIL = stamp(end.at + before);
    return { at, before, after, rrule, rdates: rdates.map((x) => ({ at: x, wall: wallOf(x, "UTC") })) };
  });
  // (a file can say anything: working it out has a limit, past which the changes found so far count)
  const budget = { left: 300_000, until: Infinity };
  const times = (c, from, to) => {
    const at = { at: c.at, allDay: false, wall: wallOf(c.at, "UTC"), tz: "UTC" };
    return occurrences({ start: at, rrule: c.rrule, rdates: c.rdates }, from + c.before, to + c.before, budget).map((x) => [x.at - c.before, c.after]);
  };
  const latest = (list) => list.reduce((a, b) => (!a || b[0] >= a[0] ? b : a), null);
  const YEAR = 366 * DAY, years = new Map(); // a year → its first offset, and its changes in order
  const yearOf = (y) => {
    let v = years.get(y);
    if (v) return v;
    const from = Date.UTC(y, 0, 1), to = Date.UTC(y + 1, 0, 1);
    // what held as the year began: the last change before it, from the year before or (rules that ended) any earlier one
    // (a rule that ended: its very last change is looked for once)
    const ended = (c) => { const end = parseDate(c.rrule?.UNTIL, {}, "UTC"); return !!end && end.at < from - YEAR; };
    const all = (c) => latest(times(c, c.at - c.before - DAY, from));
    const last = latest(changes.map((c) => (ended(c) ? c.last ??= all(c) : latest(times(c, from - YEAR, from)) ?? all(c))).filter(Boolean));
    const first = changes.reduce((a, c) => (!a || c.at < a.at ? c : a), null);
    v = { start: last ? last[1] : first.before, list: changes.flatMap((c) => times(c, from, to)).sort((a, b) => a[0] - b[0]) };
    if (years.size >= 500) years.clear();
    years.set(y, v);
    return v;
  };
  z = { offset(ms) {
    const v = yearOf(new Date(ms).getUTCFullYear());
    let o = v.start;
    for (const [at, after] of v.list) { if (at > ms) break; o = after; }
    return o;
  } };
  if (rulesZones.size >= 200) rulesZones.clear();
  rulesZones.set(tz, z);
  return z;
}
const known = (tz) => isRules(tz) || !!formatter(tz);

// How far a zone's clock is ahead of UTC at a moment (ms).
function offset(tz, ms) {
  if (isRules(tz)) return rulesZone(tz).offset(ms);
  const p = {};
  for (const x of formatter(tz).formatToParts(new Date(ms))) p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// A moment's wall-clock time in a zone: [y, m (0-11), d, h, mi, s]. tz null: the server's own clock.
export function wallOf(ms, tz = null) {
  if (tz === "UTC" || isRules(tz)) { const d = new Date(tz === "UTC" ? ms : ms + offset(tz, ms)); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]; }
  if (!tz || !formatter(tz)) { const d = new Date(ms); return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]; }
  const p = {};
  for (const x of formatter(tz).formatToParts(new Date(ms))) p[x.type] = Number(x.value);
  return [p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second];
}

// A wall-clock time in a zone, as a moment (ms). tz null: the server's own clock.
// When the clocks change (as the standard says, and as JavaScript's own local times go): a time that comes twice is
// the first of the two; one that is skipped is as far on as the clock was before the change (2:30 → 3:30).
export function toMoment(y, mo, d, h = 0, mi = 0, s = 0, tz = null) {
  if (tz === "UTC") return Date.UTC(y, mo, d, h, mi, s);
  if (!tz || !known(tz)) return new Date(y, mo, d, h, mi, s).getTime();
  const wall = Date.UTC(y, mo, d, h, mi, s), day = Math.floor(wall / DAY);
  const before = dayOffset(tz, day - 1), after = dayOffset(tz, day + 2);
  if (before === after) return wall - before;
  for (const o of [Math.max(before, after), Math.min(before, after)]) if (offset(tz, wall - o) === o) return wall - o;
  return wall - before;
}
// A zone's offset as a UTC day begins, kept: most days have no change near them, and asking Intl is slow.
const dayOffsets = new Map(); // zone → Map(day → offset)
function dayOffset(tz, day) {
  let m = dayOffsets.get(tz);
  if (!m) { if (dayOffsets.size >= 200) dayOffsets.clear(); dayOffsets.set(tz, m = new Map()); }
  let o = m.get(day);
  if (o === undefined) { if (m.size >= 5000) m.clear(); m.set(day, o = offset(tz, day * DAY)); }
  return o;
}

// ---- Dates ----

const DAY = 86400_000;
const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m, d) / DAY);
const ymdOf = (n) => { const x = new Date(n * DAY); return [x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()]; };
const weekday = (n) => (((n + 4) % 7) + 7) % 7; // 0 = Sunday (1970-01-01 was a Thursday)
const monthLen = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);

// 20261205 (a whole day) or 20261205T093000[Z]. Returns { at, allDay, day?, wall, tz }:
// `wall` is [y, m, d, h, mi, s] on the event's clock, `tz` the zone it is in (null: floating, the server's clock).
export function parseDate(value, params = {}, tz = null, aliases = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(value ?? "");
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h || params.VALUE === "DATE") {
    // A whole day is a date, not a moment: `at` is its UTC midnight only for sorting; `day` is what to show.
    const n = dayNum(+y, mo - 1, +d);
    return { at: n * DAY, allDay: true, day: iso(n), wall: [+y, mo - 1, +d, 0, 0, 0], tz: null };
  }
  const zone = z ? "UTC" : resolveZone(params.TZID, aliases) ?? tz;
  const wall = [+y, mo - 1, +d, +h, +mi, +s];
  return { at: toMoment(...wall, zone), allDay: false, wall, tz: zone };
}

const ruleIn = (v) => Object.fromEntries(v.split(";").map((x) => x.split("=")).map(([k, w]) => [k.toUpperCase(), w ?? ""]));
// "-0500", "+013000" → ms; null when it isn't an offset
function offsetMs(v) {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(v.trim());
  return m ? (m[1] === "-" ? -1 : 1) * ((+m[2] * 60 + +m[3]) * 60 + +(m[4] ?? 0)) * 1000 : null;
}

export const MAX_TEXT = 4000; // of a title, a place or notes: each is sent once for every time a series happens
// The beginning of a text, at most n long, never half an emoji (a character written in two halves).
export const cutText = (s, n) => (s.length <= n ? s : s.slice(0, /[\uD800-\uDBFF]/.test(s[n - 1]) ? n - 1 : n));
// longest: how much of a title, a place or notes is read (Infinity: all of it, for changing or copying the event).
export function parseIcs(text, longest = MAX_TEXT) {
  const all = lines(text);
  // First the calendar's own zone and the names its VTIMEZONE blocks give for odd TZIDs.
  let calTz = null;
  const aliases = {}; // a TZID → the zone its VTIMEZONE names, else its hours as described there (rules:)
  let zone = null, change = null, described = 0;
  for (const l of all) {
    const p = prop(l);
    if (!p) continue;
    if (p.name === "X-WR-TIMEZONE") calTz = resolveZone(p.value);
    else if (p.name === "BEGIN" && p.value === "VTIMEZONE") { zone = { changes: [] }; change = null; }
    else if (!zone) continue;
    else if (p.name === "END" && p.value === "VTIMEZONE") {
      const all = zone.changes.filter((c) => Number.isFinite(c.at) && c.before !== null && c.after !== null);
      if (zone.id) { const own = resolveZone(zone.named) ?? (all.length && described++ < MAX_RULES ? RULES + JSON.stringify(all.map((c) => [c.at, c.before, c.after, c.rrule, c.rdates])) : null); if (own) aliases[zone.id] = own; }
      zone = null;
    } else if (p.name === "BEGIN") { change = /^(STANDARD|DAYLIGHT)$/i.test(p.value) && zone.changes.length < MAX_CHANGES ? { at: NaN, before: null, after: null, rrule: null, rdates: [] } : null; if (change) zone.changes.push(change); }
    else if (p.name === "END") change = null;
    else if (p.name === "TZID") zone.id = unescape(p.value).trim();
    else if (p.name === "X-LIC-LOCATION") zone.named = p.value;
    else if (!change) continue;
    else if (p.name === "TZOFFSETFROM") change.before = offsetMs(p.value);
    else if (p.name === "TZOFFSETTO") change.after = offsetMs(p.value);
    else if (p.name === "DTSTART") change.at = parseDate(p.value, {}, "UTC")?.at ?? NaN;
    else if (p.name === "RDATE") { for (const v of p.value.split(",")) { const d = parseDate(v, {}, "UTC"); if (d && change.rdates.length < MAX_CHANGES) change.rdates.push(d.at); } }
    else if (p.name === "RRULE") change.rrule = ruleIn(p.value);
  }
  // a text as it is shown; one longer than that is named in the event's `cut`, so nobody takes it for the whole text
  const words = (ev, k, v) => { const t = unescape(v); if (t.length > longest) (ev.cut ??= []).push(k); ev[k] = cutText(t, longest); };
  const date = (p) => parseDate(p.value, p.params, calTz, aliases);
  const dateList = (p) => p.value.split(",").map((v) => parseDate(v, p.params, calTz, aliases)).filter(Boolean);

  const events = [], todos = [];
  let cur = null, depth = 0, alarm = null;
  for (const l of all) {
    const p = prop(l);
    if (!p) continue;
    if (p.name === "BEGIN" && (p.value === "VEVENT" || p.value === "VTODO")) { cur = { kind: p.value, exdates: [], rdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    // A reminder (VALARM) inside: when it goes off. Any other block inside is skipped.
    if (p.name === "BEGIN") { depth++; if (depth === 1 && p.value === "VALARM") { alarm = {}; cur.alarms ??= []; } continue; }
    if (p.name === "END" && depth) {
      if (depth === 1 && alarm) { if (alarm.action !== "NONE" && alarm.trigger && cur.alarms.length < 10) cur.alarms.push(alarm.trigger); alarm = null; }
      depth--; continue;
    }
    if (depth === 1 && alarm) {
      if (p.name === "ACTION") alarm.action = p.value.toUpperCase();
      else if (p.name === "TRIGGER") alarm.trigger = p.params.VALUE === "DATE-TIME" ? { abs: date(p)?.at } : { ms: durationMs(p.value), end: p.params.RELATED === "END" };
      continue;
    }
    if (depth) continue;
    if (p.name === "END") { (cur.kind === "VEVENT" ? events : todos).push(cur); cur = null; continue; }
    switch (p.name) {
      case "UID": cur.uid = p.value; break;
      case "SUMMARY": words(cur, "title", p.value); break;
      case "LOCATION": words(cur, "where", p.value); break;
      case "DESCRIPTION": words(cur, "notes", p.value); break;
      case "DTSTART": cur.start = date(p); break;
      case "DTEND": cur.end = date(p); break;
      case "DUE": cur.due = date(p); break;
      case "DURATION": cur.duration = p.value; break;
      case "RRULE": cur.rrule = ruleIn(p.value); break;
      case "EXDATE": for (const d of dateList(p)) cur.exdates.push(d); break;
      case "RDATE": if (p.params.VALUE !== "PERIOD") for (const d of dateList(p)) cur.rdates.push(d); break;
      case "RECURRENCE-ID": cur.recurrenceId = date(p); break;
      case "STATUS": cur.status = p.value; break;
      case "URL": if (/^https?:\/\//i.test(p.value)) cur.url = p.value.slice(0, 1000); break;
      // a colour's name ("tomato") or "#rrggbb": nothing else, as it is shown as a CSS colour
      case "COLOR": { const c = p.value.trim().toLowerCase(); if (/^([a-z]{3,30}|#[0-9a-f]{6})$/.test(c)) cur.color = c; break; }
      case "ORGANIZER": cur.organizer = person(p); break;
      case "ATTENDEE": if ((cur.guests ??= []).length < 100) cur.guests.push({ ...person(p), status: (p.params.PARTSTAT ?? "NEEDS-ACTION").toLowerCase() }); break;
      case "COMPLETED": cur.completed = true; break;
      case "PERCENT-COMPLETE": if (p.value === "100") cur.completed = true; break;
    }
  }
  return { events, todos };
}

// The last moment a calendar file can name (years have four digits), with a little room for time zones.
const MAX_TIME = Date.UTC(10000, 0, 3);

// A length in ms; NaN for one longer than all the time a calendar file can name.
function durationMs(d) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d ?? "");
  if (!m) return 0;
  const ms = (((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 + +(m[4] ?? 0)) * 60 + +(m[5] ?? 0)) * 60_000 + +(m[6] ?? 0) * 1000;
  return ms <= MAX_TIME ? (m[1] === "-" ? -ms : ms) : NaN;
}

// How long each time of an event lasts: whole days for a whole-day event, otherwise ms. null when it can't be worked
// out: no start that can be read, or an end past MAX_TIME.
export function lengthOf(ev) {
  const st = ev.start;
  if (!st) return null;
  let n;
  if (st.allDay) n = Math.max(1, ev.end?.allDay ? Math.floor(ev.end.at / DAY) - Math.floor(st.at / DAY) : ev.duration ? Math.round(durationMs(ev.duration) / DAY) : 1);
  else n = Math.max(0, ev.end ? ev.end.at - st.at : durationMs(ev.duration));
  return st.at + (st.allDay ? n * DAY : n) <= MAX_TIME ? n : null;
}
// An event that can't be shown because its times make no sense. It is left out; the others still show.
export const faulty = (ev) => ev.status !== "CANCELLED" && lengthOf(ev) === null;

// ---- Repeats (RRULE) ----

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
// Each number once, and none past what a year has: the rest can't pick a day, and a file can hold any number of them.
const nums = (v) => (v ? [...new Set(v.split(",").map(Number))].filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 366) : null);

function parseRule(r) {
  const byDay = r.BYDAY ? [...new Set(r.BYDAY.toUpperCase().split(",").map((x) => x.trim()))].map((x) => /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x)).filter(Boolean)
    .map((x) => ({ n: x[1] ? Number(x[1]) : 0, wd: DAYS.indexOf(x[2]) })) : null;
  return {
    freq: r.FREQ, every: Math.max(1, Number(r.INTERVAL) || 1), count: r.COUNT ? Number(r.COUNT) : Infinity,
    byDay: byDay?.length ? byDay : null, byMonthDay: nums(r.BYMONTHDAY), byMonth: nums(r.BYMONTH)?.map((m) => m - 1) ?? null,
    bySetPos: nums(r.BYSETPOS), byYearDay: nums(r.BYYEARDAY), wkst: Math.max(0, DAYS.indexOf(r.WKST ?? "MO")),
  };
}

// The days (day numbers) of month m in year y that the rule picks; `def` is the start's day of the month.
function monthDays(y, m, R, def) {
  const len = monthLen(y, m), first = dayNum(y, m, 1);
  let out = null;
  if (R.byMonthDay) out = R.byMonthDay.map((d) => (d > 0 ? d : len + 1 + d)).filter((d) => d >= 1 && d <= len).map((d) => first + d - 1);
  if (R.byDay) {
    const days = [];
    for (const { n, wd } of R.byDay) {
      const firstWd = first + ((wd - weekday(first) + 7) % 7);
      if (n > 0) days.push(firstWd + 7 * (n - 1));
      else if (n < 0) { const last = first + len - 1; days.push(last - ((weekday(last) - wd + 7) % 7) + 7 * (n + 1)); }
      else for (let x = firstWd; x < first + len; x += 7) days.push(x);
    }
    const inMonth = days.filter((x) => x >= first && x < first + len);
    out = out ? out.filter((x) => inMonth.includes(x)) : inMonth;
  }
  if (!out) out = def <= len ? [first + def - 1] : [];
  return out;
}

// Days of year y picked by a yearly rule without BYMONTH.
function yearDays(y, R, sm, sd) {
  const first = dayNum(y, 0, 1), len = dayNum(y + 1, 0, 1) - first;
  if (R.byYearDay) return R.byYearDay.map((d) => (d > 0 ? first + d - 1 : first + len + d)).filter((x) => x >= first && x < first + len);
  if (R.byMonthDay) return Array.from({ length: 12 }, (_, m) => monthDays(y, m, R, sd)).flat();
  if (R.byDay) { // ordinals count within the year ("20th Monday"); without one, every such weekday of the year
    const days = [];
    for (const { n, wd } of R.byDay) {
      const firstWd = first + ((wd - weekday(first) + 7) % 7);
      if (n > 0) days.push(firstWd + 7 * (n - 1));
      else if (n < 0) { const last = first + len - 1; days.push(last - ((weekday(last) - wd + 7) % 7) + 7 * (n + 1)); }
      else for (let x = firstWd; x < first + len; x += 7) days.push(x);
    }
    return days.filter((x) => x >= first && x < first + len);
  }
  return sd <= monthLen(y, sm) ? [dayNum(y, sm, sd)] : [];
}

// The candidate days of the k-th period (day, week, month or year) after the start, sorted, BYSETPOS applied.
// Also returns the period's first day, to know when to stop.
function period(R, k, s) {
  let days, begins;
  if (R.freq === "DAILY") {
    begins = s.day + k * R.every;
    days = [begins];
    if (R.byMonthDay) days = days.filter((x) => { const [y, m, d] = ymdOf(x), len = monthLen(y, m); return R.byMonthDay.some((v) => (v > 0 ? v : len + 1 + v) === d); });
    if (R.byDay) days = days.filter((x) => R.byDay.some((b) => b.wd === weekday(x)));
  } else if (R.freq === "WEEKLY") {
    begins = s.weekStart + 7 * k * R.every;
    const wds = R.byDay ? [...new Set(R.byDay.map((b) => b.wd))] : [weekday(s.day)];
    days = wds.map((wd) => begins + ((wd - R.wkst + 7) % 7));
  } else if (R.freq === "MONTHLY") {
    const mi = s.m + k * R.every, y = s.y + Math.floor(mi / 12), m = ((mi % 12) + 12) % 12;
    begins = dayNum(y, m, 1);
    days = R.byMonth && !R.byMonth.includes(m) ? [] : monthDays(y, m, R, s.d);
  } else if (R.freq === "YEARLY") {
    const y = s.y + k * R.every;
    begins = dayNum(y, 0, 1);
    days = R.byMonth ? R.byMonth.flatMap((m) => monthDays(y, m, R, s.d)) : yearDays(y, R, s.m, s.d);
  } else return null;
  if (R.byMonth && R.freq !== "MONTHLY" && R.freq !== "YEARLY") days = days.filter((x) => R.byMonth.includes(ymdOf(x)[1]));
  days = [...new Set(days)].sort((a, b) => a - b);
  if (R.bySetPos) days = [...new Set(R.bySetPos.map((p) => days[p > 0 ? p - 1 : days.length + p]).filter((x) => x !== undefined))].sort((a, b) => a - b);
  return { days, begins };
}

// Which period holds day n (rounded down), to skip straight to it.
function periodOf(R, s, n) {
  if (R.freq === "DAILY") return Math.floor((n - s.day) / R.every);
  if (R.freq === "WEEKLY") return Math.floor((n - s.weekStart) / (7 * R.every));
  const [y, m] = ymdOf(n);
  if (R.freq === "MONTHLY") return Math.floor(((y - s.y) * 12 + m - s.m) / R.every);
  return Math.floor((y - s.y) / R.every);
}

const MAX_PERIODS = 200_000;

// Every time an event happens between from and to (ms), including its repeats.
// Each is { at, end } and, for whole-day events, { day, endDay } ("YYYY-MM-DD", the end not included).
// budget: { left: steps, until: a time } shared by a whole calendar; when it runs out, what was found so far is kept.
const spent = (b, n = 1) => !!b && ((b.left -= n) < 0 || Date.now() > b.until ? ((b.left = -1), true) : false);
function occurrences(ev, from, to, budget) {
  const length = lengthOf(ev);
  if (length === null) return [];
  const st = ev.start, allDay = st.allDay;
  const [sy, sm, sd, h, mi, sec] = st.wall ?? [...ymdOf(Math.floor(st.at / DAY)), 0, 0, 0];
  const startDay = dayNum(sy, sm, sd);
  const lenDays = allDay ? length : 1, len = allDay ? 0 : length;
  const spanDays = allDay ? lenDays : Math.ceil(len / DAY);

  const exAt = new Set(), exDay = new Set();
  for (const x of ev.exdates ?? []) (x.allDay ? exDay : exAt).add(x.allDay ? x.day : x.at);
  const out = [];
  const seen = new Set();
  const make = (n, at) => (allDay
    ? { at: n * DAY, end: (n + lenDays) * DAY, day: iso(n), endDay: iso(n + lenDays) }
    : { at, end: at + len });
  // A whole day is a date: kept with a day's slack either side, since the server doesn't know the viewer's time zone.
  const inWindow = (o) => (allDay ? o.end > from - DAY && o.at < to + DAY : o.at + Math.max(len, 1) > from && o.at < to);
  const add = (n, at) => {
    const o = make(n, at);
    const key = allDay ? o.day : o.at;
    if (seen.has(key)) return;
    seen.add(key);
    if (exAt.has(o.at) && !allDay) return;
    if (exDay.has(iso(n))) return;
    if (inWindow(o)) out.push(o);
  };
  const momentOf = (n) => { const [y, m, d] = ymdOf(n); return allDay ? n * DAY : toMoment(y, m, d, h, mi, sec, st.tz); };

  add(startDay, st.at); // the start always counts, as the first time
  for (const r of ev.rdates ?? []) add(dayNum(...r.wall.slice(0, 3)), r.at);

  if (!ev.rrule) return out;
  const R = parseRule(ev.rrule);
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(R.freq)) return out;

  // UNTIL: a plain date means up to and including that whole day.
  let untilAt = Infinity, untilDay = Infinity;
  if (ev.rrule.UNTIL) {
    const u = parseDate(ev.rrule.UNTIL, {}, st.tz);
    if (u?.allDay) { untilDay = Math.floor(u.at / DAY); untilAt = allDay ? (untilDay + 1) * DAY - 1 : toMoment(...ymdOf(untilDay + 1), 0, 0, 0, st.tz) - 1; }
    else if (u) { untilAt = u.at; untilDay = Math.floor(u.at / DAY) + 1; }
  }
  const s = { day: startDay, y: sy, m: sm, d: sd, weekStart: startDay - ((weekday(startDay) - R.wkst + 7) % 7) };
  const fromDay = Math.floor(from / DAY) - spanDays - 2, toDay = Math.floor(to / DAY) + 2;
  // Without COUNT there is no need to walk from the start: skip to just before the window (an event from 2008 still shows).
  let k = R.count === Infinity ? Math.max(0, periodOf(R, s, fromDay) - 1) : 0;
  let n = 1; // the start was the first
  for (let i = 0; i < MAX_PERIODS; i++, k++) {
    const p = period(R, k, s);
    if (!p || p.begins > toDay || p.begins > untilDay) break;
    if (spent(budget, 1 + p.days.length)) return out;
    for (const day of p.days) {
      if (day <= startDay) continue;
      if (day > untilDay + 1) return out;
      // Far before the window and well before UNTIL: just count it, no need to work out the moment.
      const near = day >= fromDay || day >= untilDay - 2;
      const at = near ? momentOf(day) : null;
      if (near && at > untilAt) return out;
      if (++n > R.count) return out;
      if (day > toDay) return out;
      if (near) add(day, at);
    }
  }
  return out;
}

// A moved or changed single repeat is found by its RECURRENCE-ID: the moment (or the day, for whole days).
const instanceKey = (uid, d) => `${uid}@${d.allDay ? d.day : d.at}`;

// The events between from and to, soonest first. A changed single repeat (RECURRENCE-ID) replaces the usual one.
// Whole-day events carry `day` and `endDay` (dates, "YYYY-MM-DD"); show those rather than `at`.
// What else an event says, only what it has: its reminders (minutes before it starts; [] = it asks for none), a web
// link, its own colour, who organises it and who is asked, and the zone its times are written in.
// own: whether a reminder set at one exact moment belongs to this time of the series.
function details(e, o, own) {
  const d = {};
  if (e.alarms) d.alarms = [...new Set(e.alarms.filter((t) => t.abs == null || own(t)).map((t) => Math.round((t.abs != null ? o.at - t.abs : -(t.ms + (t.end ? o.end - o.at : 0))) / 60_000)).filter(Number.isFinite))].sort((a, b) => a - b);
  if (e.url) d.url = e.url;
  if (e.color) d.ownColor = e.color;
  if (e.organizer) d.organizer = e.organizer;
  if (e.guests?.length) d.guests = e.guests;
  if (e.start?.tz && e.start.tz !== "UTC" && !isRules(e.start.tz) && !e.start.allDay) d.zone = e.start.tz;
  return d;
}
export function upcoming(events, from, to, budget = { left: 2_000_000, until: Date.now() + 2000 }) {
  // A changed time whose series isn't there (some apps, e.g. KashCal, save a whole series that way, RRULE and all):
  // it is the series itself, as other calendars show it
  // (the first that repeats, else the only one; its own changed times stay changed times)
  const series = new Set(events.filter((e) => !e.recurrenceId).map((e) => e.uid)), stand = new Set(), sharing = new Map();
  for (const e of events) sharing.set(e.uid, (sharing.get(e.uid) ?? 0) + 1); // how many events share a UID
  for (const e of events) if (e.recurrenceId && !series.has(e.uid) && (e.rrule || e.rdates?.length || sharing.get(e.uid) === 1)) { series.add(e.uid); stand.add(e); }
  events = events.map((e) => (stand.has(e) ? { ...e, recurrenceId: null } : e));
  const moved = new Map();
  for (const e of events) if (e.recurrenceId) moved.set(instanceKey(e.uid, e.recurrenceId), e);
  const list = [];
  // rid: which time of the series it is (its day, or its moment), as RECURRENCE-ID would name it, for changing just that one
  // A reminder at one exact moment is for one time of a series: the first one after it (else the series' first).
  const owners = new Map();
  const ownerOf = (e, t) => {
    if (!owners.has(t)) owners.set(t, Math.min(...occurrences(e, t.abs, t.abs + 28 * DAY, budget).map((x) => x.at).filter((at) => at >= t.abs)));
    return Number.isFinite(owners.get(t)) ? owners.get(t) : e.start.at;
  };
  const item = (e, o, rid) => ({ title: e.title ?? "", where: e.where ?? null, notes: e.notes ?? null, ...(e.cut ? { cut: e.cut } : {}), at: o.at, end: o.end, allDay: !!e.start.allDay, ...(o.day ? { day: o.day, endDay: o.endDay } : {}), rid, ...details(e, o, (t) => !(e.rrule || e.rdates?.length) || e.recurrenceId || o.at === ownerOf(e, t)) });
  for (const e of events) {
    if (e.recurrenceId || e.status === "CANCELLED") continue;
    if (budget.left < 0) break;
    for (const o of occurrences(e, from, to, budget)) {
      const key = e.start.allDay ? `${e.uid}@${o.day}` : `${e.uid}@${o.at}`;
      if (moved.has(key)) continue;
      list.push(item(e, o, e.start.allDay ? o.day : o.at));
    }
  }
  for (const e of moved.values()) if (e.start && e.status !== "CANCELLED") for (const o of occurrences({ ...e, rrule: null, rdates: [], exdates: [] }, from, to, budget)) list.push(item(e, o, e.recurrenceId.allDay ? e.recurrenceId.day : e.recurrenceId.at));
  return list.sort((a, b) => a.at - b.at);
}
