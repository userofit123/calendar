// Quick add: an event typed in plain words, like "dentist tomorrow at 19:00 #family" or "laser tag at Fun Park in
// Springfield, january 1st, 11am, for Sam's birthday". What it finds fills the New event form as you type
// (EventPanel.vue), so you see it before Add.
//
// How a sentence is read:
//  1. Commas (or semicolons) split it into parts; with none, it's one part. Each part is read on its own.
//  2. A later part about something to do around the event ("leave the house at 11:00", "pick up Sam at 4", "remind me …")
//     goes to the notes as it is, its time too.
//  3. From every other part, wherever they are: #calendar, all day, the day, the time, how long.
//       day:  today, tomorrow, (the) day after tomorrow, in 3 days, in 2 weeks, a weekday (fri, next fri), a date
//             (24 dec, dec 24, january 1st, the 1st, 24/12 in your own date order when it can be, 24/12/2027, 2027-12-24); several days ("24-26 dec",
//             "24 dec to 26 dec"), all day when no time is said
//       time: any way it's written, with or without "at": 11am, 12am, 2:30pm, 12:00, 14:20, at 7, noon, midnight;
//             after "at", 7.10 is a time and not a date ("at 24.12" can only be a date);
//             a range (9-11am, from 9 to 10:30, 19:00-20:30; "9am-5" ends at 5 in the afternoon); how long (for 2h, for
//             90 min); from now (in 2 hours, in an hour); a number ending the part right after the day ("monday 9"). The first time said is the event's (a number that can't be one, "room 12", is passed over); a later
//             part with another time goes to the notes.
//  4. What's left of each part is cut at "at" / "@" (a place), "in the" or "in" and a name (a place, or more of it: "at
//     Fun Park in Springfield"), "with" (who: into the notes) and "for" (what it's for: into the notes).
//  5. The first words left are the name. A later part of words only (a name, or a few words) is the place when none
//     was said, else a note.
// A few typing slips are taken: a month, a weekday or "tomorrow" a letter or two off ("janury", "tomorow"), only where
// it's then read as the day (the name keeps your words), and a
// calendar's name ("appointemnt" picks Appointment). Stray commas and full stops don't stay in the name.

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));
const DAYS = DAY_NAMES.map((d) => d.slice(0, 3));
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY = "(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
const CLOCK = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?";

const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const plusDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return dayStart(d.getTime()); };
const pad = (n) => String(n).padStart(2, "0");
const hm = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
// the ends of a part: no stray commas, full stops, dashes or quotes
const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").replace(/^[\s,;:.\-–!?"']+|[\s,;:.\-–!?"']+$/g, "").trim();
const upFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// "7", "30", "pm" → minutes after midnight, or null when it can't be a time
function minutes(h, m, ap) {
  let H = Number(h), M = m ? Number(m) : 0;
  if (!Number.isInteger(H) || M > 59 || H > 24) return null;
  const p = ap?.toLowerCase().replace(/\./g, "");
  if (p) { if (H < 1 || H > 12) return null; if (p === "pm" && H < 12) H += 12; if (p === "am" && H === 12) H = 0; }
  if (H === 24) H = 0;
  return H * 60 + M;
}

// a word within a letter or two of another (typing slips): the edit distance, cut off past `most`
function near(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...row) > most) return false;
    prev = row;
  }
  return prev[b.length] <= most;
}
// a word with a typing slip, put right when it's a month, a weekday or "tomorrow" ("janury": january)
// (not "march" or "april": ordinary words are a letter from them, "match 5", "marsh")
const KNOWN = [...MONTH_NAMES, ...DAY_NAMES, "tomorrow"].filter((k) => k.length >= 6);
// (only a word in small letters, so a name like Frida stays a name; with the first letter right and the last one right,
// left off or followed by a plural's "s", so "sundae" isn't Sunday)
function fixWord(w) {
  const l = w.toLowerCase();
  if (l.length < 5 || KNOWN.includes(l) || w !== l) return w;
  return KNOWN.find((k) => l[0] === k[0] && (l.at(-1) === k.at(-1) || l === `${k}s` || l === k.slice(0, -1)) && near(l, k, l.length >= 8 ? 2 : 1)) ?? w;
}

