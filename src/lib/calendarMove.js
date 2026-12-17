import { call } from "../core/server.js";
import { addDays, dayKey, fromKey, span, startOfDay } from "./calendar.js";

// Moving an event to another day by dragging it. What can move: an event on a calendar the app writes to (one time of
// a repeating one: just that time).
export function canShift(ev, sources) {
  const src = sources?.find((s) => s.id === ev?.src);
  if (!src) return false;
  return !!src.writable && !!ev.ref;
}
// The days an event would cover moved by `days` (for the drop zone).
export function shiftedDays(ev, days) {
  const { s, e } = span(ev), out = [];
  for (let d = addDays(startOfDay(s), days), end = Math.max(e, s + 1); d < addDays(startOfDay(end - 1), days + 1); d = addDays(d, 1)) out.push(d);
  return out;
}
const WHY = { changed: "It was changed somewhere else. Open it and try again.", login: "The calendar server refused the password.", "not-found": "It isn't there any more." };
// Moves it on screen at once; if the server says no, it goes back and the error is thrown ({ message }).
export async function shiftEvent(ev, days, sources) {
  const was = { at: ev.at, end: ev.end, day: ev.day, endDay: ev.endDay };
  const by = (t) => addDays(t, days); // on the clock: 10:00 stays 10:00 across a clock change
  Object.assign(ev, { at: by(ev.at), end: by(ev.end) }, ev.day ? { day: dayKey(by(fromKey(ev.day))), endDay: dayKey(by(fromKey(ev.endDay))) } : {});
  try {
    const when = ev.allDay ? { allDay: true, day: ev.day, endDay: ev.endDay } : { allDay: false, at: ev.at, end: ev.end };
    await call("calendar/event", { method: "PUT", body: { src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: ev.rep ? "one" : "all", repeat: "keep",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", ...when } });
  } catch (err) {
    Object.assign(ev, was);
    throw Object.assign(new Error(WHY[err.data?.error] ?? "The calendar server isn't answering."));
  }
}
