// A time typed into a time field, read as "HH:MM", or null when it isn't one or could be read two ways.
// It takes what the field shows in the language the app runs in ("9:30 PM", "21:30", "오후 9:30", "٩:٣٠ م") and what
// people type: "930", "9:30", "9.30", "9h30", "9 30", "9:30pm", "4.15 p.m.". The hours and the minutes are one or two
// digits, then two digits, either run together or apart with one ":", ".", "h" (any case, spaces around it allowed: "9 h 30", "9H30") or space; anything else between them
// ("10.5", "2.3": half past, or five past?) is not read, so the field goes back to the time it held instead of saving
// a time nobody meant. The word for morning or afternoon may come before the time or after it, in any case, with or
// without dots and spaces ("PM", "p.m.", "p. m."), as the language writes it or as "am"/"pm".
const pad = (n) => String(n).padStart(2, "0");
// a word without case, dots, spaces or the marks that keep right-to-left text in order
const flat = (x) => x.toLowerCase().replace(/[\s.‎‏؜]/g, "");
const langs = new Map();
// the language's own digits, as 0-9, and its words for morning and afternoon, flattened
function lang(locale) {
  const key = String(locale);
  if (!langs.has(key)) {
    const digits = new Intl.NumberFormat(locale, { useGrouping: false }).format(1234567890);
    const word = (h) => flat(new Intl.DateTimeFormat(locale, { hour: "numeric", hour12: true }).formatToParts(new Date(2000, 0, 1, h)).find((p) => p.type === "dayPeriod")?.value ?? "");
    langs.set(key, { digits: [...digits], am: word(9), pm: word(21) });
  }
  return langs.get(key);
}

export function readTime(text, locale = []) {
  const { digits, am: AM, pm: PM } = lang(locale);
  // its own digits as 0-9 ("1234567890" in its digits: the place of each is its value, 0 last)
  const s = [...String(text ?? "")].map((c) => { const i = digits.indexOf(c); return i < 0 || /\d/.test(c) ? c : String((i + 1) % 10); }).join("").trim().toLowerCase();
  const m = /^(\D*?)(\d{1,2})(?:(?:\s*[:.h]\s*|\s)?(\d{2}))?(\D*)$/.exec(s);
  if (!m) return null;
  const word = flat(m[1] + m[4]);
  const pm = word === PM || /^p(m)?$/.test(word), am = !pm && (word === AM || /^a(m)?$/.test(word));
  if (word && !am && !pm) return null;
  let h = +m[2];
  const min = +(m[3] ?? 0);
  if (min > 59 || h > 23 || ((am || pm) && (h > 12 || h === 0))) return null;
  if (pm && h < 12) h += 12;
  if (am && h === 12) h = 0;
  return `${pad(h)}:${pad(min)}`;
}
