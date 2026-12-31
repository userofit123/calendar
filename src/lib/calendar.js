// Dates for the calendar: weeks, days, and where each event sits.
// Events come from the server (/api/calendar/events). Timed events have `at` and `end` (ms); whole-day events also
// carry `day` and `endDay` ("YYYY-MM-DD", the end not included), which mean the same date wherever you are.

// One colour per calendar, picked by number. Roles only, so they follow the atmosphere: the accent first, then the
// status hues (here they read as colours, not states), then blends of them.
export const PALETTE = [
  // 0-7: the look's own colours, from before. Kept so calendars that have one still show it, but not offered any
  // more: they change with the look and some came out almost the same as each other.
  "var(--acc)", "var(--up)", "var(--soon)", "var(--down)", "var(--acc2)",
  "color-mix(in srgb, var(--acc) 50%, var(--acc2))", "color-mix(in srgb, var(--down) 55%, var(--soon))", "color-mix(in srgb, var(--tx2) 80%, var(--acc))",
  // 8-21: what is offered: twelve hues evenly around the colour wheel (30° apart, same lightness and strength in OKLCH,
  // so no two look alike and all read on light and dark), then a brown and a grey
  ...[25, 55, 85, 115, 145, 175, 205, 235, 265, 295, 325, 355].map((h) => `oklch(0.68 0.16 ${h})`),
  "oklch(0.6 0.06 60)", "oklch(0.62 0.02 260)",
];
// The colours offered, by their number in PALETTE.
export const PICKS = PALETTE.map((_, i) => i).slice(8);
// What kind of calendar it is, in a word (the event panel and the calendars sheet).
export const KIND_LABEL = { dav: "On this server", ics: "Link", holiday: "Holidays", focus: "Priore", feed: "App", upload: "Uploaded file" };
// A calendar's colour: one of the palette's (a number) or its own ("#rrggbb", from the colour picker).
// An event's own colour is written as a colour's name (iCalendar's COLOR), one for each colour offered: the names
// are the nearest to the offered ones, and shown as the offered ones. A name another app wrote shows as itself.
export const EVENT_COLORS = ["crimson", "orangered", "orange", "gold", "limegreen", "mediumseagreen", "lightseagreen", "deepskyblue",
  "royalblue", "slateblue", "orchid", "hotpink", "sienna", "gray"];
export const colorOf = (n) => (typeof n === "string" && /^#[0-9a-f]{6}$/i.test(n) ? n
  : typeof n === "string" && /^[a-z]{3,30}$/.test(n) ? (EVENT_COLORS.includes(n) ? PALETTE[8 + EVENT_COLORS.indexOf(n)] : n)
  : PALETTE[(Number(n) || 0) % PALETTE.length]);

// ---- Reminders: minutes before an event starts (for a whole-day event, before its midnight) ----
export const TIMED_REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
// a whole day's: on the day at 9:00 (-540), the day before at 18:00 (360) or 9:00 (900), two days or a week before at 9:00
export const DAY_REMINDERS = [-540, 360, 900, 2340, 9540];
// A time of day (minutes from midnight) as the person's chosen time format writes it: every plain "at 8:00" in the app
// goes through here, so none shows another format (R).
export const clockText = (min) => new Date(2000, 0, 1, 0, min).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", ...hourOpts });
const clock = clockText;
export function reminderText(min, allDay = false) {
  if (allDay) {
    const days = Math.ceil(min / 1440), at = days * 1440 - min;
    return days <= 0 ? `On the day at ${clock(-min)}` : `${days === 1 ? "The day before" : days === 7 ? "A week before" : `${days} days before`} at ${clock(at)}`;
  }
  if (min === 0) return "When it starts";
  if (min < 0) return `${-min} minutes after it starts`;
  const n = (v, one) => `${v} ${one}${v === 1 ? "" : "s"} before`;
  return min % 10080 === 0 ? n(min / 10080, "week") : min % 1440 === 0 ? n(min / 1440, "day") : min % 60 === 0 ? n(min / 60, "hour") : n(min, "minute");
}

