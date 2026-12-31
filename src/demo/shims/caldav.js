// A pretend CalDAV server, kept in this browser: its calendars are folders, each event one .ics text with a version.
export const BASE = "https://demo.invalid/cal/";
export const CALENDARS = [
  { url: `${BASE}personal/`, name: "Personal" },
  { url: `${BASE}work/`, name: "Work" },
  { url: `${BASE}family/`, name: "Family" },
  { url: `${BASE}sport/`, name: "Sport" },
];
const KEY = "calendar-demo:dav";
let store = {};
try { store = JSON.parse(localStorage.getItem(KEY) || "{}") ?? {}; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };
let n = Date.now();
const etag = () => `"${(n++).toString(36)}"`;
const missing = () => Object.assign(new Error("answered 404"), { status: 404 });
const changed = () => Object.assign(new Error("it changed"), { status: 412, changed: true });

export const parseMultistatus = () => [];
export const calendarsIn = () => [];
export const sameProvider = () => false;
export async function probe() { return "ok"; }
export async function listCalendars() { return CALENDARS.map((c) => ({ ...c })); }
export async function calendarObjects(request, url) {
  return Object.entries(store).filter(([href]) => href.startsWith(url)).map(([href, o]) => ({ href, etag: o.etag, data: o.data }));
}
export async function calendarText(request, url) { return (await calendarObjects(request, url)).map((x) => x.data).join("\r\n"); }
export async function repeatingObjects(request, url) { return (await calendarObjects(request, url)).filter((x) => /\bRRULE[:;]/.test(x.data)); }
export async function wholeCalendar(request, url) { return calendarObjects(request, url); }
export async function getObject(request, url) { const o = store[url]; if (!o) throw missing(); return { etag: o.etag, data: o.data }; }
export async function putObject(request, url, ics, want) {
  const o = store[url];
  if (want ? !o || o.etag !== want : o) throw changed();
  store[url] = { data: String(ics), etag: etag() };
  save();
  return { etag: store[url].etag, body: "" };
}
export async function deleteObject(request, url, want) {
  const o = store[url];
  if (!o) throw missing();
  if (want && o.etag !== want) throw changed();
  delete store[url];
  save();
  return { etag: null, body: "" };
}
// For the demo's first start: an event put in place directly.
export function seed(url, ics) { store[url] = { data: ics, etag: etag() }; save(); }
