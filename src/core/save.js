// Saving a setting: one way to say so when it didn't work. put(): sets the control back to what is really saved (a
// switch the browser has already flipped by itself). message: why, when it isn't the server that failed. true when it
// was saved.
import { toast } from "../stores/notes.js";
import { call, whyNot } from "./server.js";

export async function save(work, { title = "Couldn't save that change", message, put } = {}) {
  let ok = true;
  try { await work; }
  catch (e) {
    ok = false;
    toast(title, { message: message ?? whyNot(e), level: "warn" });
  }
  put?.();
  return ok;
}

// A setting that can be changed again while it's being saved: shown at once, saved one after another, and a change that
// isn't saved goes back to what the server last said it has.
// send(patch, kept): saves it and answers with what the server has now. show(value, busy): puts it on screen.
// The function it gives takes a patch, or (kept) => patch for one built on what the server has by then (a list with one
// thing more); null only reads. was: what the server has, as far as this page knows. by: another send, for this one.
export function saver(send, show) {
  let kept = null, turn = Promise.resolve();
  const waiting = [];
  const patchOf = (change, v) => (typeof change === "function" ? change(v) : change);
  const tell = () => show(waiting.reduce((v, change) => (change ? { ...v, ...patchOf(change, v) } : v), kept), waiting.length > 0);
  return (change, { was, by = send } = {}) => {
    if (was) kept = waiting.length ? { ...was, ...kept } : was;
    waiting.push(change);
    tell();
    const done = turn.then(async () => {
      try { kept = await by(patchOf(change, kept), kept); }
      finally { waiting.shift(); tell(); }
    });
    turn = done.catch(() => {});
    return done;
  };
}

// The same for the calendars in a list (list(): as it is now): its name, its colour, whether it shows.
export function sourceSaver(list) {
  const savers = new Map(); // a calendar's id → its saver
  return (s, body, was = Object.fromEntries(Object.keys(body).map((k) => [k, s[k]]))) => {
    if (!savers.has(s.id)) savers.set(s.id, saver(
      async (patch, kept) => { await call(`calendar/sources?id=${encodeURIComponent(s.id)}`, { method: "PATCH", body: patch }); return { ...kept, ...patch }; },
      (v) => Object.assign(list().find((x) => x.id === s.id) ?? {}, v)));
    return savers.get(s.id)(body, { was });
  };
}