// ---- Time zones: a day and time on another zone's clock ----
const wallParts = (ms, zone) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
};
// ms → { day: "YYYY-MM-DD", hm: "HH:MM" } on that zone's clock
export const inZone = (ms, zone) => wallParts(ms, zone);
// "YYYY-MM-DD" + "HH:MM" on that zone's clock → ms
export function atZone(day, hm, zone) {
  if (!zone) return atTime(day, hm);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return null;
  const want = Date.UTC(+m[1], m[2] - 1, +m[3], +hm.slice(0, 2) || 0, +hm.slice(3, 5) || 0);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const w = wallParts(t, zone), got = Date.UTC(+w.day.slice(0, 4), +w.day.slice(5, 7) - 1, +w.day.slice(8, 10), +w.hm.slice(0, 2), +w.hm.slice(3, 5));
    if (got === want) break;
    t += want - got;
  }
  return t;
}
export const zones = () => { try { return Intl.supportedValuesOf("timeZone"); } catch { return []; } };

// Why a server didn't answer, from what the network said (a Node error code, or the Android app's own message), in
// plain words; "" when it's something else (then the network's words are shown as they are).
export function netReason(detail = "") {
  const d = String(detail);
  if (!d) return "";
  if (/ECONNREFUSED|refused/i.test(d)) return "Nothing answered at that address and port. Check the port, and that the server is running.";
  if (/ETIMEDOUT|timeout|timed out|in time/i.test(d)) return "It didn't answer in time. Check that this device can reach that address (the same network, or a VPN).";
  if (/ENOTFOUND|EAI_AGAIN|resolve host|No address associated/i.test(d)) return "That name wasn't found. Check the address, or use the server's IP address.";
  if (/EHOSTUNREACH|ENETUNREACH|unreachable|No route/i.test(d)) return "This device can't reach that network. Check that it's on the same network as the server, or on its VPN.";
  if (/CLEARTEXT/i.test(d)) return "This device doesn't allow plain http to that address. Use https.";
  if (/Hostname .* not verified|altnames|another name/i.test(d)) return "Its certificate is for another name than the address you typed.";
  if (/SSL|TLS|certificate|handshake|EPROTO/i.test(d)) return `The secure connection failed (${d.slice(0, 120)}). If it's plain http, type http:// instead.`;
  return `The network said: ${d.slice(0, 160)}`;
}

// Why a calendar couldn't be read (the server's reason code) in plain words: { title, fix }.
// f: { error, status, stale, part } from /api/calendar/events, or a source's `problem`; s: the calendar ({ kind, host, skipped }).
export function problemText(f, s = {}) {
  const said = typeof f === "string" ? f : f?.error, code = said === "too-big" && (f?.part || (typeof f === "string" && s.part)) ? "part" : said, status = typeof f === "object" ? f?.status : null;
  const where = s.host || "its server";
  const T = {
    login: s.kind === "ics"
      ? ["Needs a sign-in", "A link can't sign in. If this calendar is on your calendar server, remove it here and add it under This server with its name and password."]
      : ["Name or password not accepted", "The calendar server turned down the saved sign-in. Add the calendar again under This server and sign in."],
    "not-found": ["Not found", "Nothing is at that address now. Copy the calendar's link again and add it."],
    freebusy: ["Free/busy link", "This is a free/busy link: it shows when you're busy, not your events. Use the calendar's own link."],
    "not-calendar": ["Not a calendar", "That address opens a web page, not a calendar file. Use the calendar's .ics or webcal link."],
    key: ["Priore didn't accept the key", "The API key is wrong or was turned off. Make a new key in Priore and paste it under Priore."],
    locked: s.kind === "focus"
      ? ["Paste the key again", "Calendar can't open the key it saved. Remove this calendar here, then add it again with its key. Your tasks stay in Priore."]
      : ["Type the password again", "Calendar can't open the password it saved. Remove this calendar here, then add it again with its password. Your events stay on their server."],
    "not-focus": ["Not Priore", "That address didn't answer like Priore does. Check the Priore address."],
    timeout: ["Too slow", `${where} didn't answer within 8 seconds. Calendar tries again in a minute. If this keeps happening, check that the server is up.`],
    unreachable: ["Can't reach it", `Calendar couldn't connect to ${where}. Check that it's running and that the calendar server can reach it.`],
    "server-error": ["Its server had a problem", `${where} answered with an error${status ? ` (${status})` : ""}. Try again later.`],
    refused: ["Refused", `${where} answered ${status ?? "with an error"}. Check the address.`],
    "too-big": ["Too big", "The calendar is bigger than Calendar can read at once. Use a link to a smaller calendar."],
    part: ["Only part of it is shown", "It has too many events to show them all. Split it into smaller calendars to see the rest."],
    // (the calendar was read; s.skipped of its events can't be shown)
    skipped: s.skipped === 1
      ? ["1 event left out", "Its date or length can't be read. Correct it in the app it was made in."]
      : [`${s.skipped} events left out`, "Their dates or lengths can't be read. Correct them in the app they were made in."],
    "cert-changed": ["Its certificate changed", `${where} doesn't show the certificate it had, so your password wasn't sent. If you renewed the certificate, look at the new one and trust it in Settings → Calendars.`],
    "cert-invalid": ["Its certificate isn't valid", `${where} doesn't show a valid certificate, so your password wasn't sent. Your calendars there show again once it does.`],
    "cert-expired": ["Its certificate has expired", `Renew the certificate on ${where}. Then trust the new one here, if Calendar asks.`],
    "file-unreadable": ["Its file can't be read", "The calendar server can't open the file these events are in. Nothing is saved over it. The server's log names the file and what is wrong."],
    "file-empty": ["Its file is empty", s.kind === "upload" ? "The file with these events is damaged on the calendar server. Remove this calendar here, then add your file again." : "The file with these events is damaged on the calendar server. They come back when the app sends them again."],
    "file-gone": ["Its file is gone", s.kind === "upload" ? "The file with these events isn't on the calendar server any more. Remove this calendar here, then add your file again." : "The events sent here aren't on the calendar server any more. They come back when the app sends them again."],
    blocked: ["Address not allowed", "Calendar doesn't read calendars from that address."],
    elsewhere: ["Sent to another server", "The calendar server pointed somewhere else, so the password wasn't sent there. Add the calendar again under This server."],
  };
  const [title, fix] = T[code] ?? T.unreachable;
  return { title, fix: f?.stale ? `${fix} Until then you see what it had last time.` : fix };
}

