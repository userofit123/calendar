import { nextTick, ref, watch } from "vue";
import { ask } from "../../core/ask.js";
import { pickCal } from "../../core/defaultCal.js";
import { giveFocus } from "../../core/focus.js";
import { incoming, understand } from "../../core/incoming.js";
import { call, whyNot } from "../../core/server.js";
import { addDays, dayKey, noPlaceText, sameDay, startOfDay } from "../../lib/calendar.js";
import { unfinished } from "../../lib/createEvent.js";
import { unread } from "../../lib/reading.js";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { notes, toast } from "../../stores/notes.js";

// What the event panel (EventPanel.vue) shows: an event, a form to change one, or a new one (from a button, a time picked,
// a copy, another app); and what happens as it closes.
// cal: what useEvents gives; at: the day the view is around; root: the whole calendar (for the keyboard's focus);
// sideOpen: the calendars lie over the view; manage(): opens Settings on its calendars.
export function useEventPanel({ cal, at, root, sideOpen, manage }) {
  const { events, sources, writable, failed, pending, reload, changed, forget, latest } = cal;
  const panel = ref(null); // { mode: "show" | "edit" | "new", ev, draft? }
  // a form closed before it was saved, asked for again (its pop-up: lib/createEvent.js), once the calendars are known
  watch(() => [unfinished.value, !!sources.value], ([draft, ready]) => {
    if (!draft || !ready) return;
    unfinished.value = null;
    sideOpen.value = false; // (on a narrow window the calendars lie over the form)
    panel.value = { mode: draft.mode, ev: draft.ev, draft };
  }, { immediate: true });
  // Every event opens in the side panel (a Priore task shows there in full, and can be changed there).
  function openEvent(e) { panel.value = { mode: "show", ev: e }; }
  const panelEl = ref(null);
  // what had the focus when the panel opened: it goes back there when it closes (done)
  let opener = null;
  watch(() => !!panel.value, (open) => { if (open) opener = document.activeElement; }, { flush: "sync" });
  // On a phone the panel is a sheet from the bottom: a drag down closes it (only while it sits as a sheet)
  const sheetEl = () => (panelEl.value?.$el && getComputedStyle(panelEl.value.$el).position === "absolute" ? panelEl.value.$el : null);
  const sheet = useSheetSwipe(sheetEl, () => done(false));
  // With only calendars that can't be written to, a short note says so (once while it shows) and offers to add one.
  let readOnlyNote = null;
  // d: the day; from and to: minutes after its midnight (a time picked or dragged in the week), else the next hour.
  function newEvent(d = at.value, from = null, to = null) {
    if (!writable.value.length) {
      if (!notes.toasts.some((t) => t.id === readOnlyNote)) {
        const { title, message } = noPlaceText(sources.value);
        readOnlyNote = toast(title, { message, action: { label: "Add calendar", run: manage } });
      }
      return;
    }
    const base = new Date(startOfDay(d));
    const m = from ?? (sameDay(d, Date.now()) ? Math.min(new Date().getHours() + 1, 23) : 9) * 60;
    const t = (min) => new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, min).getTime(); // on the clock, so a day the clocks change keeps its times
    panel.value = { mode: "new", ev: { src: pickCal(writable.value).id, title: "", allDay: false, at: t(m), end: t(to ?? m + 60), day: dayKey(base), endDay: dayKey(addDays(base.getTime(), 1)) } };
  }
  // Opened from elsewhere (core/incoming.js): an event to add (an .ics file, another app's "Add to calendar"), a file of
  // several, or a calendar to subscribe to. Acted on once the calendars are known.
  watch(() => [incoming.queue.length, !!sources.value], () => {
    if (!sources.value || !incoming.queue.length) return;
    for (const x of incoming.queue.splice(0)) takeIncoming(understand(x));
  }, { immediate: true });
  async function takeIncoming(w) {
    if (!w) return toast("Couldn't open that", { message: "It isn't an event or a calendar Calendar can read.", level: "warn" });
    if (w.kind === "link") { incoming.link = w.url; return manage(); }
    const into = pickCal(writable.value);
    if (!into) return newEvent(); // (says to add a calendar that can be written to)
    if (w.kind === "many") {
      if (!(await (w.count === 1 ? ask("Add this event?", `It goes into ${into.name}. If it's already there, it's left as it is.`, "Add it", { danger: false })
        : ask(`Add ${w.count} events?`, `They go into ${into.name}. Events already there are left as they are.`, "Add them", { danger: false })))) return;
      try { const r = await call("calendar/import", { method: "POST", body: { src: into.id, ics: w.ics } }); toast(`${r.added} ${r.added === 1 ? "event" : "events"} added`, { message: `To ${into.name}.` }); changed(); }
      catch (e) { toast("Couldn't add them", { message: whyNot(e), level: "warn" }); }
      return;
    }
    const e = w.ev;
    if (Number.isFinite(e.at)) at.value = startOfDay(e.at);
    newEvent(Number.isFinite(e.at) ? e.at : at.value);
    const ev = panel.value?.ev;
    if (!ev) return;
    const s0 = Number.isFinite(e.at) ? e.at : ev.at, s1 = Number.isFinite(e.end) && e.end > s0 ? e.end : s0 + (e.allDay ? 86_400_000 : 3_600_000);
    Object.assign(ev, { title: e.title ?? "", where: e.where ?? "", notes: e.notes ?? "", allDay: !!e.allDay, at: s0, end: s1,
      day: e.day ?? dayKey(new Date(startOfDay(s0))), endDay: e.endDay ?? dayKey(new Date(e.allDay ? startOfDay(s1) : addDays(startOfDay(s0), 1))) });
  }
  // "Make a copy": a new event with what this one says, on the same calendar when it can be written to.
  function copyEvent(ev) {
    if (!writable.value.length) return newEvent();
    const src = writable.value.some((s) => s.id === ev.src) ? ev.src : writable.value[0].id;
    panel.value = { mode: "new", ev: { src, title: ev.title ?? "", where: ev.where ?? "", notes: ev.notes ?? "", allDay: !!ev.allDay, at: ev.at, end: ev.end, day: ev.day, endDay: ev.endDay,
      ...(ev.cut ? { cut: ev.cut, copy: { src: ev.src, ref: ev.ref, uid: ev.uid, rid: ev.rid } } : {}) } }; // (texts too long to be here whole: the server copies them)
  }
  // made: a new event's { uid, at }: the calendar goes to its day and opens it, so you see where it landed. A changed
  // event's ({ kept: true, ev, src }) stays open, as it is now (R: Save closed it): shown at once from the form, then as
  // the calendar reads it back (the same time of a repeating event: the one nearest where it now starts).
  async function done(saved, made) {
    panel.value = made?.kept && made.ev ? { mode: "show", ev: made.ev } : null;
    if (made?.uid && made.at) {
      at.value = startOfDay(made.at);
      forget();
      await nextTick();
      reload();
      const shown = panel.value;
      const fits = (x) => x.uid === made.uid && (!made.src || x.src === made.src);
      // (other reads may start meanwhile: going to its day, the change told back by the server; the last one has it)
      for (let i = 0; i < 6 && panel.value === shown && root.value;) {
        const last = latest(), read = await last;
        if (latest() !== last) continue;
        // its calendar not read since the change: what there is, is the event from before it. The one from the form stays
        if (made.kept && (read !== true || unread([{ pending: pending.value, failed: failed.value }]).has(made.src))) { await new Promise((r) => setTimeout(r, 400)); continue; }
        const e = events.value.filter(fits).sort((a, b) => Math.abs(a.at - made.at) - Math.abs(b.at - made.at))[0];
        if (e) { if (panel.value === shown) panel.value = { mode: "show", ev: e }; return; }
        i++;
        await new Promise((r) => setTimeout(r, 400));
        if (latest() === last) reload();
      }
    } else if (saved) { changed(); }
    // (closing, the panel is still there for a moment, with the focus in it)
    nextTick(() => {
      const at = document.activeElement, open = !!panel.value;
      if (!root.value?.contains(at) || (!open && at.closest(".cal-panel"))) giveFocus(open ? null : opener, root.value);
    });
  }

  return { panel, panelEl, sheet, openEvent, newEvent, copyEvent, done };
}
