import { call, noAnswer } from "../core/server.js";

// Putting an .ics file's events in Calendar (Settings > Backup: a file, or a backup's calendar): into: "own" makes them a
// calendar of their own, named after the file; else the calendar with that id. Answers { text, failed }: what came of
// it, in words, and how many couldn't be added.
// had: the ids of the calendars there are now. One adder per page, so a file sent again after no answer isn't added twice.
export function fileAdder() {
  const tried = new Map(); // a file that got no answer → the calendars there were before it
  return async function add(name, ics, into, had) {
    if (into !== "own") { // (events already there are left as they are, so again is harmless)
      const r = await call("calendar/import", { method: "POST", body: { src: into, ics } });
      return { failed: r.failed, text: [`${r.added} added`, r.existed ? `${r.existed} already there` : "", r.failed ? `${r.failed} couldn't be added` : "", r.skipped ? `${r.skipped} left out (2000 at most at a time)` : ""].filter(Boolean).join(", ") + "." };
    }
    const under = "It's under Uploaded files, with its own switch.", key = `${ics.length} ${name}`, before = tried.get(key);
    if (before) {
      // (exactly as server/calendarFeed.js names it: cut first, never through the middle of a character)
      const plain = name.slice(0, 60).replace(/[\uD800-\uDBFF]$/, "").replace(/\.(ics|ical|ifb|icalendar)$/i, "").trim() || "Uploaded events";
      const made = (await call("calendar/sources")).sources.find((s) => s.kind === "upload" && s.name === plain && !before.includes(s.id));
      tried.delete(key);
      if (made) return { failed: 0, text: `Added as the calendar "${made.name}". ${under}` };
    }
    try {
      const r = await call("calendar/upload", { method: "POST", body: { name, ics } });
      return { failed: 0, text: `${r.count} ${r.count === 1 ? "event" : "events"} added as the calendar "${r.source.name}". ${under}` };
    } catch (e) { if (noAnswer(e)) tried.set(key, had); throw e; }
  };
}
