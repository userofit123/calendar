import { markRaw, shallowRef, watch } from "vue";
import { call, noAnswer, session } from "../core/server.js";
import { dismissToast, notes, toast } from "../stores/notes.js";
import { addDays, fromKey } from "./calendar.js";
import { justSaved } from "./reading.js";
import { kept } from "./storage.js";

// A change of an event, sent to its calendar. (twice: saved, but a move or split that failed before may have left a copy)
export async function sendChange(body) {
  const r = await call("calendar/event", { method: "PUT", body });
  // (one put in another calendar shows there once that one is read)
  if (!body.to || body.to === body.src) justSaved(body, { title: body.title, where: body.where, notes: body.notes, allDay: body.allDay,
    ...(body.allDay ? { at: fromKey(body.day), end: fromKey(body.endDay), day: body.day, endDay: body.endDay } : { at: body.at, end: body.end, day: undefined, endDay: undefined }),
    ...(body.color ? { color: body.color, ownColor: body.color } : {}) });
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
// unfinished: the form to open, waiting for the calendar to take it (useEventPanel.js).
// draft: { mode, ev, f... }, all the form needs. e, why: it was closed while being saved, and that failed.
export const unfinished = shallowRef(null);
let drafts = 0, offered = [], held = [], heldNote = 0;
const person = () => kept("calendar:user"); // (who used this device last: core/session.js)
export function notSaved(draft, e, why) {
  const it = { draft: markRaw({ ...draft, id: ++drafts }), e, why, who: person() };
  if (signedOut()) hold([it]); else offer(it);
}
function offer({ draft, e, why, who }) {
  const name = draft.f.title.trim(), what = draft.mode === "new" ? "The event" : "The changes";
  const note = toast(e && noAnswer(e) ? `${what} may not be saved` : `${what} ${draft.mode === "new" ? "wasn't" : "weren't"} saved`, {
    message: [name && `“${name}”`, why].filter(Boolean).join(": ") || undefined, level: e ? "warn" : "info", life: 30_000,
    action: { label: "Open again", run: () => (unfinished.value = draft) } });
  offered = [...offered.filter((x) => showing(x.note)), { draft, e, why, who, note }];
}
const showing = (id) => notes.toasts.some((t) => t.id === id);
// The sign-in ended: whoever is at the sign-in screen may be anybody, so no pop-up from before stays, and a form that
// wasn't saved is only said to be there. It is offered again, by name, once the same person has signed in. (Somebody
// else signing in starts the page over, core/session.js; here too, it is for its own person only.)
const signedOut = () => session.status === "out" || session.status === "setup";
function hold(list) {
  held.push(...list.map((x) => (x.e?.status === 401 ? { ...x, e: null, why: "" } : x)));
  if (!showing(heldNote)) heldNote = toast("An event wasn't saved", { message: "Sign in to open it again.", life: 24 * 3600_000 });
}
watch(() => session.status, (now, was) => {
  if (signedOut() && (was === "in" || was === "away")) {
    const open = offered.filter((x) => showing(x.note));
    offered = [];
    for (const t of notes.toasts) dismissToast(t.id);
    if (open.length) hold(open);
  } else if (now === "in" && held.length) {
    const back = held;
    held = [];
    dismissToast(heldNote);
    for (const x of back) if (x.who && x.who === person()) offer(x);
  }
}, { flush: "sync" });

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
