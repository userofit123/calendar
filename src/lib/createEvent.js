import { markRaw, shallowRef } from "vue";
import { call, noAnswer, session } from "../core/server.js";
import { toast } from "../stores/notes.js";
import { addDays, fromKey } from "./calendar.js";

// A change of an event, sent to its calendar. (twice: saved, but a move or split that failed before may have left a copy)
export async function sendChange(body) {
  const r = await call("calendar/event", { method: "PUT", body });
  if (r.twice) toast("The event may be there twice", { message: "This change is saved, but an earlier try may have left a copy. If you see two, delete the one you don't want.", level: "warn", life: 15_000 });
  return r;
}

// Adding a new event so that trying again never makes it twice. When the server didn't answer, the event may be in the
// calendar all the same: the next try looks for it first, by the UID every try sends, and if it's there, gives it what
// the form says by now. (A server from before that names it itself: then it isn't found, and is added again.)
// One of these per event: const add = eventMaker(), then add(body) for each try. Asked again while a try is on its way,
// or after it worked, it answers with that one.
export function eventMaker() {
  const uid = `${crypto.randomUUID()}@calendar-app`;
  let sent = []; // what the tries that got no clear answer asked for: any of them may be what's there
  let made = null; // the try on its way, or the one that worked
  return (body) => (made ??= add(body).catch((e) => { made = null; throw e; }));
  async function add(body) {
    for (const b of sent) {
      const there = await find(b, uid);
      if (!there) continue;
      if (sent.length > 1 || JSON.stringify(b) !== JSON.stringify(body)) {
        // (changed on another device since: that isn't written over)
        if (!sent.some((x) => says(there, x))) throw Object.assign(new Error("it changed"), { status: 409, data: { error: "changed", tried: true } });
        sent = [...sent, body];
        await sendChange({ ...body, src: b.src, ...(body.src !== b.src ? { to: body.src } : {}),
          ref: there.ref, uid: there.uid, rid: there.rid, scope: "all" });
      }
      return { uid: there.uid };
    }
    const before = sent;
    sent = [...sent, body];
    try { return await call("calendar/event", { method: "POST", body: { ...body, uid } }); }
    catch (e) { if (!noAnswer(e) && e.status !== 409) sent = before; throw e; } // (409: an earlier try got there after all)
  }
}

// A form closed before it was saved (EventPanel.vue): nothing is asked, a pop-up says so and opens it again as it was.
// unfinished: the form to open, waiting for the calendar to take it (CalendarApp.vue).
// draft: { mode, ev, f... }, all the form needs. e, why: it was closed while being saved, and that failed.
export const unfinished = shallowRef(null);
let drafts = 0;
export function notSaved(draft, e, why) {
  const name = draft.f.title.trim(), d = markRaw({ ...draft, id: ++drafts });
  const what = draft.mode === "new" ? "The event" : "The changes";
  toast(e && noAnswer(e) ? `${what} may not be saved` : `${what} ${draft.mode === "new" ? "wasn't" : "weren't"} saved`, {
    message: [name && `“${name}”`, why].filter(Boolean).join(": ") || undefined, level: e ? "warn" : "info",
    life: session.status === "out" ? 10 * 60_000 : 30_000, // (the sign-in ended meanwhile: it waits for the person to sign in again)
    action: { label: "Open again", run: () => (unfinished.value = d) } });
}

// Whether an event is as a try asked for it: everything the form sends.
const text = (v) => String(v ?? "").trim(), asked = (l) => (l ?? []).map((g) => `${text(g.email).toLowerCase()} ${g.status ?? "needs-action"}`).sort().join();
const says = (e, b) => ["title", "where", "notes", "url"].every((k) => text(e[k]) === text(b[k])) && !!e.allDay === !!b.allDay
  && (b.allDay ? e.day === b.day && e.endDay === b.endDay : e.at === b.at && e.end === b.end && (e.zone ? e.zone === (b.zone || b.tz) : !b.zone || b.zone === "UTC"))
  && (e.repeat?.kind ?? "none") === (b.repeat ?? "none") && (e.repeat?.every ?? 1) === 1 && text(e.ownColor).toLowerCase() === text(b.color).toLowerCase()
  && asked(e.guests) === asked(b.guests) && JSON.stringify(e.alarms ?? null) === JSON.stringify(b.alarms ? [...new Set(b.alarms)].sort((x, y) => x - y) : null);
// The event a try asked for, as its calendar has it now, or null. Throws when that calendar can't be read: then it
// isn't known either, and nothing is added. (only: that calendar, also while it is switched off in the side panel)
async function find(b, uid) {
  const from = b.allDay ? fromKey(b.day) : b.at, tz = encodeURIComponent(b.tz ?? "");
  const r = await call(`calendar/events?from=${addDays(from, -1)}&to=${addDays(from, 2)}&tz=${tz}&only=${encodeURIComponent(b.src)}&now&wait=9000`);
  if (r.pending?.includes(b.src) || r.failed?.some((f) => f.id === b.src)) throw Object.assign(new Error("not known"), { data: { error: "timeout" } });
  return (r.events ?? []).find((e) => e.src === b.src && e.ref && e.uid === uid) ?? null;
}
