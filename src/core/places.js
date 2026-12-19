// Places already put on the map (EventMap.vue), kept on this device so a place seen before shows its map at once,
// without asking the Calendar server again. Only the place's words and its point are kept: nothing about the event.
// A point is kept 30 days, "not on the map" one day (the map's data grows); older ones still show at once while the
// server is asked again.
const KEY = "calendar:places", KEEP = 200, DAY = 86400_000;
const placeKey = (q) => String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase();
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
export function tilesFor() {
  return {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    opts: { maxZoom: 19, attribution: "© OpenStreetMap contributors" },
  };
}
