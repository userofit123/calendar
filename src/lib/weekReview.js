// The week ahead, said in a few lines at the start of the week (WeekReview.vue): how many events, the busiest day, and the times two
// events of yours overlap. events: the next seven days' events ({ at, end, allDay, title, task }); from: that day's start.
// (free time is counted between these hours)
export const FREE_FROM = 8, FREE_TO = 20;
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
  // free time: each day's hours from 8 to 20 that no timed event takes, and the day with the most of it
  let freeTotal = 0, freest = null;
  for (let i = 0; i < 7; i++) {
    const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(0, 0, 0, 0);
    const a = new Date(d).setHours(FREE_FROM, 0, 0, 0), b = new Date(d).setHours(FREE_TO, 0, 0, 0);
    let busy = 0, edge = a;
    for (const e of timed) {
      const s = Math.max(e.at, edge), t = Math.min(e.end, b);
      if (t > s) { busy += t - s; edge = t; }
    }
    const free = Math.round((b - a - busy) / 60_000);
    freeTotal += free;
    if (!freest || free > freest.minutes) freest = { day: d.getTime(), minutes: free };
  }
  return { count: inWeek.length, tasks: events.filter((e) => e.task && e.at >= from && e.at < to).length, busiest: busiest && busiest.n > 1 ? busiest : null, clashes,
    free: { minutes: freeTotal, freest } };
}
// the week's key, to say it once (the day it starts, as yyyy-mm-dd)
export const weekKey = (from) => { const d = new Date(from); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

// The review's note shows on the week's first day (as Settings > Appearance > Start the week on has it), or the day after
// for someone who didn't open Calendar that day (R: not fixed to Sunday)
export const reviewDay = (date, weekStart) => (new Date(date).getDay() - weekStart + 7) % 7 <= 1;
