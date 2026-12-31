import { homeCountry } from "../lib/zoneCountry.js";
import { reactive } from "vue";
// Places already put on the map (EventMap.vue), kept on this device so a place seen before shows its map at once,
// without asking the Calendar server again. Only the place's words and its point are kept: nothing about the event.
// A point is kept 30 days, "not on the map" one day (the map's data grows); older ones still show at once while the
// server is asked again.
const KEY = "calendar:places", KEEP = 200, DAY = 86400_000;
// (a place's words, and the area it was looked for in: "the mall" is another mall elsewhere)
const placeKey = (q) => { const a = myArea(); return String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase() + (a ? `|${a.lat},${a.lon}` : ""); };
let kept = null;
function all() {
  if (kept) return kept;
  try { kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { kept = {}; }
  return kept;
}
// { found: { lat, lon, label, approx? } | null, fresh } or undefined when this place wasn't looked up here before
export function placeOf(q, now = Date.now()) {
  const k = all()[placeKey(q)];
  if (!k) return undefined;
  return { found: k.p ?? null, fresh: now - k.t < (k.p ? 30 : 1) * DAY };
}
// Signed out (core/session.js): the places looked up and the area go from this device
export function forgetPlaces() {
  kept = null; area.v = null; areaAuto.on = false;
  for (const k of [KEY, AREA, AUTO, AUTO_AT]) try { localStorage.removeItem(k); } catch {}
}
export function rememberPlace(q, found, now = Date.now()) {
  const m = all(), k = placeKey(q);
  if (!k || k.length > 200) return;
  delete m[k];
  m[k] = { p: found ?? null, t: now };
  const keys = Object.keys(m);
  for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete m[old];
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch {}
}

// The map's code (Leaflet), loaded once for every map, and as soon as a map is about to show
let leaflet = null;
export const loadLeaflet = () => (leaflet ??= Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]).then(([m]) => m.default ?? m));

// The map's pictures: OpenStreetMap's own (no key needed; the desktop app names itself to it, desktop/main.js).
// Dark mode darkens them with a filter on the map's pictures (EventMap.vue: .em-dark), not another map service.
// Its rules (operations.osmfoundation.org/policies/tiles) want to know which website asks: told the site's address only,
// never the page, though the page itself tells others nothing (server/index.js). An Android app must not send one.
export function tilesFor() {
  return {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    opts: { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      referrerPolicy: globalThis.window?.calendarApp?.android ? "no-referrer" : "strict-origin" },
  };
}

// Your area: places are looked for there first ("at the mall": the mall near you, not one in London). Kept on this
// device only, to about a kilometre; the map service is told only the area around it (about 10 km: server/geo.js).
// { lat, lon, name } or null. From the device's location (when allowed), or a town typed in Settings > Appearance.
const AREA = "calendar:area", ASKED = "calendar:area-asked";
const area = reactive({ v: (() => { try { return JSON.parse(localStorage.getItem(AREA) ?? "null"); } catch { return null; } })() });
export const myArea = () => area.v;
export const areaState = area;
export function setArea(v) {
  area.v = v ? { lat: Math.round(v.lat * 100) / 100, lon: Math.round(v.lon * 100) / 100, name: String(v.name ?? "").slice(0, 80) } : null;
  try { area.v ? localStorage.setItem(AREA, JSON.stringify(area.v)) : localStorage.removeItem(AREA); } catch {}
}
// where to look first: the person's area, else their country (from the device's time zone: no location asked)
export const nearParam = () => (area.v ? `&near=${area.v.lat},${area.v.lon}` : homeCountry() ? `&cc=${homeCountry().toLowerCase()}` : "");
// Automatic: the area follows the device's location, looked at again when Calendar opens (at most every few hours),
// once the person has turned it on in Settings (which asked the device for its location then). Off: a town they typed.
const AUTO = "calendar:area-auto", AUTO_AT = "calendar:area-auto-at";
export const areaAuto = reactive({ on: (() => { try { return localStorage.getItem(AUTO) === "1"; } catch { return false; } })() });
export function setAreaAuto(on) { areaAuto.on = !!on; try { on ? localStorage.setItem(AUTO, "1") : localStorage.removeItem(AUTO); } catch {} }
export async function refreshArea({ force = false } = {}) {
  if (!areaAuto.on) return;
  try { if (!force && Date.now() - Number(localStorage.getItem(AUTO_AT) ?? 0) < 4 * 3600_000) return; } catch {}
  const d = await deviceArea(); // (an error goes to the caller: Settings says it; at start it's kept quiet)
  setArea({ lat: d.lat, lon: d.lon, name: d.approx ? "your internet connection's town" : "" });
  try { localStorage.setItem(AUTO_AT, String(Date.now())); } catch {}
}
// asked once (the note under a map): set, or "not now"
export const areaAsked = () => !!localStorage.getItem(ASKED) || !!area.v;
export const areaNotNow = () => { try { localStorage.setItem(ASKED, "1"); } catch {} };
// The device's place: { lat, lon, approx? } (approx: only the internet connection's town), or an error with its words.
// Android: the app's own CalendarWhere (Android's location service, after asking the person); the web page's
// geolocation asks Android only for a network fix, which many phones don't give. A refusal says so (denied: true),
// and where Android was told "don't ask again" the person is offered Calendar's page in Android's settings.
// Desktop app: the page's geolocation first (it works on a Mac), then the system's own location service or the
// connection's town (desktop/where.js), since Electron's geolocation can't work on Linux or Windows.
// A browser: its geolocation, which asks the person.
const whereNative = () => globalThis.window?.Capacitor?.Plugins?.CalendarWhere ?? null;
export async function deviceArea() {
  const fail = (m, extra = {}) => Object.assign(new Error(m), { denied: false, ...extra });
  const w = whereNative();
  if (w) {
    try { const r = await w.where(); return { lat: r.lat, lon: r.lon }; }
    catch (e) {
      if (e?.code === "denied") throw fail(canOpenAppSettings() ? "Location is off for Calendar." : "Location wasn't allowed.", { denied: true });
      if (e?.code === "off") throw fail("Location is turned off on this phone.", { off: true });
      throw fail("This phone didn't find its location.");
    }
  }
  const desk = globalThis.window?.calendarApp?.where;
  const web = await new Promise((res) => {
    if (!navigator.geolocation) return res({ code: 2 });
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => res({ code: e.code }), { timeout: desk ? 6000 : 15000, maximumAge: 3600_000 });
  });
  if (web.lat != null) return web;
  if (desk) {
    const r = await desk().catch(() => null);
    if (r?.lat != null) return r.approx ? { lat: r.lat, lon: r.lon, approx: true } : { lat: r.lat, lon: r.lon };
    throw fail(r?.error ?? "This computer didn't give its location.");
  }
  if (web.code === 1) throw fail("Location wasn't allowed.", { denied: true });
  throw fail("This device didn't give its location.");
}
// Android's location settings, where location is turned on for the whole phone
export const openLocationSettings = () => whereNative()?.settings?.().catch(() => {});
const notify = () => globalThis.window?.Capacitor?.Plugins?.CalendarNotify ?? null;
export const canOpenAppSettings = () => !!notify()?.appSettings;
export const openAppSettings = () => notify()?.appSettings?.().catch(() => {});
