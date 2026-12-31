// The calendar's server, inside the Android app: the same code the server runs (server/calendar.js, reminders.js,
// prioreKeys.js, release.js), with its files kept on the phone (fs.js) and the network through the app (net.js).
// This is the phone's own account ("On this phone"): no server to run, and nothing leaves the phone except the
// requests to the calendars the person added (Google, Radicale, Priore, any link).
import fs, { flush, load } from "./fs.js";
import { createCalendar } from "../../server/calendar.js";
import { createReminders } from "../../server/reminders.js";
import { createPrioreKeys } from "../../server/prioreKeys.js";
import { createRelease } from "../../server/release.js";
import { createGeo } from "../../server/geo.js";

const DATA = "/data";
const ME = { id: "me", name: "Me", admin: true };
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

// Made once the files are read (the calendar reads its file when it starts). When they can't be, nothing is made, and
// the next request tries again.
let routes = null, ready = null;
const start = () => (ready ??= load().then(make).catch((e) => { ready = null; throw e; }));
function make() {
  fs.mkdirSync(DATA);
  const prioreKeys = createPrioreKeys(DATA, {
    collect: (u) => calendar.prioreSources(u),
    usedBy: (u) => {
      const m = new Map();
      for (const c of calendar.prioreSources(u)) { const id = prioreKeys.idOf(c.url, c.key); m.set(id, [...(m.get(id) ?? []), { calendar: c.name }]); }
      return m;
    },
  });
  const calendar = createCalendar(DATA, { hostName: "", containers: async () => [], changed: (u, what) => listeners.forEach((f) => f(what)),
    keys: prioreKeys, isAdmin: () => true });
  const reminders = createReminders(DATA, { calendar });
  const release = createRelease(DATA, { current: import.meta.env.VITE_APP_VERSION ?? "", isAdmin: () => true });
  const geo = createGeo(DATA);
  routes = { ...prioreKeys, ...release, ...geo, ...reminders, ...calendar }; // the first one wins, as on the server
  for (const k of Object.keys(routes)) if (!/^[A-Z]+ \/api\//.test(k)) delete routes[k];
}
start().catch(() => {}); // (said by fs.js)

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const asText = async (b) => (b == null ? "" : typeof b === "string" ? b : b instanceof Blob ? b.text() : String(b));
const dataUrl = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });

// One request the page made to /api/...: answered as the server would.
export async function answer(path, search, init = {}) {
  const method = String(init.method ?? "GET").toUpperCase();
  const key = `${method} ${path}`;
  // the phone's own account: always signed in, nobody else can open it
  if (key === "GET /api/auth/status") return json(200, { mode: "off", setup: false, user: ME, via: "off" });
  if (path.startsWith("/api/auth/")) return json(200, { ok: true });
  try { await start(); } catch { return json(503, { error: "storage" }); }
  // a wallpaper photo stays on the phone, written into the look itself
  if (key === "POST /api/wallpaper") {
    if (!(init.body instanceof Blob)) return json(415, { error: "not-a-picture" });
    return json(200, { photo: await dataUrl(init.body) });
  }
  const route = routes[key];
  if (!route) return json(404, { error: "not-found" });
  const req = { method, headers: {}, user: ME, bodyText: await asText(init.body), on() {} };
  const res = { headersSent: false };
  let out = null;
  const send = (r, status, data) => { if (!out) { out = { status, data }; r.headersSent = true; } };
  try { await route(req, res, new URL(path + search, "http://phone"), send); }
  catch (e) { out ??= { status: e.status ?? 503, data: { error: "failed", detail: e.message } }; }
  if (method !== "GET") await flush(); // a change is done once it is stored; when it can't be, the person is told (setup.js)
  return json(out?.status ?? 500, out?.data ?? {});
}
