// Asking Priore through its API, with a key a person gave: the one place a request to it is made, for a calendar's tasks
// (calendarFocus.js) and for whose key it is (prioreKeys.js).
import { prioreSaid } from "./prioreTask.js";

export const PRIORE = "https://app.priore.app";
// Priore's API is at app.priore.app; priore.app itself is only its website (every /api address there is "not found").
// Calendars added with the old built-in address are read from the right place.
const isWebsite = (url) => /^https:\/\/(www\.)?priore\.app\/?$/i.test(url);
export const focusBase = (url) => (isWebsite(url) ? PRIORE : url);
// The same for a kept key, whose id is made from its address: so also without a slash at the end, and never empty.
export const prioreBase = (url) => (!url || isWebsite(url) ? PRIORE : String(url).replace(/\/+$/, ""));

// One request: Priore's answer, or an error with its number (status) and what it said (said). query: left out where
// empty. body: sent as JSON. The rest (method, time, publicOnly) is for the network guard (net.js).
export async function askPriore(request, base, path, { key, query = {}, body, ...how }) {
  const u = new URL(path, base);
  for (const [k, v] of Object.entries(query)) if (v != null && v !== "") u.searchParams.set(k, v);
  const r = await request(u.href, { ...how, ...(body ? { body: JSON.stringify(body) } : {}),
    keys: { authorization: `Bearer ${key}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) } });
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status, said: prioreSaid(r) });
  return r;
}
