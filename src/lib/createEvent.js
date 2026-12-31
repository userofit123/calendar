import { call, noAnswer } from "../core/server.js";
import { addDays, fromKey } from "./calendar.js";

// Adding a new event so that trying again never makes it twice. When the server didn't answer, the event may be in the
// calendar all the same: the next try looks for it first, and if it's there, gives it what the form says by now.
// One of these per event: const add = eventMaker(), then add(body) for each try.
export function eventMaker() {
  let sent = null; // what the last try asked for, when nobody knows whether it worked
  return async function add(body) {
    if (sent) {
      const there = await find(sent);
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
    try { const r = await call("calendar/event", { method: "POST", body }); sent = null; return r; }
    catch (e) { if (!noAnswer(e)) sent = null; throw e; }
  };
}

// The event a try asked for, as its calendar has it now, or null. Throws when that calendar can't be read: then it
// isn't known either, and nothing is added.
async function find(b) {
  const from = b.allDay ? fromKey(b.day) : b.at, tz = encodeURIComponent(b.tz ?? "");
  const r = await call(`calendar/events?from=${addDays(from, -1)}&to=${addDays(from, 2)}&tz=${tz}&now&wait=9000`);
  if (r.pending?.includes(b.src) || r.failed?.some((f) => f.id === b.src)) throw Object.assign(new Error("not known"), { data: { error: "timeout" } });
  return (r.events ?? []).find((e) => e.src === b.src && e.ref && (e.title ?? "").trim() === (b.title ?? "").trim()
    && (b.allDay ? e.allDay && e.day === b.day && e.endDay === b.endDay : !e.allDay && e.at === b.at && e.end === b.end)) ?? null;
}