// The calendars that couldn't be read, and apart from them the ones read but too full to show whole, in one line.
export function failedText(failed) {
  const of = (part) => failed.filter((f) => !!f.part === part).map((f) => f.name), none = of(false), some = of(true);
  return [none.length && `Couldn't read ${none.join(", ")}.`, some.length && `Only ${some.length > 1 ? "parts" : "part"} of ${some.join(", ")} ${some.length > 1 ? "are" : "is"} shown.`].filter(Boolean).join(" ");
}

const DAY = 86400_000;
export const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
export const addMonths = (t, n) => { const d = new Date(t); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return d.getTime(); };
export const sameDay = (a, b) => startOfDay(a) === startOfDay(b);
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Minutes since this device's midnight, read off the clock (not counted in ms: on the day the clocks change, a day
// isn't 24 hours long). atTime("2027-03-28", "10:00") is that time on this device's clock.
export const minutesOf = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
export const atTime = (key, hm = "00:00") => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? ""); return m ? new Date(+m[1], m[2] - 1, +m[3], +hm.slice(0, 2) || 0, +hm.slice(3, 5) || 0).getTime() : null; };
export const fromKey = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? ""); return m ? new Date(+m[1], m[2] - 1, +m[3]).getTime() : null; };

// The first day of the week, from the language's region (Monday in most of the world, Sunday in the US, Japan...).
export const autoWeekStart = (() => {
  try { const w = new Intl.Locale(navigator.language).getWeekInfo?.() ?? new Intl.Locale(navigator.language).weekInfo; if (w?.firstDay) return w.firstDay % 7; } catch {}
  return /-(US|CA|IL|JP|BR|MX|PH|KR|TW|IN|ZA|SA)$/i.test(navigator.language ?? "") || navigator.language === "en" ? 0 : 1;
})();
// ...or as chosen in Settings > Appearance ("auto", or "0" Sunday, "1" Monday, "6" Saturday), on this device. The
// whole calendar is drawn from it, so a new choice starts the app again.
const WEEK_START = "calendar:week-start";
export const weekStartChoice = (() => { try { return globalThis.localStorage?.getItem(WEEK_START) ?? "auto"; } catch { return "auto"; } })();
export const weekStart = ["0", "1", "6"].includes(weekStartChoice) ? Number(weekStartChoice) : autoWeekStart;
// The time's form: as the device's language has it ("auto"), or "24" (14:30) or "12" (2:30 PM), chosen in Settings >
// Appearance for the whole account (core/clock.js keeps every device to it). hourOpts: what a time's format adds.
const CLOCK = "calendar:clock";
export const clockChoice = (() => { try { return globalThis.localStorage?.getItem(CLOCK) ?? "auto"; } catch { return "auto"; } })();
export const hourOpts = clockChoice === "24" ? { hourCycle: "h23" } : clockChoice === "12" ? { hour12: true } : {};
export function keepClock(v) { try { if (!v || v === "auto") localStorage.removeItem(CLOCK); else localStorage.setItem(CLOCK, v); } catch {} }
export function setWeekStart(v) {
  try { if (v === "auto") localStorage.removeItem(WEEK_START); else localStorage.setItem(WEEK_START, String(v)); } catch {}
  location.reload();
}
export const startOfWeek = (t) => { const d = new Date(startOfDay(t)); return addDays(d.getTime(), -((d.getDay() - weekStart + 7) % 7)); };

