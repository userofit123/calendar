// The week ahead, said in a few lines on Sunday (WeekReview.vue): how many events, the busiest day, and the times two
// events of yours overlap. events: the next seven days' events ({ at, end, allDay, title, task }); from: that day's start.
export function weekReview(events, from) {
  const to = from + 7 * 86400_000;
  const inWeek = events.filter((e) => !e.task && e.end > from && e.at < to);
  const timed = inWeek.filter((e) => !e.allDay).sort((a, b) => a.at - b.at || a.end - b.end);
  // overlaps: each pair that shares time, once (a long event can clash with several)
  const clashes = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j].at < timed[i].end; j++) {
      if (timed[j].at < timed[i].end && timed[j].end > timed[i].at) clashes.push([timed[i], timed[j]]);
    }
  }
  // the day with the most timed events (and how many)
  const perDay = new Map();
  for (const e of timed) { const d = new Date(e.at); d.setHours(0, 0, 0, 0); perDay.set(d.getTime(), (perDay.get(d.getTime()) ?? 0) + 1); }
  let busiest = null;
  for (const [day, n] of perDay) if (!busiest || n > busiest.n) busiest = { day, n };
  return { count: inWeek.length, tasks: events.filter((e) => e.task && e.at >= from && e.at < to).length, busiest: busiest && busiest.n > 1 ? busiest : null, clashes };
}
// the week's key, to say it once (the day it starts, as yyyy-mm-dd)
export const weekKey = (from) => { const d = new Date(from); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
