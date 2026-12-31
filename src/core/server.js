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

// How long a request may take before it counts as not answered. The server itself gives another calendar server 12
// seconds per question, and some things ask several; a file takes as long as the connection needs; an import writes
// its events one by one.
const LIMITS = [
  [/^calendar\/import/, 5 * 60_000],
  [/^(calendar\/(upload|export)|wallpaper)/, 2 * 60_000],
  [/^calendar\/(event|sources|browse|holidays)(\?|$)/, 60_000],
  [/^calendar\/events/, 20_000],
];
export const limitOf = (p) => LIMITS.find(([re]) => re.test(p))?.[1] ?? 30_000;
// Nobody knows whether it was done: the request got no answer, the calendar server behind it gave none in time, or a
// proxy in front of Calendar got none (a 502 or 504 of its own, without the reason Calendar's own answers give).
export const noAnswer = (e) => !e?.status || e.data?.error === "timeout" || ([502, 504].includes(e.status) && !e.data?.error);
// Why something wasn't done, in words, for every message about it (the server's own reasons: server/index.js).
const WHY = {
  "not-saved": "The server's disk may be full. Nothing was changed.",
  "accounts-damaged": "The server's account file is damaged. Open the server's address in a browser to see how to repair it.",
  unreachable: "The calendar server isn't answering.",
  login: "The calendar server refused the password.",
  locked: "Calendar can't open the password it saved. Remove the calendar, then add it again.",
};
export const whyNot = (e) => WHY[e?.data?.error] ?? (noAnswer(e) ? WHY.unreachable : "Try again in a moment.");

export async function call(p, opts = {}) {
  if (noServer()) throw Object.assign(new Error("no server"), { status: 0 });
  if (p === "auth/setup" && opts.body) { opts = { ...opts, body: { ...opts.body, code: setup.code } }; setup.wrong = false; }
  // (the device's own id: Settings > Devices, and this device's own reminder settings)
  const headers = { ...(opts.body !== undefined && !(opts.body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(token() ? { authorization: "Bearer " + token() } : {}), "x-calendar-device": deviceId };
  // (until the whole answer is in, not only its first line)
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), limitOf(p));
  try { return await ask(p, { ...opts, headers, signal: stop.signal }); }
  catch (e) { throw stop.signal.aborted && !e.status ? Object.assign(new Error("no answer in time"), { data: { error: "timeout" } }) : e; }
  finally { clearTimeout(timer); }
}
async function ask(p, opts) {
  const res = await fetch(api(p), {
    ...opts,
    body: opts.body === undefined ? undefined : opts.body instanceof Blob ? opts.body : JSON.stringify(opts.body),
  });
  if (res.status === 401 && !p.startsWith("auth/")) { session.status = "out"; session.user = null; }
  if (res.status === 403 && p === "auth/setup") setup.wrong = true;
  if (!res.ok) {
    const err = new Error(`server said ${res.status}`);
    err.status = res.status;
    err.data = await res.json().catch(() => ({}));
    // Calendar's own answer, not one of a proxy in front of it: the sign-in has ended (core/session.js clears the copy)
    if (res.status === 401 && err.data?.error === "sign-in") dispatchEvent(new Event("calendar:sign-in-ended"));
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