// "in 2 hours", "in 30 min", "in an hour": from now
const FROM_NOW = /\sin\s(\d{1,3}(?:[.,]\d+)?|an?|half\san)\s?(h|hr|hrs|hours?|min|mins|minutes?)(?!\s(?:before|after|early|earlier|late|of)\b)(?=\s)/i; // ("check in an hour before", "in 5 minutes of fame" aren't)
// several days: two dates with "-" or "to" between ("24 dec to 26 dec", "24/12-26/12"), or two days of one month
// ("24-26 dec", "dec 24 to 26")
const TH = "(?:st|nd|rd|th)?";
const DATE = `(?:(?:the\\s)?\\d{1,2}${TH}\\s(?:of\\s)?${MONTH}(?:\\s\\d{4})?|${MONTH}\\s(?:the\\s)?\\d{1,2}${TH}(?:\\s\\d{4})?|\\d{1,4}(?:\\/\\d{1,2}(?:\\/\\d{1,4})?|\\.\\d{2}(?:\\.\\d{1,4})?|\\.\\d\\.\\d{2,4}|(?<=\\d{4})-\\d{1,2}-\\d{1,2}))`;
const DATES = new RegExp(`\\s(?:(?:on|from)\\s)?(?<a>${DATE}|\\d{1,2}${TH})(?:\\s?[-–]\\s?|\\s(?:to|until|till)\\s)(?<b>${DATE}|\\d{1,2}${TH}(?!\\s?(?:[ap]\\.?m|o'?clock)))(?=\\s)`, "i");
const BARE_DAY = new RegExp(`^\\d{1,2}${TH}$`, "i");

// The date order you write in ("dmy", "mdy" or "ymd"), from how your language writes a date.
export function dateOrder(locale) {
  try {
    const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(2026, 10, 25));
    return parts.filter((p) => ["day", "month", "year"].includes(p.type)).map((p) => p.type[0]).join("");
  } catch { return "dmy"; }
}

// a part about something to do around the event, kept whole in the notes ("leave the house at 11:00")
const ASIDE = /^(?:leave|leaving|head(?:ing)?\s+out|depart|pick(?:ing)?\s+up|drop(?:ping)?\s+off|remind\s+me|bring|be\s+there|arrive|park)\b/i;