// The 6 weeks a month grid shows (always 6 rows, so the grid doesn't jump from month to month).
export function monthDays(t) {
  const first = new Date(t); first.setDate(1); first.setHours(0, 0, 0, 0);
  const start = startOfWeek(first.getTime());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

// When an event starts and ends on this device: whole days become this device's midnights.
export function span(e) {
  if (e.allDay) {
    const s = fromKey(e.day) ?? startOfDay(e.at);
    const end = fromKey(e.endDay) ?? addDays(s, 1);
    return { s, e: Math.max(end, addDays(s, 1)) };
  }
  return { s: e.at, e: Math.max(e.end ?? e.at, e.at) };
}
// Does it show on the day that starts at `d`? (A timed event that ends at midnight doesn't spill onto the next day.)
export const onDay = (ev, d) => { const { s, e } = span(ev); const n = addDays(d, 1); return s < n && (e > d || (s === e && s >= d)); };
// Whole-day, or long enough to be shown across the top of the week like one.
export const isLong = (ev) => ev.allDay || span(ev).e - span(ev).s >= DAY;

// The day's events, whole-day ones first, then by time.
// A day's events: whole-day ones first, in the order of their calendars (as dragged in the sidebar; so), a Priore task
// by its priority (pri) within its calendar; then the rest by time.
export const byPlace = (a, b) => (a.so ?? 99) - (b.so ?? 99) || (a.pri ?? 4) - (b.pri ?? 4);
// Every day's events at once, for a view of many days: a Map from a day's start to its list, in eventsOn's order.
// One pass over the events (a long one goes in each day it covers), instead of a pass per day; each event's times
// are worked out once. from, to: only the days in [from, to) (a long event that runs for years stays cheap).
export function dayMap(list, from = -Infinity, to = Infinity) {
  const by = new Map(), info = new Map();
  for (const ev of list) {
    const { s, e } = span(ev), long = ev.allDay || e - s >= DAY;
    info.set(ev, { s, long, title: ev.title ?? "" });
    // the days onDay would say yes to: its first day always, then each day it hasn't ended by
    let d = startOfDay(s);
    if (d < from) d = from > e ? d : startOfDay(from);
    for (; d < to && (d === startOfDay(s) || d < e); d = addDays(d, 1)) {
      if (d < from) continue;
      const day = by.get(d);
      if (day) day.push(ev); else by.set(d, [ev]);
    }
  }
  const order = (a, b) => {
    const x = info.get(a), y = info.get(b);
    return (doneLast(a) - doneLast(b)) || (y.long - x.long) || (x.long ? byPlace(a, b) : 0) || x.s - y.s || x.title.localeCompare(y.title);
  };
  for (const day of by.values()) if (day.length > 1) day.sort(order);
  return by;
}
// a done task goes after what is still to do on its day (R: done tasks stay on their day, faded)
const doneLast = (e) => (e.task && e.done ? 1 : 0);
export const eventsOn = (list, d) => list.filter((e) => onDay(e, d)).sort((a, b) => (doneLast(a) - doneLast(b)) || (isLong(b) - isLong(a)) || (isLong(a) ? byPlace(a, b) : 0) || span(a).s - span(b).s || (a.title ?? "").localeCompare(b.title ?? ""));

// Which day of a long event d is, and how many days it covers: [n, of] (whole days, so a clock change doesn't count).
export function dayOfSpan(e, d) {
  const { s, e: end } = span(e), first = startOfDay(s), last = startOfDay(Math.max(s, end - 1));
  const days = (a, b) => Math.round((b - a) / 86400_000);
  return [days(first, startOfDay(d)) + 1, days(first, last) + 1];
}

// Where a day grid opens (in minutes from midnight): at `at`, moved up to the top of any event that would be cut there
// (and of any event cut at that new place), so no event opens with its name hidden above the fold. It moves up at most
// `reach` minutes (about a screen), so a long or overnight event can't take the view far from where it was meant to
// open; that one event stays cut. blocks: [{ top, height }].
export function openAt(blocks, at, reach = Infinity) {
  const least = at - reach;
  for (let moved = true; moved;) {
    moved = false;
    for (const b of blocks) if (b.top < at && b.top + b.height > at && b.top >= least) { at = b.top; moved = true; }
  }
  return Math.max(0, at);
}

// Timed events in a day column: side by side where they overlap. Gives { ev, top, height, col, cols } in minutes.
export function layoutDay(list, d) {
  const items = list.filter((e) => !isLong(e) && onDay(e, d)).map((ev) => {
    const { s, e } = span(ev);
    const top = s <= d ? 0 : minutesOf(s), bottom = e >= addDays(d, 1) ? 1440 : minutesOf(e);
    return { ev, top, height: Math.max(bottom - top, 20) };
  }).sort((a, b) => a.top - b.top || b.height - a.height);
  // Groups of events that overlap each other share the width; each takes the first free column.
  let group = [], end = -1;
  const done = () => { const cols = Math.max(...group.map((g) => g.col)) + 1; for (const g of group) g.cols = cols; group = []; };
  for (const it of items) {
    if (it.top >= end && group.length) done();
    const used = new Set(group.filter((g) => g.top + g.height > it.top).map((g) => g.col));
    let c = 0; while (used.has(c)) c++;
    it.col = c; group.push(it); end = Math.max(end, it.top + it.height);
  }
  if (group.length) done();
  return items;
}

const tf = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", ...hourOpts });
export const timeOf = (t) => tf.format(t);
// An event's time as one of its days says it: when it starts, or on a later day (a party past midnight) when it ends.
export const timeOn = (e, d) => { const { s, e: end } = span(e); return s < d ? `Until ${timeOf(end)}` : timeOf(s); };
// The same with its end: "9:00 PM – 2:00 AM", and "Until 2:00 AM" on the day after.
export const timesOn = (e, d) => { const { s, e: end } = span(e); return s < d || end <= s ? timeOn(e, d) : `${timeOf(s)} – ${timeOf(end)}`; };

// The year a date is said with: only when it isn't this one (as toLocaleDateString's `year` option).
export const yearOf = (t, now = Date.now()) => (new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric");
// The period's name in the top bar: a month, a day, or a range of days (a range within one month is named as its month).
// form: 0 the whole of it (Wednesday, September 30; Sep 28 – Oct 4, 2026), 1 shorter (Wed, Sep 30; Sep 28 – Oct 4),
// 2 the shorter one on two lines, for the narrowest bars, 3 that with its days in numbers (12/30 –, 1/5/2028), where a
// language's short months are long. CalendarApp.vue (fitBar) picks the first that fits.
export function periodName(view, from, days = 1, form = 0, now = Date.now()) {
  const last = addDays(from, days - 1), say = (t, o) => new Date(t).toLocaleDateString(undefined, o);
  const length = form ? "short" : "long", other = yearOf(from, now), two = form > 1, month = form === 3 ? "numeric" : "short";
  if (view === "day") {
    // (on two lines a day of another year has its year in the weekday's place: the day's own heading has the weekday)
    if (two) return [other ? "" : say(from, { weekday: "short" }), say(from, { month, day: "numeric" }), other ? say(from, { year: "numeric" }) : ""].filter(Boolean).join("\n");
    return say(from, { weekday: length, month: length, day: "numeric", year: other });
  }
  if (view === "month" || new Date(from).getMonth() === new Date(last).getMonth()) {
    return two ? `${say(from, { month: "short" })}\n${say(from, { year: "numeric" })}` : say(from, { month: length, year: "numeric" });
  }
  // (a range's year always in its whole name; in the shorter ones only when none of it is in this year)
  const day = { month, day: "numeric" }, end = say(last, { ...day, year: !form || (other && yearOf(last, now)) ? "numeric" : undefined });
  return `${say(from, day)} –${two ? "\n" : " "}${end}`;
}

// What New event says when no calendar can take it: none read yet (sources null), none at all, or none that can be written to.
export const noPlaceText = (sources) => (!sources ? { title: "Your calendars haven't loaded yet", message: "Try again in a moment." }
  : !sources.length ? { title: "Add a calendar first", message: "You don't have any calendars yet." }
  : { title: "Add a calendar you can write to first", message: "Your calendars are all read only." });

// A time never breaks across lines ("3:00" here, "PM" on the next): its own spaces don't break, the ones around it do.
const timeNb = (t) => timeOf(t).replace(/\s/g, "\u00a0");
export function whenText(e) {
  const { s, e: end } = span(e);
  const date = (t, o = {}) => new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: yearOf(t), ...o });
  if (e.allDay) {
    const last = addDays(end, -1);
    return sameDay(s, last) ? date(s) : `${date(s, { weekday: "short", month: "short" })} – ${date(last, { weekday: "short", month: "short" })}`;
  }
  if (sameDay(s, end) || end - s < 60_000) return `${date(s)} · ${timeNb(s)}${end > s ? ` – ${timeNb(end)}` : ""}`;
  return `${date(s, { weekday: "short", month: "short" })} ${timeNb(s)} – ${date(end, { weekday: "short", month: "short" })} ${timeNb(end)}`;
}

