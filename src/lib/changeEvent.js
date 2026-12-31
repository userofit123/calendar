import { call } from "../core/server.js";
import { toast } from "../stores/notes.js";
import { addDays, fromKey, span, startOfDay } from "./calendar.js";
import { sameEvent, whileSaving } from "./reading.js";

// Changing or deleting an event, sent to its calendar and kept over what is shown until that calendar is read (reading.js).
// Each change names the version of the event's file it was made on, and is refused when that isn't the one there: it was
// changed elsewhere. So a second change right after the first needs the version the first one made. The server's answer
// says it when the calendar server did; else the file is `old` here (ref.old), and the calendar is read before the next one.
// body: what is sent. shown: the event as it was on screen before this change.
// dragged: it shows where it was let go already.
// The answer has `ev`: the event as it is now (its file, version and name too), for what comes next.
export const sendChange = (body, shown = {}, dragged = false) => send("PUT", body, shown, dragged);
export const sendDelete = (body, shown = {}) => send("DELETE", body, shown);

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const onItsWay = new Map(); // `calendar|file` → the last change of that file, which gives how it left it: { was, uid, rid, ref }
async function send(method, body, shown, dragged) {
  const gone = method === "DELETE", rep = !!shown.rep, href = body.ref?.href, name = { uid: body.uid, rid: body.rid }, moves = body.to != null && body.to !== body.src;
  const now = gone ? null : saysNow(body, shown), change = { src: body.src, names: [name], rep, href, ref: null };
  const key = `${body.src}|${href}`, before = onItsWay.get(key);
  let sent = { ...body }, left = null;
  const work = async (c) => {
    // (one after the other: the next one is made on what the last one left)
    const last = await before?.catch(() => null);
    if (last && last.was === body.ref?.etag && !body.ref?.old) sent = { ...sent, ref: last.ref, ...(rep ? {} : { uid: last.uid, rid: last.rid }) };
    if (sent.ref?.old) { const e = await readAgain(sent, shown); sent = { ...sent, ref: e.ref, uid: e.uid, rid: e.rid }; }
    c.names.push({ uid: sent.uid, rid: sent.rid });
    const r = await call("calendar/event", { method, body: sent });
    if (r.twice) toast("The event may be there twice", { message: "This change is saved, but an earlier try may have left a copy. If you see two, delete the one you don't want.", level: "warn", life: 15_000 });
    const ref = r.ref ?? (href ? { ...sent.ref, old: true } : body.ref);
    left = { was: body.ref?.etag, uid: r.uid ?? sent.uid, rid: r.rid ?? sent.rid, ref };
    if (!gone) Object.assign(now, { uid: left.uid, rid: left.rid, ref });
    if (c.gone || !moves) c.ref = r.ref?.href === href ? r.ref : null;
    if (r.uid && r.uid !== sent.uid && !moves) c.next = r.uid;
    if (c.whole) Object.assign(c.whole, now);
    return r;
  };
  let run;
  if (gone) run = whileSaving({ ...change, gone: rep ? body.scope : "all" }, work);
  // (to another calendar: gone from one, there in the other. Of a series only the time on screen is known, so that waits)
  else if (moves) run = rep ? work(change) : whileSaving({ ...change, gone: "all" }, (c) => whileSaving({ ...change, src: body.to, href: null, now, whole: { ...shown, ...now } }, (d) => work(c).then((r) => { Object.assign(d.whole, now); return r; })));
  else run = whileSaving({ ...change, now, ...(rep && body.scope !== "one" ? { words: newWords(now, shown), from: body.scope === "following" } : {}), whole: shown.uid ? { ...shown, ...now } : null }, work, dragged);
  const after = run.then(() => left);
  after.catch(() => {});
  if (href) onItsWay.set(key, after);
  try { return { ...(await run), ...(gone ? {} : { ev: { ...shown, ...now } }) }; }
  finally { if (onItsWay.get(key) === after) onItsWay.delete(key); }
}

// What an event says once a change is saved, as the calendar would give it.
function saysNow(b, shown) {
  const x = { src: b.to ?? b.src, title: b.title, where: b.where, notes: b.notes, allDay: !!b.allDay,
    ...(b.allDay ? { at: fromKey(b.day), end: fromKey(b.endDay), day: b.day, endDay: b.endDay } : { at: b.at, end: b.end, day: undefined, endDay: undefined }) };
  if (b.color !== undefined) Object.assign(x, { ownColor: b.color || undefined, color: b.color || shown.color });
  for (const k of ["url", "guests", "alarms", "zone"]) if (b[k] !== undefined) x[k] = b[k] || undefined;
  if (b.repeat && b.repeat !== "keep" && b.repeat !== (shown.repeat?.kind ?? "none")) Object.assign(x, { repeat: { kind: b.repeat, every: 1 }, rep: b.repeat !== "none" });
  return x;
}

// What a change says anew, for the other times of the series: { title: [before, now], ... }. (not the times: how a series moves is
// the server's to work out)
const newWords = (now, shown) => Object.fromEntries(["title", "where", "notes", "url", "ownColor", "color"].filter((k) => k in now && (now[k] || "") !== (shown[k] || "")).map((k) => [k, [shown[k], now[k]]]));

// Whether an event says what another one, or a form, does.
const text = (v) => String(v ?? "").trim(), asked = (l) => (l ?? []).map((g) => `${text(g.email).toLowerCase()} ${g.status ?? "needs-action"}`).sort().join();
export const says = (e, b) => ["title", "where", "notes", "url"].every((k) => text(e[k]) === text(b[k])) && !!e.allDay === !!b.allDay
  && (b.allDay ? e.day === b.day && e.endDay === b.endDay : e.at === b.at && e.end === b.end && (e.zone ? e.zone === (b.zone || b.tz) : !b.zone || b.zone === "UTC"))
  && (e.repeat?.kind ?? "none") === (b.repeat ?? "none") && text(e.ownColor).toLowerCase() === text(b.color).toLowerCase()
  && asked(e.guests) === asked(b.guests) && JSON.stringify(e.alarms ?? null) === JSON.stringify(b.alarms ? [...new Set(b.alarms)].sort((x, y) => x - y) : null);

// The event as its calendar has it now, once that is read. It must still say what was on screen, or it was changed
// elsewhere, and what is there isn't written over.
async function readAgain(body, shown) {
  const day = startOfDay(span(shown).s), wrong = (status, error) => Object.assign(new Error(error), { status, data: { error } });
  for (let round = 0; round < 4; round++) {
    const r = await call(`calendar/events?from=${addDays(day, -1)}&to=${addDays(day, 2)}&tz=${encodeURIComponent(tz() ?? "")}&only=${encodeURIComponent(body.src)}&wait=9000${round ? "" : "&now"}`);
    if (r.pending?.includes(body.src)) continue;
    if (r.failed?.some((f) => f.id === body.src && !f.part)) break;
    const e = (r.events ?? []).find((x) => x.src === body.src && x.uid === body.uid && x.ref && (shown.allDay ? x.day === shown.day : x.at === shown.at));
    if (!e || !says(e, { ...shown, color: shown.ownColor, repeat: shown.repeat?.kind, tz: tz() })) throw wrong(409, "changed");
    return e;
  }
  throw wrong(502, "unreachable");
}
export const newest = (events, ev) => events.find((e) => sameEvent(ev, e)) ?? ev;
