import { addDays, dayKey, fromKey } from "./calendar.js";

// The event form's own rules (EventPanel.vue), apart from the page: the end follows the start, and quick add leaves
// alone what the person changed. A form holds its times as they're typed: day and endDay "2026-12-24", from and to "09:30".

const DAY = 1440;
const mins = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
const hm = (n) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
// whole days between two days (rounded: a day the clocks change isn't 24 hours long)
const daysTo = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400_000);
const later = (day, n) => dayKey(addDays(fromKey(day), n));

// The form's times once it starts at `start` ({ day?, from? }): the end moves along, so the event stays as long as it
// was, over midnight too. Counted on the clock, so 10 to 11 is still an hour on a day the clocks change.
// An end that was before the start has no length to keep: it stays, only never on a day before the new one.
export function movedTo(x, start) {
  const day = start.day ?? x.day, from = start.from ?? x.from, days = daysTo(x.day, x.endDay);
  if (x.allDay) return { day, from, endDay: later(day, Math.max(0, days)), to: x.to };
  const long = days * DAY + mins(x.to) - mins(x.from);
  if (long < 0) return { day, from, endDay: x.endDay < day ? day : x.endDay, to: x.to };
  const end = mins(from) + long;
  return { day, from, endDay: later(day, Math.floor(end / DAY)), to: hm(end % DAY) };
}

// ---- What the person set, and what the form filled in by itself ----
const FILLED = ["title", "src", "where", "notes", "allDay", "day", "endDay", "from", "to"];
// One of these per form. base: the form as it opened. auto: what the form last put in by itself; a field that differs
// from it was changed by hand, and is remembered in `hand`.
export const formHand = (f) => ({ base: { ...f }, auto: { ...f }, hand: new Set() });
function look(f, h) {
  for (const k of FILLED) if (f[k] !== h.auto[k]) h.hand.add(k);
  if (!f.title.trim()) h.hand.delete("title"); // (a name that was emptied may be filled again: there has to be one)
}

// The person gives the event another start ({ day } or { from }).
export function setStart(f, h, start) {
  look(f, h);
  Object.assign(f, movedTo(f, start));
  h.auto = { ...f };
  for (const k of Object.keys(start)) h.hand.add(k);
}

// Quick add: what a sentence says (quickAdd.js) into the form. What it doesn't say is as the form opened, and what was
// changed by hand stays.
export function fillForm(f, h, r) {
  look(f, h);
  const b = h.base, own = (k) => h.hand.has(k), said = r.day == null ? {} : { day: dayKey(r.day) };
  // when the sentence puts it: with its own times, on its own days, or on its day at the form's times
  const when = r.from ? { ...said, endDay: dayKey(r.endDay), from: r.from, to: r.to }
    : r.allDay && r.day != null ? { ...said, endDay: dayKey(r.endDay), from: b.from, to: b.to }
    : movedTo(b, said);
  const allDay = own("allDay") ? f.allDay : r.allDay || b.allDay;
  // a start set by hand takes the sentence's length along; an end set by hand stays
  const at = movedTo({ ...when, allDay }, { day: own("day") ? f.day : when.day, from: own("from") ? f.from : when.from });
  const fill = {
    title: r.title || b.title, src: r.cal ?? b.src, where: r.where ?? b.where, allDay,
    // (who it's with, what it's for, what to do before: a line each, over what the form had)
    notes: r.notes ? `${r.notes}${b.notes ? `\n${b.notes}` : ""}` : b.notes,
    // (only the end's time set by hand: its day is as many days on as the sentence says)
    ...at, endDay: own("to") ? later(at.day, daysTo(when.day, when.endDay)) : at.endDay,
  };
  for (const k of FILLED) if (!own(k)) f[k] = fill[k];
  h.auto = { ...f };
}
