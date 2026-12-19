import { reactive } from "vue";
// Where the Calendar server is. Empty: the same place this page came from (the usual case).
// The desktop app is not served by it: there the open account (core/accounts.js, Settings → Servers & accounts) sets it.
const KEY = "calendar:server";
export const serverBase = () => (localStorage.getItem(KEY) ?? "").replace(/\/+$/, "");
export const setServerBase = (v) => localStorage.setItem(KEY, (v ?? "").trim());
// In the apps, no address means no server: the phone's own account (core/accounts.js). Nothing is asked then;
// Calendar works from what this device keeps, and what needs a server says so.
export const noServer = () => !!(window.calendarApp?.desktop || window.calendarApp?.android) && !serverBase();
// The connection to the server isn't encrypted: plain http to another computer (not this one). Passwords and the
// sign-in key would cross the network as plain text.
export function plainHttp() {
  const base = serverBase() || (window.calendarApp ? "" : location.href);
  if (!base) return false;
  try {
    const u = new URL(base, location.href);
    return u.protocol === "http:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname);
  } catch { return false; }
}
export const api = (p) => `${serverBase() ? serverBase() + "/" : ""}api/${p}`;

// Signing in: the server gives this device a key (token) that goes with every request.
const TOKEN = "calendar:token";
export const token = () => localStorage.getItem(TOKEN);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN, t) : localStorage.removeItem(TOKEN));
// An address for things that can't send the key in a header (live updates, downloads).
// A full address: one used in CSS (the wallpaper) would otherwise be read from the stylesheet's folder.
export const apiWithKey = (p) => new URL(api(p), location.href).href + (token() ? (p.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(token()) : "");
// Who is signed in: unknown (still asking), in, out (needs to sign in), setup (no account yet), away (no server answers).
export const session = reactive({ status: "unknown", user: null, mode: null, via: null });
// via: how the person got in: "password", "header" (a login service in front of Calendar) or "off" (sign-in turned off).

// The setup code a brand-new server asks for with the first account, only when its owner set CALENDAR_SETUP_CODE.
// needed: the server asks for one. wrong: the server said it doesn't match.
export const setup = reactive({ code: "", needed: false, wrong: false });

export async function call(p, opts = {}) {
  if (noServer()) throw Object.assign(new Error("no server"), { status: 0 });
  if (p === "auth/setup" && opts.body) { opts = { ...opts, body: { ...opts.body, code: setup.code } }; setup.wrong = false; }
  // (the device's own id: Settings > Devices, and this device's own reminder settings)
  const headers = { ...(opts.body !== undefined && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(token() ? { authorization: "Bearer " + token() } : {}), "x-calendar-device": deviceId };
  const res = await fetch(api(p), {
    ...opts,
    headers,
    body: opts.body === undefined ? undefined : opts.body instanceof Blob ? opts.body : JSON.stringify(opts.body),
  });
  if (res.status === 401 && !p.startsWith("auth/")) { session.status = "out"; session.user = null; }
  if (res.status === 403 && p === "auth/setup") setup.wrong = true;
  if (!res.ok) {
    const err = new Error(`server said ${res.status}`);
    err.status = res.status;
    err.data = await res.json().catch(() => ({}));
    throw err;
  }
  return res.json();
}

// One id per device, so a device ignores its own changes when the server announces them.
export const deviceId = localStorage.getItem("calendar:device") ?? (() => {
  const id = crypto.randomUUID();
  localStorage.setItem("calendar:device", id);
  return id;
})();
