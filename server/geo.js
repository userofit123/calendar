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
// What to ask, most exact first: the place as typed; without floor, apartment or entrance details; then its first
// parts (street and town), the street with the last part, and each later part alone (a town, a mall). A long
// address with a shop's floor often finds nothing as it is; a shorter one finds the street or at least the town.
const DETAIL = /\s*\b(?:floor|fl\.?|apt\.?|apartment|suite|unit|entrance|room)\s*[\p{L}\p{N}]+|\s*(?:קומה|דירה|כניסה|חדר)\s*[\p{L}\p{N}'"׳״]+/giu;
export function placeTries(q) {
  const typed = String(q ?? "").replace(/\s+/g, " ").trim();
  const clean = typed.replace(/\([^)]*\)/g, " ").replace(DETAIL, " ").replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/,+/g, ",").replace(/^[\s,]+|[\s,]+$/g, "");
  const parts = clean.split(/\s*[,،\n]\s*/).filter(Boolean);
  const out = [typed, clean];
  if (parts.length > 1) out.push(parts.slice(0, 2).join(", "), `${parts[0]}, ${parts[parts.length - 1]}`, ...parts.slice(1).reverse());
  return [...new Set(out.filter((x) => x && x.length <= 200))].slice(0, 6);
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
    const r = await fetcher(`${API}?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`, { headers: { accept: "application/json", "accept-language": "he,en", "user-agent": AGENT }, hops: 0, publicOnly: true, time: 10_000 });
    if (r.status !== 200) throw new Error(`status ${r.status}`);
    return parsePlace(JSON.parse(r.body.toString("utf8")));
  }));

  // one question's answer, kept
  async function once(q) {
    const k = placeKey(q);
    if (k in kept) return kept[k];
    const found = await ask(k);
    kept[k] = found;
    const keys = Object.keys(kept);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete kept[old];
    save();
    return found;
  }
  // the first of placeTries that is found; approx when only a part was (the town, a mall: not the street)
  async function find(q) {
    const tries = placeTries(q);
    if (!tries.length || placeKey(q).length > 200) return null;
    for (let i = 0; i < tries.length; i++) {
      const found = await once(tries[i]);
      if (found) return i < 3 ? found : { ...found, approx: true };
    }
    return null;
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
