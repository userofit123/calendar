import { joinPieces, span } from "./calendar.js";

// What was read lately, by the days it covers, so a month or week gone to again (or read ahead)
// shows at once and is then read again quietly. Kept around what's on screen only; a refresh or a change empties it.
// around(): the days it is kept around, [from, to]. get: those days' events, or null when not all of them were read.
const AROUND = 150 * 86_400_000, MOST = 16;
export function eventCache(around) {
  const cache = [];
  function get(from, to) {
    const parts = cache.filter((c) => c.from < to && c.to > from).sort((a, b) => a.from - b.from);
    let pos = from;
    for (const c of parts) if (c.from <= pos) pos = Math.max(pos, c.to);
    if (pos < to) return null;
    return joinPieces(parts.map((c) => c.events)).filter((e) => { const x = span(e); return x.s < to && x.e > from; });
  }
  function put(from, to, evs) {
    for (let i = cache.length - 1; i >= 0; i--) if (cache[i].from >= from && cache[i].to <= to) cache.splice(i, 1); // (what this one covers)
    cache.push({ from, to, events: evs });
    const [a, b] = around();
    for (let i = cache.length - 1; i >= 0; i--) if (cache[i].to < a - AROUND || cache[i].from > b + AROUND) cache.splice(i, 1);
    while (cache.length > MOST) cache.shift();
  }
  return { get, put, clear: () => { cache.length = 0; } };
}
