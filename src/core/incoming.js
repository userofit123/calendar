import { reactive } from "vue";
import { parseIcs, upcoming } from "../../server/ics.js";

// Calendar opened from somewhere else: an .ics file (an "Add to calendar" download), a webcal:// link (a calendar to
// subscribe to), or another app's "Add to calendar" (Android). The desktop app (desktop/main.js) and the Android app
// (MainActivity.java) pass them here as addresses; useEventPanel.js acts on them once the calendars are in:
// - calendar://new?title=&start=&end=&allDay=&where=&notes= : the New event form, filled in (start and end in ms)
// - calendar://ics?data=<base64url> : the file's event in the New event form, or (several) adding them all
// - webcal://… (or webcals://) : Settings > Calendars > Web link, with the link filled in
// - { ics: text } : a file's text (the desktop app reads the file itself)
export const incoming = reactive({ queue: [], link: "" });
export function receive(x) { if (x) incoming.queue.push(x); }

// The installed web app (vite.config.js: file_handlers, protocol_handlers): a webcal:// link comes in the address
// (?open=), a file by the browser's launch queue. The address is cleaned so a reload doesn't open it again.
export function startWebIncoming() {
  const q = new URLSearchParams(location.search), open = q.get("open");
  if (open || q.has("open-file")) {
    if (open) receive(open);
    history.replaceState(history.state, "", location.pathname + location.hash);
  }
  window.launchQueue?.setConsumer?.(async (p) => {
    for (const h of p.files ?? []) { try { const f = await h.getFile(); if (f.size <= 1_000_000) receive({ ics: await f.text() }); } catch {} }
  });
}

const fromB64 = (s) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/")); return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))); };

// What an incoming item asks for: { kind: "new", ev } | { kind: "many", ics, count } | { kind: "link", url } | null.
export function understand(x) {
  if (x && typeof x === "object" && typeof x.ics === "string") return fromIcs(x.ics);
  const s = String(x ?? "");
  if (/^webcals?:\/\//i.test(s)) return { kind: "link", url: s.replace(/^webcals?:/i, "https:") };
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "calendar:") return null;
  const what = u.hostname || u.pathname.replace(/^\/+/, "");
  if (what === "ics") { try { return fromIcs(fromB64(u.searchParams.get("data") ?? "")); } catch { return null; } }
  if (what === "new") {
    const q = u.searchParams, num = (k) => (q.get(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : null);
    const at = num("start"), end = num("end");
    return { kind: "new", ev: { title: q.get("title") ?? "", where: q.get("where") ?? "", notes: q.get("notes") ?? "", allDay: q.get("allDay") === "true" || q.get("allDay") === "1", at, end } };
  }
  return null;
}

function fromIcs(text) {
  if (typeof text !== "string" || text.length > 2_000_000 || !/BEGIN:VEVENT/i.test(text)) return null;
  const evs = parseIcs(text).events.filter((e) => e.start && !e.recurrenceId);
  if (!evs.length) return null;
  if (evs.length > 1) return { kind: "many", ics: text, count: evs.length };
  const e = evs[0], first = upcoming([e], -8.64e15, 8.64e15, { left: 50, until: Date.now() + 500 })[0];
  if (!first) return null;
  if (first.cut) return { kind: "many", ics: text, count: 1 }; // (a text too long for the form: added as it is, whole)
  return { kind: "new", ev: { title: first.title, where: first.where ?? "", notes: e.notes ?? "", allDay: first.allDay, at: first.at, end: first.end, day: first.day, endDay: first.endDay } };
}