// A long stretch cut into pieces the server takes in one ask (it reads at most 120 days at a time). [[from, to], ...]
export const RANGE_MAX = 120 * 86400_000;
export function rangePieces(from, to, size = RANGE_MAX) {
  const out = [];
  for (let a = from; a < to; a += size) out.push([a, Math.min(to, a + size)]);
  return out;
}
// The events of several pieces as one list: an event that crosses a cut comes back in both pieces, so keep it once.
export function joinPieces(lists) {
  const seen = new Set(), out = [];
  for (const list of lists) for (const e of list ?? []) {
    const k = `${e.src}|${e.uid}|${e.at ?? ""}|${e.day ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(e);
  }
  return out;
}

// Search: events whose name, place or notes hold every word typed (anywhere, any case). What's still to come is
// soonest first; what's over is latest first. { next, past }
export function searchEvents(list, q, now = Date.now()) {
  const ws = String(q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const next = [], past = [];
  if (!ws.length) return { next, past };
  for (const e of list ?? []) {
    const t = `${e.title ?? ""}\n${e.where ?? ""}\n${e.notes ?? ""}`.toLowerCase();
    if (ws.every((w) => t.includes(w))) (span(e).e > now ? next : past).push(e);
  }
  next.sort((a, b) => span(a).s - span(b).s);
  past.sort((a, b) => span(b).s - span(a).s);
  return { next, past };
}

// How far off an event is, in a few words: "Now", "In 25 min", "In 3 hours", "Tomorrow", "In 4 days", "Yesterday"…
export function relText(ev, now = Date.now()) {
  const { s, e } = span(ev);
  if (s <= now && e > now) return ev.allDay || isLong(ev) ? "Today" : "Now";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (s > now) {
    const days = Math.round((startOfDay(s) - startOfDay(now)) / DAY);
    const m = Math.max(1, Math.round((s - now) / 60_000));
    if (!ev.allDay && m < 60) return `In ${m} min`;
    if (!ev.allDay && days === 0) return `In ${plural(Math.round(m / 60), "hour")}`;
    if (days <= 0) return "Today";
    if (days === 1) return "Tomorrow";
    if (days < 14) return `In ${days} days`;
    if (days < 60) return `In ${Math.round(days / 7)} weeks`;
    return `In ${plural(Math.round(days / 30.4), "month")}`;
  }
  const ago = Math.round((startOfDay(now) - startOfDay(Math.max(s, e - 1))) / DAY);
  if (ago <= 0) return "Earlier today";
  if (ago === 1) return "Yesterday";
  if (ago < 14) return `${ago} days ago`;
  if (ago < 60) return `${Math.round(ago / 7)} weeks ago`;
  return `${plural(Math.round(ago / 30.4), "month")} ago`;
}
