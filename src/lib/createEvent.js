import { markRaw, shallowRef } from "vue";
import { call, noAnswer } from "../core/server.js";
import { toast } from "../stores/notes.js";
import { addDays, fromKey } from "./calendar.js";

// Adding a new event so that trying again never makes it twice. When the server didn't answer, the event may be in the
// calendar all the same: the next try looks for it first, by the UID every try sends, and if it's there, gives it what
// the form says by now. (A server from before that names it itself: then it isn't found, and is added again.)
// One of these per event: const add = eventMaker(), then add(body) for each try. Asked again while a try is on its way,
// or after it worked, it answers with that one.
export function eventMaker() {
  const uid = `${crypto.randomUUID()}@calendar-app`;
  let sent = null; // what the last try asked for, when nobody knows whether it worked
  let made = null; // the try on its way, or the one that worked
  return (body) => (made ??= add(body).catch((e) => { made = null; throw e; }));
  async function add(body) {
    if (sent) {
      const there = await find(sent, uid);
      if (there) {
        if (JSON.stringify(sent) !== JSON.stringify(body)) {
          await call("calendar/event", { method: "PUT", body: { ...body, src: sent.src, ...(body.src !== sent.src ? { to: body.src } : {}),
            ref: there.ref, uid: there.uid, rid: there.rid, scope: "all" } });
        }
        sent = null;
        return { uid: there.uid };
      }
    }
    sent = body;
    try { const r = await call("calendar/event", { method: "POST", body: { ...body, uid } }); sent = null; return r; }
    catch (e) { if (!noAnswer(e) && e.status !== 409) sent = null; throw e; } // (409: an earlier try got there after all)
  }
}

// A form closed before it was saved (EventPanel.vue): nothing is asked, a pop-up says so and opens it again as it was.
// unfinished: the form to open, waiting for the calendar to take it (CalendarApp.vue).
// draft: { mode, ev, f... }, all the form needs. e, why: it was closed while being saved, and that failed.
export const unfinished = shallowRef(null);
let drafts = 0;
export function notSaved(draft, e, why) {
  const name = draft.f.title.trim(), d = markRaw({ ...draft, id: ++drafts });
  toast(e && noAnswer(e) ? "The event may not be saved" : draft.mode === "new" ? "The event wasn't saved" : "The changes weren't saved", {
    message: [name && `“${name}”`, why].filter(Boolean).join(": ") || undefined, level: e ? "warn" : "info", life: 30_000,
    action: { label: "Open again", run: () => (unfinished.value = d) } });
}

// The event a try asked for, as its calendar has it now, or null. Throws when that calendar can't be read: then it
// isn't known either, and nothing is added.
async function find(b, uid) {
  const from = b.allDay ? fromKey(b.day) : b.at, tz = encodeURIComponent(b.tz ?? "");
  const r = await call(`calendar/events?from=${addDays(from, -1)}&to=${addDays(from, 2)}&tz=${tz}&now&wait=9000`);
  if (r.pending?.includes(b.src) || r.failed?.some((f) => f.id === b.src)) throw Object.assign(new Error("not known"), { data: { error: "timeout" } });
  return (r.events ?? []).find((e) => e.src === b.src && e.ref && e.uid === uid) ?? null;
}
