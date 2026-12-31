// A place's name to a point on the map, for the map under an event's place (EventMap.vue). Asked of OpenStreetMap's
// Nominatim, under its usage policy: one question a second at most from this server, a name for the app in every
// question, and each answer kept (geo.json, the last 500 places), so a place is asked once. Only the place's words go
// out: nothing about the event or whose it is.
import fs from "node:fs";
import path from "node:path";
import { safeFetch } from "./net.js";
import { writeWhole } from "./saved.js";

const API = "https://nominatim.openstreetmap.org/search";
const AGENT = "Calendar (self-hosted; https://github.com/userofit123/calendar)";
const KEEP = 500, GAP = 1100;

// Nominatim's answer → { lat, lon, label }, or null (nothing found, or not a usable point). near: { lat, lon }: of
// several, the one nearest it; else the first (Nominatim's best).
export function parsePlace(list, near = null) {
  const ok = (Array.isArray(list) ? list : []).map((p) => ({ p, lat: Number(p?.lat), lon: Number(p?.lon) }))
    .filter((x) => x.p && Number.isFinite(x.lat) && Number.isFinite(x.lon) && Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180);
  if (!ok.length) return null;
  const d = (x) => (near ? (x.lat - near.lat) ** 2 + ((x.lon - near.lon) * Math.cos((near.lat * Math.PI) / 180)) ** 2 : 0);
  const best = near ? ok.reduce((a, b) => (d(b) < d(a) ? b : a)) : ok[0];
  return { lat: best.lat, lon: best.lon, label: String(best.p.display_name ?? "").slice(0, 200) };
}
// "lat,lon" → { lat, lon } rounded to a tenth of a degree (about 10 km: the area, not where the person is), or null
export function nearOf(v) {
  const [a, b] = String(v ?? "").split(",").map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: Math.round(a * 10) / 10, lon: Math.round(b * 10) / 10 };
}
const AROUND = 0.6; // degrees each way: the area searched first (about 60 km)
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
  const tries = [...new Set(out.filter((x) => x && x.length <= 200))].slice(0, 6);
  // the place itself (as typed, cleaned, or its first two parts: street and town); what a later try finds is only near it
  tries.exact = new Set(out.slice(0, 3));
  return tries;
}
// The languages place names are asked for in: the asker's own (what their browser's Accept-Language header says), then
// English. "fr-CH, fr;q=0.9, en;q=0.8" → "fr-ch,fr,en"
export function languagesOf(header) {
  const asked = String(header ?? "").toLowerCase().split(",").map((x) => x.split(";")[0].trim()).filter((x) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(x)).slice(0, 3);
  return [...new Set(asked.some((x) => /^en\b/.test(x)) ? asked : [...asked, "en"])].join(",");
}
// the same place however it was typed
export const placeKey = (q) => String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function createGeo(dir, { fetcher = safeFetch, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const file = path.join(dir, "geo.json");
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch {}
  const save = () => { try { writeWhole(file, JSON.stringify(kept)); } catch {} };
  let queue = Promise.resolve(), last = -Infinity;
  // one question at a time, a second apart
  // near: look around there first (local: only there), and of several answers take the nearest
  const ask = (q, near, local, cc, lang) => (queue = queue.catch(() => {}).then(async () => {
    const gap = last + GAP - now();
    if (gap > 0) await wait(gap);
    last = now();
    const f = (n) => Math.round(n * 10) / 10;
    const box = near && local ? `&viewbox=${f(near.lon - AROUND)},${f(near.lat + AROUND)},${f(near.lon + AROUND)},${f(near.lat - AROUND)}&bounded=1` : "";
    const only = cc ? `&countrycodes=${cc}` : "";
    const r = await fetcher(`${API}?format=jsonv2&limit=${near ? 8 : 1}&q=${encodeURIComponent(q)}${box}${only}`, { headers: { accept: "application/json", "accept-language": lang, "user-agent": AGENT }, hops: 0, publicOnly: true, time: 10_000 });
    if (r.status !== 200) throw new Error(`status ${r.status}`);
    return parsePlace(JSON.parse(r.body.toString("utf8")), near);
  }));

  // one question's answer, kept (for its languages: the name comes back in them)
  async function once(q, lang, near = null, local = false, cc = null) {
    const k = placeKey(q) + (near ? `|${near.lat},${near.lon}${local ? "|in" : ""}` : "") + (cc ? `|${cc}` : "") + `|${lang}`;
    if (k in kept) return kept[k];
    const found = await ask(placeKey(q), near, local, cc, lang);
    kept[k] = found;
    const keys = Object.keys(kept);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEEP))) delete kept[old];
    save();
    return found;
  }
  // the first of placeTries that is found; approx when only a part was (the town, a mall: not the street)
  // near: the person's area: what's there comes first ("the mall": the one near them), then the nearest anywhere
  // cc: the person's country (from their device's time zone), when their area isn't set: looked for there first (R:
  // "fun park springfield" was found in Vienna)
  // lang: languagesOf
  async function find(q, near = null, cc = null, lang = "en") {
    const tries = placeTries(q);
    if (!tries.length || placeKey(q).length > 200) return null;
    if (near) {
      for (let i = 0; i < tries.length; i++) {
        const found = await once(tries[i], lang, near, true);
        if (found) return tries.exact.has(tries[i]) ? found : { ...found, approx: true };
      }
    } else if (cc) {
      for (let i = 0; i < tries.length; i++) {
        const found = await once(tries[i], lang, null, false, cc);
        if (found) return tries.exact.has(tries[i]) ? found : { ...found, approx: true };
      }
    }
    for (let i = 0; i < tries.length; i++) {
      const found = await once(tries[i], lang, near);
      if (found) return tries.exact.has(tries[i]) ? found : { ...found, approx: true };
    }
    return null;
  }

  return {
    // ?q=the place's words (&near=lat,lon: the person's area, kept to about 10 km; &cc=their country, when no area)
    // → { found: { lat, lon, label } | null };
    // { error } when the map service can't be asked
    "GET /api/geo": async (req, res, url, send) => {
      const cc = /^[a-z]{2}$/i.test(url.searchParams.get("cc") ?? "") ? url.searchParams.get("cc").toLowerCase() : null;
      // (the Android app's own account and the demo ask from inside the page, with no header: the page's languages)
      const lang = languagesOf(req.headers?.["accept-language"] ?? globalThis.navigator?.languages?.join(","));
      try { send(res, 200, { found: await find(url.searchParams.get("q"), nearOf(url.searchParams.get("near")), cc, lang) }); }
      catch { send(res, 200, { found: null, error: "unreachable" }); }
    },
    find,
  };
}
