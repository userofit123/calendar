// A place's name to a point on the map, for the map under an event's place (EventMap.vue). Asked of OpenStreetMap's
// Nominatim, under its usage policy: one question a second at most from this server, a name for the app in every
// question, and each answer kept (geo.json, the last 500 places), so a place is asked once. Only the place's words go
// out: nothing about the event or whose it is.
import fs from "node:fs";
import path from "node:path";
import { safeFetch } from "./net.js";

const API = "https://nominatim.openstreetmap.org/search";
const AGENT = "Calendar (self-hosted; https://github.com/userofit123/calendar)";
const KEEP = 500, GAP = 1100;

// Nominatim's answer → { lat, lon, label }, or null (nothing found, or not a usable point)
export function parsePlace(list) {
  const p = Array.isArray(list) ? list[0] : null;
  const lat = Number(p?.lat), lon = Number(p?.lon);
  if (!p || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, label: String(p.display_name ?? "").slice(0, 200) };
}
// the same place however it was typed
export const placeKey = (q) => String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function createGeo(dir, { fetcher = safeFetch, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const file = path.join(dir, "geo.json");
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch {}
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(kept)); } catch {} };
  let queue = Promise.resolve(), last = -Infinity;
  // one question at a time, a second apart
  const ask = (q) => (queue = queue.catch(() => {}).then(async () => {
    const gap = last + GAP - now();
    if (gap > 0) await wait(gap);
    last = now();
    const r = await fetcher(`${API}?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`, { headers: { accept: "application/json", "user-agent": AGENT }, hops: 0, publicOnly: true, time: 10_000 });
    if (r.status !== 200) throw new Error(`status ${r.status}`);
    return parsePlace(JSON.parse(r.body.toString("utf8")));
  }));

  async function find(q) {
    const k = placeKey(q);
    if (!k || k.length > 200) return null;
    if (k in kept) return kept[k];
    const found = await ask(k);
    kept[k] = found;
    const keys = Object.keys(kept);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete kept[old];
    save();
    return found;
  }

  return {
    // ?q=the place's words → { found: { lat, lon, label } | null }; { error } when the map service can't be asked
    "GET /api/geo": async (req, res, url, send) => {
      try { send(res, 200, { found: await find(url.searchParams.get("q")) }); }
      catch { send(res, 200, { found: null, error: "unreachable" }); }
    },
    find,
  };
}
