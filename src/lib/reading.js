// While a calendar is still being read again, an answer has its events as they were the last time: from before a change made
// here. What is on screen has that change already, so it stays until the new copy is in: an event dragged to another day
// would show on both, or jump back, while its calendar server is slow. Events not on screen yet are taken as they come.
// got: the answer's events; shown: those on screen; reading: the calendars (ids) still being read.
const nameOf = (e) => (e.uid ? `${e.src}|${e.uid}|${e.rid ?? ""}` : `${e.src}||${e.at}|${e.title}`);
export function whileReading(got, shown, reading) {
  const have = new Set(), stay = shown.filter((e) => reading.has(e.src) && !have.has(nameOf(e)) && have.add(nameOf(e)));
  return [...got.filter((e) => !have.has(nameOf(e))), ...stay].sort((a, b) => a.at - b.at);
}
