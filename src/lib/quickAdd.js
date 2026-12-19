// Quick add: an event typed in plain words, like "dentist tomorrow at 19:00 #family" or "lunch with Casey fri 1pm at
// Cafe Luna". What it finds fills the New event form as you type (EventPanel.vue), so you see it before Add:
//   day:   today, tomorrow, the day after tomorrow, in 3 days, in 2 weeks, a weekday (fri, next fri), a date (24 dec,
//          dec 24, 24/12 in your own date order, 24/12/2027)
//   time:  19:00, 7pm, 7:30 pm, at 19, from 9 to 11, 9-11am, 19:00-20:30; for 2h, for 90 min (how long)
//   all day, #calendar (the calendar whose name starts with or holds it), and a place after "at" (at Cafe Luna)
// The rest is the event's name. Nothing found: just the name.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY = "(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
const CLOCK = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?";

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const plusDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return dayStart(d.getTime()); };
const pad = (n) => String(n).padStart(2, "0");
const hm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// "7", "30", "pm" → minutes after midnight, or null when it can't be a time. bare: no colon, no am/pm.
function minutes(h, m, ap) {
  let H = Number(h), M = m ? Number(m) : 0;
  if (!Number.isInteger(H) || M > 59 || H > 24) return null;
  const p = ap?.toLowerCase().replace(/\./g, "");
  if (p) { if (H < 1 || H > 12) return null; if (p === "pm" && H < 12) H += 12; if (p === "am" && H === 12) H = 0; }
  if (H === 24) H = 0;
  return H * 60 + M;
}

// The date order you write in ("dmy", "mdy" or "ymd"), from how your language writes a date.
export function dateOrder(locale) {
  try {
    const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(2026, 10, 25));
    return parts.filter((p) => ["day", "month", "year"].includes(p.type)).map((p) => p.type[0]).join("");
  } catch { return "dmy"; }
}

