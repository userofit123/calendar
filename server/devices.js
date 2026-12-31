// Settings > Devices: the person's devices, each the app or a browser that has used Calendar, with what it is, its
// version and when it was last used, so they can see where they are signed in and sign a device out.
//
// A device is the page's own id (src/core/server.js deviceId, sent as X-Calendar-Device). The page tells what it is
// (POST /api/devices/me); the server notes when it was last used. Kept in devices.json, by person and device.
// Nothing here names the person: a device's name is what the device says it is (or what they called it).
import fs from "node:fs";
import path from "node:path";
import { bodyJson } from "./net.js";

const SAVE_EVERY = 10 * 60_000; // a device's last use is written at most this often (it's kept in memory meanwhile)
const FORGET = 120 * 86_400_000; // a device not used in this long is dropped from the list (sign-in off)
const short = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const PLATFORMS = ["android", "ios", "windows", "mac", "linux", "chromeos", "other"];

// auth: the sign-in side (auth.js): sessionsOf, endSessions, devOf, off. reminders: forgetDevice and summary.
export function createDevices(dir, { auth, reminders }) {
  const file = path.join(dir, "devices.json");
  let state;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); if (typeof state?.users !== "object") throw 0; } catch { state = { users: {} }; }
  // By ids that devices choose: without a prototype, so "constructor" or "__proto__" is only ever a device's id.
  for (const [u, devs] of Object.entries(state.users)) state.users[u] = Object.assign(Object.create(null), devs);
  let saved = Date.now();
  const save = () => { fs.writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 }); fs.renameSync(file + ".tmp", file); saved = Date.now(); };
  const mine = (u) => (state.users[u] ??= Object.create(null));

  // Every request that comes with a device's id: when it was last used (written now and then, not every time).
  function touch(req) {
    const u = req.user?.id, d = auth.devOf(req);
    if (!u || !d) return;
    const me = mine(u), dev = (me[d] ??= { made: Date.now() });
    const was = dev.seen;
    dev.seen = Date.now();
    if (!was || Date.now() - saved > SAVE_EVERY) save();
  }

  // What a browser's own description says it is, for a sign-in from before devices told the server themselves.
  function fromUa(ua = "") {
    const platform = /Android/i.test(ua) ? "android" : /iPhone|iPad|iPod/i.test(ua) ? "ios" : /Windows/i.test(ua) ? "windows" : /Mac OS X|Macintosh/i.test(ua) ? "mac" : /CrOS/i.test(ua) ? "chromeos" : /Linux/i.test(ua) ? "linux" : "other";
    const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
    return { platform, browser, kind: /Electron\//.test(ua) ? "app" : "browser", app: /Electron\//.test(ua) ? "desktop" : null };
  }

  function list(req) {
    const u = req.user.id, me = mine(u), here = auth.devOf(req), now = Date.now();
    const sess = auth.off ? [] : auth.sessionsOf(u);
    const signed = new Set(sess.map((s) => s.dev).filter(Boolean));
    const out = [];
    for (const [id, d] of Object.entries(me)) {
      // with sign-in on, a device is listed while it is signed in; with it off, while it's been used lately
      if (auth.off ? now - (d.seen ?? d.made ?? 0) > FORGET && id !== here : !signed.has(id) && id !== here) continue;
      out.push({ id, name: d.name || d.auto || "A device", kind: d.kind ?? "browser", platform: d.platform ?? "other", app: d.app ?? null,
        browser: d.browser ?? "", version: d.version ?? "", seen: d.seen ?? d.made ?? null, me: id === here,
        signOut: !auth.off && id !== here, notify: { on: d.notify ?? null, ...reminders.summary(u, id) } });
    }
    // sign-ins whose device hasn't asked for anything since devices had ids (an older version, or not opened since)
    for (const s of sess) if (!s.dev || !me[s.dev]) {
      const f = fromUa(s.ua);
      out.push({ id: "s:" + s.key.slice(0, 16), name: null, ...f, version: "", seen: s.at, me: false, signOut: true, old: true, notify: { on: null } });
    }
    return out.sort((a, b) => b.me - a.me || (b.seen ?? 0) - (a.seen ?? 0));
  }

  const routes = {
    // [{ id, name, kind ("app" | "browser"), platform, app ("desktop" | "android" | null), browser, version, seen (ms),
    //    me (this device), signOut (can be signed out from here), notify: { on, push, calendarsOff, timed, allDay } }]
    "GET /api/devices": (req, res, url, json) => json(res, 200, { devices: list(req), signIn: !auth.off }),
    // This device says what it is: { name (its own description), kind, platform, app, browser, version, notify (on) }.
    "POST /api/devices/me": async (req, res, url, json) => {
      const d = auth.devOf(req);
      if (!d) return json(res, 400, { error: "no-device" });
      const b = (await bodyJson(req, 4_000)) ?? {}, dev = (mine(req.user.id)[d] ??= { made: Date.now() });
      dev.auto = short(b.name, 60) || dev.auto;
      dev.kind = b.kind === "app" ? "app" : "browser";
      dev.platform = PLATFORMS.includes(b.platform) ? b.platform : "other";
      dev.app = b.app === "desktop" || b.app === "android" ? b.app : null;
      dev.browser = short(b.browser, 30);
      dev.version = short(b.version, 20);
      if (typeof b.notify === "boolean") dev.notify = b.notify;
      dev.seen = Date.now();
      save();
      json(res, 200, { ok: true });
    },
    // ?id: a new name for a device ({ name }; empty goes back to what it says it is).
    "PATCH /api/devices": async (req, res, url, json) => {
      const dev = mine(req.user.id)[url.searchParams.get("id") ?? ""];
      if (!dev) return json(res, 404, { error: "not-found" });
      const b = (await bodyJson(req, 4_000)) ?? {};
      dev.name = short(b.name, 40) || undefined;
      save();
      json(res, 200, { ok: true });
    },
    // ?id: sign that device out (not this one: that's Account > Sign out). Its reminders stop too.
    "DELETE /api/devices": (req, res, url, json) => {
      const id = url.searchParams.get("id") ?? "", u = req.user.id;
      if (auth.off) return json(res, 400, { error: "sign-in-off" });
      if (id === auth.devOf(req)) return json(res, 400, { error: "this-device" });
      const n = id.startsWith("s:") ? auth.endSessions(u, (s) => s.key.startsWith(id.slice(2)) && id.length === 18) : auth.endSessions(u, (s) => s.dev === id);
      if (!id.startsWith("s:")) { delete mine(u)[id]; reminders.forgetDevice(u, id); save(); }
      json(res, n || !id.startsWith("s:") ? 200 : 404, n || !id.startsWith("s:") ? { ok: true } : { error: "not-found" });
    },
  };
  Object.defineProperty(routes, "touch", { value: touch });
  return routes;
}
