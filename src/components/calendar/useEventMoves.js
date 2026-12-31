import { pickCal } from "../../core/defaultCal.js";
import { call, whyNot } from "../../core/server.js";
import { doneParam } from "../../core/viewPrefs.js";
import { addDays, isLong, sameDay, span, startOfDay, timeOf } from "../../lib/calendar.js";
import { canShift, shiftEvent } from "../../lib/calendarMove.js";
import { eventMaker, sendChange } from "../../lib/createEvent.js";
import { dismissToast, toast } from "../../stores/notes.js";

// What dragging an event does once it is let go: another time, another day, or a block of time for a Priore task, saved,
// with Undo. The dragging itself is the views' (WeekView.vue, MonthGrid.vue). cal: what useEvents gives.
export function useEventMoves(cal) {
  const { sources, shownSources, writable, load, changed } = cal;
  // may it be dragged to another time: on a calendar the app writes to, and inside one day
  function canMove(ev) {
    const src = shownSources.value.find((x) => x.id === ev.src), { s, e } = span(ev);
    return !!src?.writable && !!ev.ref && !isLong(ev) && sameDay(s, Math.max(s, e - 1));
  }
  // at, end: where it goes; was: where it was (for Undo)
  async function putTimes(ev, at2, end2) {
    await sendChange({ src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: ev.rep ? "one" : "all", repeat: "keep",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", allDay: false, at: at2, end: end2 });
  }
  // It is moved on screen at once, with Undo; if the server says no, it goes back and says why. onlyEnd: its end was dragged.
  async function retime(ev, at2, end2, onlyEnd) {
    const was = { at: ev.at, end: ev.end };
    ev.at = at2; ev.end = end2;
    try {
      await putTimes(ev, at2, end2);
      changed();
      const when = `${timeOf(new Date(at2))} – ${timeOf(new Date(end2))}${sameDay(at2, was.at) ? "" : `, ${new Date(at2).toLocaleDateString(undefined, { weekday: "long" })}`}`;
      movedNote(`${onlyEnd ? "Changed" : "Moved"} “${ev.title || "(No title)"}”`, when, () => undoTimes(ev, was));
    } catch (err) {
      Object.assign(ev, was);
      load(); // (with no answer it may have moved all the same: the calendar shows what is there)
      const why = { changed: "It was changed somewhere else. Open it and try again.", login: "The calendar server refused the password.", repeats: "It repeats. Move it in your calendar app for now." }[err.data?.error];
      toast("Couldn't move it", { message: why ?? whyNot(err), level: "warn" });
    }
  }
  // the event as the server has it now (a change gives it a new mark, which the next change must name), read for Undo
  async function fresh(ev) {
    const d = startOfDay(span(ev).s), tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
    try {
      // the same event, at the time it was moved to (one time of a repeating one keeps its own mark)
      const list = ((await call(`calendar/events?from=${addDays(d, -1)}&to=${addDays(d, 2)}&tz=${tz}${doneParam()}&now&wait=4000`)).events ?? []).filter((x) => x.uid === ev.uid && x.src === ev.src);
      return list.find((x) => x.at === ev.at) ?? (list.length === 1 ? list[0] : ev);
    } catch { return ev; }
  }
  // one note for the last move, with its Undo (a new move takes its place)
  let moveNote = null;
  function movedNote(title, message, undo) {
    if (moveNote) dismissToast(moveNote);
    moveNote = toast(title, { message, life: 8000, action: { label: "Undo", run: () => { moveNote = null; undo(); } } });
  }
  async function undoTimes(ev, was) {
    const now = await fresh(ev);
    try { await putTimes(now, was.at, was.end); Object.assign(now, was); changed(); }
    catch (err) { toast("Couldn't put it back", { message: err.data?.error === "changed" ? "It was changed somewhere else." : whyNot(err), level: "warn" }); }
  }

  // to another day (whole-day events and Priore tasks, or any event in the month)
  const movable = (ev) => canShift(ev, sources.value);
  async function shift(ev, days, undoing = false) {
    try {
      await shiftEvent(ev, days, sources.value); changed();
      if (!undoing) movedNote(`Moved “${ev.title || "(No title)"}”`, `To ${new Date(span(ev).s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${ev.task ? " (its due date)" : ""}.`,
        async () => shift(ev.task ? ev : await fresh(ev), -days, true));
    }
    catch (err) { load(); toast("Couldn't move it", { message: err.message, level: "warn" }); }
  }
  // The day planner: a Priore task dropped on the hours gets an hour of time in your calendar for it (in the calendar
  // new events go to), named as the task, with its link in the notes. Priore keeps only a due day, so the task itself
  // stays as it is.
  async function planTask(ev, day, minute) {
    const into = pickCal(writable.value);
    if (!into) return;
    const b = new Date(day), t = (m) => new Date(b.getFullYear(), b.getMonth(), b.getDate(), 0, m).getTime();
    const add = eventMaker(), body = { src: into.id, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "Task",
      where: "", notes: ev.link ? `Priore task: ${ev.link}` : "Priore task", allDay: false, repeat: "none", at: t(minute), end: t(minute + 60) };
    const plan = async () => {
      try {
        await add(body);
        changed();
        toast(`Planned “${ev.title ?? "Task"}”`, { message: `${timeOf(new Date(t(minute)))} on ${new Date(day).toLocaleDateString(undefined, { weekday: "long" })}, in ${into.name}.` });
      } catch (e) {
        load();
        toast("Couldn't plan it", { message: whyNot(e), level: "warn", life: 8000, action: { label: "Try again", run: plan } });
      }
    };
    await plan();
  }

  return { canMove, movable, retime, shift, planTask };
}
