import { whyNot } from "../core/server.js";
import { addDays, dayKey, fromKey, span, startOfDay } from "./calendar.js";
import { sendChange } from "./changeEvent.js";
import { changeTask } from "./priore.js";
import { whileSaving } from "./reading.js";

// Moving an event to another day by dragging it. What can move: an event on a calendar the app writes to, and a Priore
// task (its due date, as its panel changes it). (One time of
// a repeating one: just that time).
export function canShift(ev, sources) {
  const src = sources?.find((s) => s.id === ev?.src);
  if (!src) return false;
  if (prioreId(ev, src)) return true; // a Priore task: its due date moves (as in its panel)
  return !!src.writable && !!ev.ref;
}
// a Priore task's own id, when it is one
const prioreId = (ev, src) => (ev?.task && src?.kind === "focus" ? /^focus-(.+)$/.exec(ev.uid ?? "")?.[1] ?? null : null);
// The days an event would cover moved by `days` (for the drop zone).
export function shiftedDays(ev, days) {
  const { s, e } = span(ev), out = [];
  for (let d = addDays(startOfDay(s), days), end = Math.max(e, s + 1); d < addDays(startOfDay(end - 1), days + 1); d = addDays(d, 1)) out.push(d);
  return out;
}
// Where an event stands, and whether it still does. (a whole day is the same day wherever it was read)
export const placeOf = (ev) => (ev.allDay ? `${ev.day} ${ev.endDay}` : `${ev.at} ${ev.end}`);
const WHY = { changed: "It was changed somewhere else. Open it and try again.", login: "The calendar server refused the password.", "not-found": "It isn't there any more." };
// (the version its file has now, and what its time is called: a next change must name them)
export const calledNow = (ev, now) => Object.assign(ev, { uid: now.uid, rid: now.rid, ref: now.ref });
// Moves it on screen at once; if the server says no, it goes back and the error is thrown ({ message }).
export async function shiftEvent(ev, days, sources) {
  const was = { at: ev.at, end: ev.end, day: ev.day, endDay: ev.endDay }, shown = { ...ev };
  const by = (t) => addDays(t, days); // on the clock: 10:00 stays 10:00 across a clock change
  Object.assign(ev, { at: by(ev.at), end: by(ev.end) }, ev.day ? { day: dayKey(by(fromKey(ev.day))), endDay: dayKey(by(fromKey(ev.endDay))) } : {});
  const task = prioreId(ev, sources?.find((s) => s.id === ev.src));
  if (task) {
    try {
      const now = { at: ev.at, end: ev.end, day: ev.day, endDay: ev.endDay };
      await whileSaving({ src: ev.src, names: [{ uid: ev.uid }], now, whole: { ...ev } }, () => changeTask({ src: ev.src }, task, { due: startOfDay(span({ ...ev }).s) }), true);
      return;
    }
    catch (err) { Object.assign(ev, was); throw new Error(err.data?.error === "read-only" ? "Priore doesn't let this task's date change." : "Priore isn't answering."); }
  }
  try {
    const when = ev.allDay ? { allDay: true, day: ev.day, endDay: ev.endDay } : { allDay: false, at: ev.at, end: ev.end };
    const r = await sendChange({ src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: ev.rep ? "one" : "all", repeat: "keep",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", ...when }, shown, true);
    calledNow(ev, r.ev);
  } catch (err) {
    Object.assign(ev, was);
    throw Object.assign(new Error(WHY[err.data?.error] ?? whyNot(err)));
  }
}
