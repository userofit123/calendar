import { pickCal } from "../../core/defaultCal.js";
import { whyNot } from "../../core/server.js";
import { isLong, sameDay, span, timeOf } from "../../lib/calendar.js";
import { calledNow, canShift, placeOf, shiftEvent } from "../../lib/calendarMove.js";
import { newest, sendChange } from "../../lib/changeEvent.js";
import { eventMaker } from "../../lib/createEvent.js";
import { dismissToast, toast } from "../../stores/notes.js";

// What dragging an event does once it is let go: another time, another day, or a block of time for a Priore task, saved,
// with Undo. The dragging itself is the views' (WeekView.vue, MonthGrid.vue). cal: what useEvents gives.
export function useEventMoves(cal) {
  const { events, sources, shownSources, writable, load, changed } = cal;
  // may it be dragged to another time: on a calendar the app writes to, and inside one day
  function canMove(ev) {
    const src = shownSources.value.find((x) => x.id === ev.src), { s, e } = span(ev);
    return !!src?.writable && !!ev.ref && !isLong(ev) && sameDay(s, Math.max(s, e - 1));
  }
  // moved on screen first, then saved. at, end: where it goes
  async function putTimes(ev, at2, end2) {
    const shown = { ...ev };
    ev.at = at2; ev.end = end2;
    const r = await sendChange({ src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid, scope: ev.rep ? "one" : "all", repeat: "keep",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", allDay: false, at: at2, end: end2 }, shown, true);
    calledNow(ev, r.ev);
  }
  // It is moved on screen at once, with Undo; if the server says no, it goes back and says why. onlyEnd: its end was dragged.
  async function retime(ev, at2, end2, onlyEnd) {
    const was = { at: ev.at, end: ev.end };
    noNote();
    try {
      await putTimes(ev, at2, end2);
      changed();
      const when = `${timeOf(new Date(at2))} – ${timeOf(new Date(end2))}${sameDay(at2, was.at) ? "" : `, ${new Date(at2).toLocaleDateString(undefined, { weekday: "long" })}`}`;
      movedNote(`${onlyEnd ? "Changed" : "Moved"} “${ev.title || "(No title)"}”`, when, undoOf(ev, (now) => undoTimes(now, was)));
    } catch (err) {
      Object.assign(ev, was);
      load(); // (with no answer it may have moved all the same: the calendar shows what is there)
      const why = { changed: "It was changed somewhere else. Open it and try again.", login: "The calendar server refused the password.", repeats: "It repeats. Move it in your calendar app for now." }[err.data?.error];
      toast("Couldn't move it", { message: why ?? whyNot(err), level: "warn" });
    }
  }
  // one note for the last move, with its Undo (a new move takes its place)
  let moveNote = null;
  function noNote() { if (moveNote) dismissToast(moveNote); moveNote = null; }
  function movedNote(title, message, undo) {
    noNote();
    moveNote = toast(title, { message, life: 8000, action: { label: "Undo", run: () => { moveNote = null; undo(); } } });
  }
  // Undo puts it back from where this move left it. Moved again since, here or on another device: it stays there.
  function undoOf(ev, back) {
    const left = placeOf(ev);
    return () => {
      const now = newest(events.value, ev);
      if (placeOf(now) === left) return back(now);
      toast("Couldn't put it back", { message: "It was moved again since.", level: "warn" });
    };
  }
  async function undoTimes(now, was) {
    const then = { at: now.at, end: now.end };
    try { await putTimes(now, was.at, was.end); changed(); }
    catch (err) { Object.assign(now, then); load(); toast("Couldn't put it back", { message: err.data?.error === "changed" ? "It was changed somewhere else." : whyNot(err), level: "warn" }); }
  }

  // to another day (whole-day events and Priore tasks, or any event in the month)
  const movable = (ev) => canShift(ev, sources.value);
  async function shift(ev, days, undoing = false) {
    noNote();
    try {
      await shiftEvent(ev, days, sources.value); changed();
      if (!undoing) movedNote(`Moved “${ev.title || "(No title)"}”`, `To ${new Date(span(ev).s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${ev.task ? " (its due date)" : ""}.`,
        undoOf(ev, (now) => shift(now, -days, true)));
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
