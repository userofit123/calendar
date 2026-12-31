// While a calendar is still to be read again, an answer has its events as they were the last time: from before a change made
// here. The changes saved here are kept, and laid over every answer until that calendar has been read: so an event changed
// or dragged shows as it was saved, once, however slow its calendar server is. From then on what was read counts, also when
// the event was changed or deleted elsewhere since.
// An answer: { events, pending, failed } (server/calendarEvents.js).

// The calendars (ids) an answer has nothing new of: still being read, or not readable now. (part: it was read, but has too much to show)
export const unread = (answers) => new Set(answers.flatMap((a) => [...(a.pending ?? []), ...(a.failed ?? []).filter((f) => !f.part).map((f) => f.id)]));

let saved = []; // { src, uid, rid, when, now: what the event has now }
const same = (a, b) => a.src === b.src && a.uid === b.uid && (a.rid ?? "") === (b.rid ?? "");
// ev: which event, by the names it had before the change (one time of a repeating one: that time)
export function justSaved(ev, now) {
  saved = [...saved.filter((s) => !same(s, ev)), { src: ev.src, uid: ev.uid, rid: ev.rid, when: performance.now(), now }];
}
export function withSaved(events) {
  if (!saved.length) return events;
  return events.map((e) => { const s = saved.find((x) => same(x, e)); return s ? { ...e, ...s.now } : e; });
}

// The events to show between from and to: the answer's (got), and of calendars it has nothing of yet (new days while
// scrolling), those already on screen. shown: lists of these, the first one first. asked: when it was asked for
// (performance.now()): an answer to a question from before a change says nothing about it.
const nameOf = (e) => (e.uid ? `${e.src}|${e.uid}|${e.rid ?? ""}` : `${e.src}||${e.at}|${e.title}`);
export function toShow(got, shown, behind, { from, to, asked }) {
  saved = saved.filter((s) => behind.has(s.src) || s.when > asked);
  const inside = (e) => (e.end ?? e.at) >= from && e.at < to;
  let all = got;
  // (only what two lists share is left out: some web links use one name for several events, and those all show)
  for (const list of behind.size ? shown : []) {
    const have = new Set(all.map(nameOf));
    all = [...all, ...list.filter((e) => behind.has(e.src) && !have.has(nameOf(e)))];
  }
  if (all === got && !saved.length) return got;
  const there = new Set(got);
  // (one moved to other days than these goes)
  return withSaved(all).filter((e) => there.has(e) || inside(e)).sort((a, b) => a.at - b.at);
}