// text → { title, day, endDay, from, to, allDay, where, cal, with, notes } (day: a day's start in ms; from/to "HH:MM";
// with: who; notes: for the notes, a line each; each null when not said). now: the time now. calendars: [{ id, name }]
// for #. order: dateOrder().
export function quickAdd(text, { now = Date.now(), calendars = [], order = "dmy" } = {}) {
  const out = { title: "", day: null, endDay: null, from: null, to: null, allDay: false, where: null, cal: null, with: null, notes: null };
  const today = dayStart(now);
  const notes = [], places = [], names = [];
  let lastDay = null; // several days: the last one
  const whole = String(text ?? "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  // (a comma between digits, as in 1,5 hours, doesn't split)
  const parts = whole.split(/\s*;\s*|(?<!\d)\s*,\s*|\s*,\s*(?!\d)/).map((p) => p.trim()).filter(Boolean);

  const range = new RegExp(`\\s(?:from\\s|at\\s|@)?${CLOCK}\\s?(?:-|–|to|until|till)\\s?${CLOCK}(?=\\s)`, "i");
  const one = new RegExp(`\\s(at\\s|@\\s?)?${CLOCK}(?:\\s?o'?clock)?(?=\\s)`, "i");
  // "at 7.10", "at 7.10-8.30": times, though each could be a date (24.12 can't be a time)
  const dotted = (t) => { const m = /^(\d{1,2})\.(\d{2})$/.exec(t ?? ""); return !!m && Number(m[1]) < 24 && minutes(m[1], m[2]) != null; };
  const afterAt = (m) => /(?:\sat|@)$/i.test(m.input.slice(0, m.index));
  const isTime = (m) => !!(m && (m[1] || m[3] || m[4]) && minutes(m[2], m[3], m[4]) != null);

  for (const [i, part] of parts.entries()) {
    if (i > 0 && ASIDE.test(part)) { notes.push(upFirst(tidy(part))); continue; }
    let s = ` ${part.replace(/[.!?]+$/, "")} `; // (a full stop at the end isn't part of "7am.")
    // cut out the first match fn accepts. slips: read with typing slips put right, cut from the words as typed
    const take = (re, fn, slips = false) => {
      const read = slips ? s.replace(/\p{L}+/gu, fixWord) : s;
      // a place in `read` (at a word's end) → the same place in `s`
      const at = (i) => (read === s ? i : s.split(" ").slice(0, read.slice(0, i).split(" ").length).join(" ").length);
      for (const m of read.matchAll(new RegExp(re, `${re.flags}g`))) {
        if (fn(m) === false) continue;
        s = s.slice(0, at(m.index)) + " " + s.slice(at(m.index + m[0].length));
        return true;
      }
      return false;
    };
    // a time already said: a part with another time is about something else (a note), whole
    if (out.from && ([...s.matchAll(new RegExp(one, "gi"))].some(isTime) || FROM_NOW.test(s) || /\s(?:at\s)?(?:noon|midday|midnight)(?=\s)/i.test(s))) { notes.push(upFirst(tidy(part))); continue; }

    // #calendar: the first calendar whose name starts with it, else holds it
    take(/\s#([\p{L}\p{N}_-]+)/u, (m) => {
      if (out.cal) return false;
      const w = norm(m[1]);
      const c = calendars.find((x) => norm(x.name).startsWith(w)) ?? calendars.find((x) => norm(x.name).includes(w));
      if (!c) return false;
      out.cal = c.id;
    });
    if (take(/\s(?:all[\s-]?day)(?=\s)/i, () => {})) out.allDay = true;

    // the day
    let hourNext = false; // a number right after the day, ending the part ("next monday 9"): the hour
    if (out.day == null) {
      const dayWords = [
        [DATES, (m) => (afterAt(m) && dotted(m.groups.a) && (dotted(m.groups.b) || BARE_DAY.test(m.groups.b)) ? null : severalDays(m.groups.a, m.groups.b))],
        [/\s(?:on\s)?(?:the\s)?day\safter\stomorrow(?=\s)/i, () => plusDays(today, 2)],
        [/\s(?:tomorrow|tmrw|tmr|tmw)(?=\s)/i, () => plusDays(today, 1)],
        [/\s(?:today|tonight)(?=\s)/i, () => today],
        // (before the dates: "in 1.5 hours" isn't 1 May)
        [FROM_NOW, (m) => {
          const n = /^half/i.test(m[1]) ? 0.5 : /^a/i.test(m[1]) ? 1 : Number(m[1].replace(",", "."));
          const t = new Date(now + Math.round(/^h/i.test(m[2]) ? n * 60 : n) * 60_000);
          out.from = hm(t.getHours() * 60 + t.getMinutes());
          return dayStart(t.getTime());
        }],
        [/\sin\s(\d{1,3})\s(day|days|week|weeks)(?=\s)/i, (m) => plusDays(today, Number(m[1]) * (/week/i.test(m[2]) ? 7 : 1))],
        [new RegExp(`\\s(?:on\\s)?(next\\s)?${WEEKDAY}(?=\\s)`, "i"), (m) => {
          const want = DAYS.indexOf(m[2].slice(0, 3).toLowerCase()), have = new Date(today).getDay();
          let n = (want - have + 7) % 7;
          if (m[1] && n === 0) n = 7;
          return plusDays(today, n);
        }],
        [new RegExp(`\\s(?:on\\s)?(?:the\\s)?(\\d{1,2})(?:st|nd|rd|th)?\\s(?:of\\s)?${MONTH}(?:\\s(\\d{4}))?(?=\\s)`, "i"), (m) => dateOf(Number(m[1]), m[2], m[3])],
        [new RegExp(`\\s(?:on\\s)?${MONTH}\\s(?:the\\s)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s(\\d{4}))?(?=\\s)`, "i"), (m) => dateOf(Number(m[2]), m[1], m[3])],
        // 24/12, 24.12.2027; with "-" only year first (2027-12-24), as "9-11" is a time
        [/\s(?:on\s)?(\d{1,4})(?:[/.]|(?<=\d{4})-)(\d{1,2})(?:(?:[/.]|(?<=\d{4}-\d{1,2})-)(\d{1,4}))?(?=\s)/, (m) => {
          if (m[3]?.length === 1 && m[1].length !== 4) return null; // "1.2.3" isn't a date; "2027-1-5" is
          if (afterAt(m) && dotted(m[0].trim())) return null;
          const [a, b] = [Number(m[1]), Number(m[2])];
          if (order === "ymd" || m[1].length === 4) { if (!m[3]) return null; return makeDay(Number(m[3]), b, a, true); }
          const [d, mo] = order === "mdy" ? [b, a] : [a, b];
          // (no such month: only a day of the other order is left, "24.12" in a month-first one; what can be a time, 12.24, is one)
          if (mo > 12 && !dotted(m[0].trim()) && (m[3] || !/\.\d\s*$/.test(m[0]))) return makeDay(mo, d, m[3], !!m[3]);
          return makeDay(d, mo, m[3], !!m[3]);
        }],
        // "the 1st": that day of this month, or of the next once it's gone by
        [/\s(?:on\s)?the\s(\d{1,2})(?:st|nd|rd|th)(?=\s)/i, (m) => {
          const t = new Date(today), d = Number(m[1]);
          let x = makeDay(d, t.getMonth() + 1, t.getFullYear(), true);
          if (x == null || x < today) x = makeDay(d, ((t.getMonth() + 1) % 12) + 1, t.getFullYear() + (t.getMonth() === 11 ? 1 : 0), true);
          return x;
        }],
      ];
      for (const [re, fn] of dayWords) {
        const found = take(re, (m) => {
          const d = fn(m);
          if (d == null) return false;
          out.day = d;
          hourNext = re !== DATES && /^\s\d{1,2}\s*$/.test(m.input.slice(m.index + m[0].length));
        }, true);
        if (found) break;
      }

      // one side of several days, read as a date on its own is
      function oneDate(text) {
        for (const [re, fn] of dayWords.slice(1)) {
          const m = ` ${text} `.match(re);
          if (m && m[0].trim() === text) return fn(m);
        }
        return null;
      }
      function severalDays(a, b) {
        const bare = BARE_DAY.test(a) || BARE_DAY.test(b);
        // a day alone takes the other side's month: "24-26 dec", "dec 24-26"
        const month = (t) => t.match(new RegExp(`\\b${MONTH}\\b`, "i"))?.[0];
        if (BARE_DAY.test(a)) { if (!month(b)) return null; a = `${a} ${month(b)}`; }
        if (BARE_DAY.test(b)) { if (!month(a)) return null; b = `${month(a)} ${b}${a.match(/\s\d{4}$/)?.[0] ?? ""}`; }
        let from = oneDate(a), to = oneDate(b);
        if (from == null || to == null) return null;
        const dated = (t) => /\s\d{4}$|\d[/.-]\d+[/.-]\d/.test(t);
        const inYear = (t, y) => new Date(t).setFullYear(y);
        // "29 dec to 3 jan 2027": the first is the year before
        if (dated(b) && !dated(a)) { const y = new Date(to).getFullYear(); from = inYear(from, y); if (from > to) from = inYear(from, y - 1); }
        // a day alone is in the other's year: "24 dec to 2 friends" isn't a year long
        if (bare) to = inYear(to, new Date(from).getFullYear());
        if (to < from) { if (bare || dated(b)) return null; to = inYear(to, new Date(from).getFullYear() + 1); }
        lastDay = to;
        return from;
      }
    }

    // the time: a range, or one time, written any way (11am, 2:30pm, 12:00, 14:20, at 7, noon)
    if (!out.from) {
      take(range, (m) => {
        let b = minutes(m[4], m[5], m[6]);
        // "9-11am": the first takes the second's am/pm when it has none; the other one if it would then start after the
        // end ("11-12pm" is 11:00, "11-2am" 23:00)
        const same = m[3] || !m[6] ? null : minutes(m[1], m[2], m[6]);
        const a = same == null ? minutes(m[1], m[2], m[3]) : same <= b ? same : minutes(m[1], m[2], /^a/i.test(m[6]) ? "pm" : "am");
        if (a == null || b == null || (!m[2] && !m[3] && !m[5] && !m[6] && !/from|at|@/i.test(m[0]))) return false;
        // "9am-5", "from 10 to 2": the end is in the afternoon (not after a 24-hour start, "17 to 9", or "06:00")
        if (!m[6] && Number(m[1]) <= 12 && !m[4].startsWith("0") && b <= a && b < 720 && b + 720 > a) b += 720;
        out.from = hm(a); out.to = hm(b);
      }) || take(one, (m) => {
        // a bare number is a time only after "at" (else "3 tickets" would be 3:00)
        if (!isTime(m)) return false;
        out.from = hm(minutes(m[2], m[3], m[4]));
      }) || take(/\s(?:at\s)?(noon|midday|midnight)(?=\s)/i, (m) => { out.from = /night/i.test(m[1]) ? "00:00" : "12:00"; })
      || (hourNext && take(/\s(\d{1,2})\s*$/, (m) => {
        const t = minutes(m[1]);
        if (t == null) return false;
        out.from = hm(t);
      }));
    }
    take(/\sfor\s(\d+(?:[.,]\d+)?)\s?(h|hr|hrs|hours?|m|min|mins|minutes?)(?=\s)/i, (m) => {
      if (!out.from) return false;
      const n = Number(m[1].replace(",", ".")), len = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
      const [H, M] = out.from.split(":").map(Number);
      out.to = hm(H * 60 + M + len);
    });

    // what's left: cut at "at"/"@", "in", "with", "for"
    const left = s.replace(/\s+/g, " ").trim();
    if (!left) continue;
    const first = [];
    let inPlace = false;
    for (const bit of left.split(/\s+(?=(?:at|@|in|with|for)\s)/i)) {
      const m = bit.match(/^(at|@|in|with|for)\s+(.*)$/i);
      const kw = m?.[1].toLowerCase(), rest = tidy(m?.[2] ?? "");
      if (!m || !rest) { (inPlace ? places : first).push(bit); continue; }
      if (kw === "with") { out.with = out.with ? `${out.with}, ${rest}` : rest; inPlace = false; }
      else if (kw === "for") { notes.push(upFirst(`for ${rest}`)); inPlace = false; }
      else if (kw === "at" || kw === "@") { places.push(rest); inPlace = true; }
      // "in": a place, or more of the one being said ("at Fun Park in Springfield"), when it's "in the …" or "in" and a
      // name; else it's part of the words ("check in")
      else if (inPlace || /^the\s\S/i.test(rest) || /^\p{Lu}/u.test(rest)) { places.push(rest); inPlace = true; }
      else first.push(bit);
    }
    names.push(tidy(first.join(" ")));
  }

  // the first words are the name; a later part of words only is the place, if none was said, else a note
  const words = names.filter(Boolean);
  out.title = tidy((words.shift() ?? "").replace(/^(?:on|at|from)\s+|\s+(?:on|at|from|for|with)$/i, ""));
  // (a place is a name or a few words: "fun park springfield", "Leeds"; one small word, "eggs", is a note)
  for (const w of words) { if (!places.length && (/\s/.test(w) || /^\p{Lu}/u.test(w))) places.push(w); else notes.push(upFirst(w)); }
  out.where = places.length ? places.map(tidy).filter(Boolean).join(", ") || null : null;
  if (out.with) { out.with = tidy(out.with); notes.unshift(`With ${out.with}`); }
  out.notes = notes.length ? notes.join("\n") : null;

  // no #calendar: a word of the name that is a calendar's name picks it ("Hair appointment": Appointment)
  if (!out.cal && calendars.length > 1) {
    const ws = out.title.split(/\s+/).map(norm).filter((w) => w.length > 2);
    const fits = (n, w) => n === w || n === `${w}s` || `${n}s` === w || (w.length >= 6 && near(w, n, w.length >= 9 ? 2 : 1));
    const c = calendars.find((x) => { const n = norm(x.name); return ws.some((w) => fits(n, w)); });
    if (c) out.cal = c.id;
  }
  if (out.from && out.day == null) out.day = today;
  if (out.from && !out.to) { const [H, M] = out.from.split(":").map(Number); out.to = hm(H * 60 + M + 60); }
  if (lastDay != null && !out.from) out.allDay = true;
  if (out.allDay) { out.from = out.to = null; }
  // ends past midnight: the next day
  out.endDay = out.day == null ? null : lastDay != null ? lastDay : out.from && out.to && out.to <= out.from ? plusDays(out.day, 1) : out.day;
  return out;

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
}
