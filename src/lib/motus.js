// What Motus (the fitness app) says about the events in its calendar link, read from the link's own words (its
// packages/shared/src/ics.ts): a workout's "45 min · 12 sets" (and "in progress"), a walk's or hike's
// "1 h 5 min · 8432 steps", a plan's "Planned in Motus". Its events have UIDs ending in @motus. Nothing else of the
// link is kept or shown.
export function motusInfo(e) {
  const uid = String(e?.uid ?? "");
  if (!/@motus$/i.test(uid)) return null;
  const notes = String(e?.notes ?? "").trim();
  if (/^plan-/i.test(uid) || /^planned in motus$/i.test(notes)) return { kind: "plan" };
  const out = { kind: /^workout-/i.test(uid) ? "workout" : "activity", length: null, sets: null, steps: null, going: false };
  for (const bit of notes.split(/\s*·\s*/)) {
    if (/^\d+\s*h(\s+\d+\s*min)?$|^\d+\s*min$/i.test(bit)) out.length = bit;
    else if (/^(\d+)\s+sets?$/i.test(bit)) out.sets = Number(bit.match(/\d+/)[0]);
    else if (/^([\d,.]+)\s+steps?$/i.test(bit)) out.steps = Number(bit.match(/[\d,.]+/)[0].replace(/[,.]/g, ""));
    else if (/^in progress$/i.test(bit)) out.going = true;
  }
  return out;
}
