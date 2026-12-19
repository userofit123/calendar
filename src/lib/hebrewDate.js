// A day's Hebrew date, for the month, week and day views (Settings > Appearance > Calendar view): in English
// ("9 Tevet") or in Hebrew letters ("ט׳ טבת"). From the browser's own Hebrew calendar (Intl), so nothing is asked.

const ONES = ["", "א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"], TENS = ["", "י", "כ", "ל"];
// 1-30 in Hebrew numerals: 15 and 16 are written ט״ו and ט״ז; one letter takes a geresh, more a gershayim
export function hebrewNumber(n) {
  let s = n === 15 ? "טו" : n === 16 ? "טז" : TENS[Math.floor(n / 10)] + ONES[n % 10];
  return s.length === 1 ? s + "׳" : s.slice(0, -1) + "״" + s.slice(-1);
}
const en = new Intl.DateTimeFormat("en-u-ca-hebrew", { day: "numeric", month: "short" });
const he = new Intl.DateTimeFormat("he-u-ca-hebrew", { day: "numeric", month: "long" });
// how: "en" or "he"; short: the day alone except on the month's first ("9", or "1 Tevet")
// (kept: each day of the month asks twice per drawing, and the answer never changes)
const known = new Map();
export function hebrewDate(t, how = "en", short = false) {
  const key = `${t}|${how}|${short ? 1 : 0}`;
  let v = known.get(key);
  if (v === undefined) { v = work(t, how, short); if (known.size > 4000) known.clear(); known.set(key, v); }
  return v;
}
function work(t, how, short) {
  try {
    const p = (how === "he" ? he : en).formatToParts(new Date(t));
    const day = Number(p.find((x) => x.type === "day")?.value), month = p.find((x) => x.type === "month")?.value ?? "";
    const d = how === "he" ? hebrewNumber(day) : String(day);
    return short && day !== 1 ? d : `${d} ${month}`;
  } catch { return ""; }
}