// text → { title, day, from, to, allDay, where, cal } (day: a day's start in ms, from/to "HH:MM"; each null when not
// said). now: the time now. calendars: [{ id, name }] for #. order: dateOrder().
export function quickAdd(text, { now = Date.now(), calendars = [], order = "dmy" } = {}) {
  let s = ` ${String(text ?? "").replace(/\s+/g, " ").trim()} `;
  const out = { title: "", day: null, endDay: null, from: null, to: null, allDay: false, where: null, cal: null };
  const take = (re, fn) => { const m = s.match(re); if (!m) return false; if (fn(m) === false) return false; s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); return true; };
  const today = dayStart(now);

  // #calendar: the first calendar whose name starts with it, else holds it
  take(/\s#([\p{L}\p{N}_-]+)/u, (m) => {
    const w = norm(m[1]);
    const c = calendars.find((x) => norm(x.name).startsWith(w)) ?? calendars.find((x) => norm(x.name).includes(w));
    if (!c) return false;
    out.cal = c.id;
  });
  if (take(/\s(?:all[\s-]?day)(?=\s)/i, () => {})) out.allDay = true;

  // the day
  const dayWords = [
    [/\s(?:on\s)?the\sday\safter\stomorrow(?=\s)/i, () => plusDays(today, 2)],
    [/\s(?:tomorrow|tmrw|tmr)(?=\s)/i, () => plusDays(today, 1)],
    [/\s(?:today|tonight)(?=\s)/i, () => today],
    [/\sin\s(\d{1,3})\s(day|days|week|weeks)(?=\s)/i, (m) => plusDays(today, Number(m[1]) * (/week/i.test(m[2]) ? 7 : 1))],
    [new RegExp(`\\s(?:on\\s)?(next\\s)?${WEEKDAY}(?=\\s)`, "i"), (m) => {
      const want = DAYS.indexOf(m[2].slice(0, 3).toLowerCase()), have = new Date(today).getDay();
      let n = (want - have + 7) % 7;
      if (m[1] && n === 0) n = 7;
      return plusDays(today, n);
    }],
    [new RegExp(`\\s(?:on\\s)?(\\d{1,2})(?:st|nd|rd|th)?\\s(?:of\\s)?${MONTH}(?:,?\\s(\\d{4}))?(?=\\s)`, "i"), (m) => dateOf(Number(m[1]), m[2], m[3])],
    [new RegExp(`\\s(?:on\\s)?${MONTH}\\s(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s(\\d{4}))?(?=\\s)`, "i"), (m) => dateOf(Number(m[2]), m[1], m[3])],
    [/\s(?:on\s)?(\d{1,4})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?=\s)/, (m) => {
      let [a, b, y] = [Number(m[1]), Number(m[2]), m[3]];
      if (order === "ymd" || m[1].length === 4) { if (!m[3]) return null; return makeDay(Number(m[3]), b, a, true); }
      const [d, mo] = order === "mdy" ? [b, a] : [a, b];
      return makeDay(d, mo, y, !!y);
    }],
  ];
  function dateOf(d, mon, y) { return makeDay(d, MONTHS.indexOf(mon.slice(0, 3).toLowerCase()) + 1, y, !!y); }
  function makeDay(d, mo, y, fixed) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let year = y ? Number(y) : new Date(today).getFullYear();
    if (year < 100) year += 2000;
    let t = new Date(year, mo - 1, d).getTime();
    if (new Date(t).getDate() !== d) return null;
    if (!fixed && t < today) t = new Date(year + 1, mo - 1, d).getTime(); // a date gone by this year: next year's
    return t;
  }
  for (const [re, fn] of dayWords) {
    if (take(re, (m) => { const d = fn(m); if (d == null) return false; out.day = d; })) break;
  }

  // the time: a range, or one time (19:00, 7pm, at 7)
  const range = new RegExp(`\\s(?:from\\s|at\\s)?${CLOCK}\\s?(?:-|–|to|until|till)\\s?${CLOCK}(?=\\s)`, "i");
  const one = new RegExp(`\\s(at\\s|@)?${CLOCK}(?=\\s)`, "i");
  take(range, (m) => {
    // "9-11am": the first takes the second's am/pm when it has none
    const a = minutes(m[1], m[2], m[3] ?? (m[6] && Number(m[1]) <= Number(m[4]) ? m[6] : null)), b = minutes(m[4], m[5], m[6]);
    if (a == null || b == null || (!m[2] && !m[3] && !m[5] && !m[6] && !/from|at/i.test(m[0]))) return false;
    out.from = hm(a); out.to = hm(b);
  }) || take(one, (m) => {
    // a bare number is a time only after "at" (else "3 tickets" would be 3:00)
    if (!m[1] && !m[3] && !m[4]) return false;
    const a = minutes(m[2], m[3], m[4]);
    if (a == null) return false;
    out.from = hm(a);
  });
  take(/\sfor\s(\d+(?:[.,]\d+)?)\s?(h|hr|hrs|hours?|m|min|mins|minutes?)(?=\s)/i, (m) => {
    if (!out.from) return false;
    const n = Number(m[1].replace(",", ".")), len = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
    const [H, M] = out.from.split(":").map(Number);
    out.to = hm(H * 60 + M + len);
  });

  // a place after the last "at" (what's left of it once the time is taken)
  take(/\s(?:at|@)\s(.+?)\s*$/i, (m) => { const w = m[1].trim(); if (!w) return false; out.where = w; });

  // what's left is the name, without a dangling "on", "at" or "from"
  out.title = s.replace(/\s+/g, " ").trim().replace(/^(?:on|at|from)\s+|\s+(?:on|at|from|for)$/i, "").trim();
  if (out.from && !out.day) out.day = today;
  if (out.from && !out.to) { const [H, M] = out.from.split(":").map(Number); out.to = hm(H * 60 + M + 60); }
  if (out.allDay) { out.from = out.to = null; }
  // ends past midnight: the next day
  out.endDay = out.day == null ? null : out.from && out.to && out.to <= out.from ? plusDays(out.day, 1) : out.day;
  return out;
}
