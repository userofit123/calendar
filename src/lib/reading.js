import { joinPieces } from "./calendar.js";

// A calendar server can take a while, so an answer can have a calendar's events as they were read before a change made
// here. The changes made here are kept, and laid over every answer whose copy of that calendar is from before them: so an
// event changed, dragged or deleted shows as it was saved, once, however slow its server is, in every stretch of days. A copy
// read since the change is shown as it is, also when the event was changed or deleted elsewhere after it.
// An answer: { events, pending, failed, asOf } (server/calendarEvents.js). asOf: { calendar: when its events were read }, and
// a change's `at` is when it was saved, both by the server's clock.

// The calendars (ids) an answer has nothing new of: still being read, or not readable now. (part: it was read, but has too much to show)
export const unread = (answers) => new Set(answers.flatMap((a) => [...(a.pending ?? []), ...(a.failed ?? []).filter((f) => !f.part).map((f) => f.id)]));

// { src, names: what the event was and is called ([{ uid, rid }]), rep: whether it is one time of a series, at, and
//   now: what it says since, whole: all of it, for days it wasn't on before; or gone: "one", "following" or "all" (deleted),
//   href, ref: the file it is in, and that file's version now (null: not known), next: a series that goes on under this name,
//   words, from: what a change of a series says of its other times too ({ title: [before, now], ... }), all or only the ones after }
// at is 0 until it is saved: then nothing is known of it yet. (one dragged is on screen already, and counts from the start)
let changes = [];
const byName = (rep, a, b) => a.uid === b.uid && (!rep || (a.rid ?? "") === (b.rid ?? ""));
export const sameEvent = (a, b) => a.src === b.src && byName(a.rep, a, b);
const isIt = (c, e) => c.names.some((n) => byName(c.rep, n, e));
const fromItOn = (c, e) => e.uid === c.names[0].uid && e.rid >= c.names[0].rid;
const goes = (c, e) => (c.gone === "one" ? isIt(c, e) : c.gone === "following" ? fromItOn(c, e) : c.names.some((n) => n.uid === e.uid));
// The other events of a file that changed: a next change has to name the file's version now. Not known: read first (old).
const inFile = (c, e) => {
  if (!c.href || e.ref?.href !== c.href || e.ref.old) return e;
  return { ...e, ...(c.next && fromItOn(c, e) ? { uid: c.next } : {}), ref: c.ref && !(c.next && fromItOn(c, e)) ? c.ref : { ...e.ref, old: true } };
};
// The other times of a series that was changed say so too, unless they had words of their own.
const alsoSays = (c, e) => {
  if (!c.words || !(c.from ? fromItOn(c, e) : c.names.some((n) => n.uid === e.uid))) return e;
  return { ...e, ...Object.fromEntries(Object.entries(c.words).filter(([k, [was]]) => (e[k] || "") === (was || "")).map(([k, [, now]]) => [k, now])) };
};
// events: read as asOf says. add: a changed event that isn't among them is put in, until its calendar was read for any days
// (from then on it may have been changed or deleted elsewhere, and only what was read says so).
function laid(events, asOf, add = false) {
  for (const c of changes) {
    if (!c.at) continue;
    if (asOf?.[c.src] >= c.at) c.read = true;
    if (!(asOf?.[c.src] < c.at)) continue;
    let there = false;
    const out = [];
    for (const e of events) {
      if (e.src !== c.src) out.push(e);
      else if (c.gone ? goes(c, e) : isIt(c, e)) { there = true; if (!c.gone) out.push({ ...e, ...c.now }); }
      else out.push(inFile(c, alsoSays(c, e)));
    }
    if (add && !there && c.whole && !c.read) out.push(c.whole);
    events = out;
  }
  return events;
}
export const withSaved = (answer) => [...laid(answer.events ?? [], answer.asOf)];

// Changed events that weren't on these days, or in that calendar, before: put in, in their calendar's color.
function added(events, asOf, { from, to, sources }) {
  const colors = new Map((sources ?? []).map((s) => [s.id, s.color]));
  return laid([], asOf, true).filter((w) => inside(w, from, to) && !events.some((e) => sameEvent(w, e))).map((e) => ({ ...e, color: e.ownColor ?? colors.get(e.src) ?? e.color }));
}
const inside = (e, from, to) => (e.end ?? e.at) >= from && e.at < to;
// What is on screen, with a change just saved. days: { from, to, sources }
export function changedNow(events, asOf, days) {
  const now = laid(events, asOf);
  return [...now, ...added(now, asOf, days)].sort((a, b) => a.at - b.at);
}

// Keeps a change (as above, without `at`) once it is saved. dragged: it is on screen already, so from the moment it is sent
// (it would go back while it is on its way). work(change): sends it, and gives the server's answer ({ at }); when that
// fails, the change is forgotten.
export async function whileSaving(change, work, dragged = false) {
  const c = { ...change, at: dragged ? Infinity : 0 };
  changes = [...changes.slice(-99), c];
  try { const r = await work(c); c.at = r?.at ?? 0; return r; }
  catch (e) { changes = changes.filter((x) => x !== c); throw e; }
}

// The events to show between from and to, out of the answers for those days (several pieces of a long stretch), and how
// old they are: { events, asOf }. Of calendars that weren't read yet (new days while scrolling), those already on screen
// stay. shown: lists of these, the first one first; shownAsOf: how old they are.
const nameOf = (e) => (e.uid ? `${e.src}|${e.uid}|${e.rid ?? ""}` : `${e.src}||${e.at}|${e.title}`);
export function toShow(answers, shown, shownAsOf, { from, to }) {
  const behind = unread(answers), asOf = {}, oldest = {};
  for (const a of answers) for (const [id, t] of Object.entries(a.asOf ?? {})) oldest[id] = Math.min(oldest[id] ?? Infinity, t);
  for (const id of Object.keys(oldest)) asOf[id] = oldest[id] || (shownAsOf[id] ?? 0); // (nothing read of it yet: what is shown is what was shown)
  const got = answers.length > 1 ? joinPieces(answers.map(withSaved)) : withSaved(answers[0]);
  let all = got;
  // (only what two lists share is left out: some web links use one name for several events, and those all show)
  for (const list of behind.size ? shown : []) {
    const have = new Set(all.map(nameOf));
    all = [...all, ...laid(list.filter((e) => behind.has(e.src)), shownAsOf).filter((e) => !have.has(nameOf(e)))];
  }
  const more = added(all, oldest, { from, to, sources: answers[0].sources });
  if (all === got && !more.length && !Object.keys(oldest).some((id) => changes.some((c) => c.src === id && oldest[id] < c.at))) return { events: got, asOf };
  const plain = new Set(answers.flatMap((a) => a.events ?? []));
  // (one moved to other days than these goes)
  return { asOf, events: [...all, ...more].filter((e) => plain.has(e) || inside(e, from, to)).sort((a, b) => a.at - b.at) };
}
