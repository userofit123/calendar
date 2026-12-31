import { api, call, token, setToken, session, setServerBase, serverBase, noServer, setup, whyNot } from "./server.js";
import { toast } from "../stores/notes.js";
import { forgetPlaces } from "./places.js";

// Signing in and out. A device remembers who used it last: when someone else signs in,
// the previous person's setup is cleared from this device first.
const LAST = "calendar:user";
// Kept on this device per person; cleared when another person signs in, and on sign-out.
const COPY = "calendar:offline"; // last month to next month, for when the server can't be reached (CalendarApp.vue)
const PERSONAL = ["calendar:theme", "calendar:view", "calendar:cal-side", COPY];
const WIPE = "calendar:wipe";
// What one account (core/accounts.js) keeps apart from the others: the personal keys, plus where its server is,
// this device's key for it, and who used it last.
export const ACCOUNT_KEYS = [...PERSONAL, "calendar:server", "calendar:token", LAST];
const wipe = () => { PERSONAL.forEach((k) => localStorage.removeItem(k)); forgetPlaces(); };

// Runs before any store reads this device's copy (this module is imported first): a sign-out or a change
// of person asked for a clean start, and anything a closing page wrote back afterwards is dropped here.
const LEFT_IN = "left-in"; // signed out here, but the server never heard of it: this device's key still works there
const clean = localStorage.getItem(WIPE);
if (clean) { wipe(); localStorage.removeItem(WIPE); }
if (clean === LEFT_IN) toast("Signed out on this device only", { message: "The server didn't answer. Sign this device out under Settings > Devices on another device.", level: "warn", life: 60_000 });

function startOver(why = "1") {
  wipe();
  localStorage.setItem(WIPE, why);
  location.reload();
}

// The server says this device's sign-in has ended (signed out from another device, or not used for 90 days): what this
// device keeps of the calendar goes too, as whoever holds it may not be its person. How it looks stays. Only on
// Calendar's own clear answer: no answer, or one from something in between, changes nothing.
const ended = () => { if (!ownServer()) { localStorage.removeItem(COPY); forgetPlaces(); } };
addEventListener("calendar:sign-in-ended", ended);

// The desktop app's own server is the one asked: its person belongs to the app, which signs them in by itself.
const ownServer = () => { const h = window.calendarApp; return !!(h?.desktop && h.localSignIn && serverBase() && serverBase() === h.localUrl()); };
// The desktop app's local account (core/accounts.js) whose key stopped working: the app signs its person in again.
// (Not imported from accounts.js: that module needs this one loaded first.)
let healed = false;
async function healLocal() {
  if (healed || !ownServer()) return false;
  healed = true;
  const fresh = await window.calendarApp.localSignIn().catch(() => null);
  if (!fresh?.token) return false;
  setToken(fresh.token);
  return true;
}

// A server with sign-in off answers only to names it knows (server/auth.js hostList). Said once, by the page itself: an
// installed Calendar opens from its own copy, so the server's page that says the same is never seen there.
export const refusedText = (host) => `Add ${host} to ALLOWED_HOSTS in the server's settings and start it again. Its IP address works without that.`;
const told = new Set();
function tellOnce(title, message) {
  if (told.has(title)) return;
  told.add(title);
  toast(title, { message, level: "warn", life: 60_000 });
}

let retry;
export async function checkSession() {
  clearTimeout(retry);
  if (noServer()) return (session.status = "away");
  try {
    const res = await fetch(api("auth/status"), { headers: token() ? { authorization: "Bearer " + token() } : {}, signal: AbortSignal.timeout?.(10_000) } /* (a server that never answers counts as away: never a blank window) */);
    if (res.status === 403) { const no = await res.json(); if (no.error === "host-not-allowed") tellOnce("The server doesn't know this address", refusedText(no.host)); }
    if (res.status === 503) { const data = await res.json(); if (data.error === "accounts-damaged") tellOnce("The server can't sign you in", whyNot({ data })); }
    if (!res.ok) throw new Error();
    const s = await res.json();
    session.mode = s.mode;
    session.via = s.via ?? (s.mode === "off" ? "off" : "password");
    if (s.user) {
      // Signed in by a login service (or with sign-in off): no sign-in screen ran, so the check for
      // "someone else used this device" happens here.
      const last = localStorage.getItem(LAST);
      if (last && last !== s.user.id) { localStorage.setItem(LAST, s.user.id); return startOver(); }
      localStorage.setItem(LAST, s.user.id);
      Object.assign(session, { status: "in", user: s.user });
    } else if (!s.setup && (await healLocal())) return checkSession();
    else { if (s.mode === "on" && !s.setup) ended(); session.status = s.setup ? "setup" : "out"; setup.needed = !!s.code; }
  } catch {
    // No server answers (offline, or the preview): work with what this device already has,
    // and keep asking, so everything comes back by itself when the server does.
    session.status = "away";
    retry = setTimeout(checkSession, 15_000);
  }
  return session.status;
}
addEventListener("online", () => { if (session.status === "away") checkSession(); });

// first: making the very first account. Throws with a plain reason.
export async function signIn(name, password, { first = false, server } = {}) {
  if (server !== undefined) setServerBase(server);
  try {
    const r = await call(first ? "auth/setup" : "auth/login", { method: "POST", body: { name, password } });
    setToken(r.token);
    const last = localStorage.getItem(LAST);
    localStorage.setItem(LAST, r.user.id);
    if (last && last !== r.user.id) return startOver();
    Object.assign(session, { status: "in", user: r.user });
  } catch (e) {
    throw new Error(e.status === 401 ? "That name and password don't match."
      : e.status === 429 ? "Too many tries. Wait a minute, then try again."
      : e.status === 400 ? "Use a name, and a password of at least 8 characters."
      : e.status === 409 ? "This server already has an account. Sign in instead."
      : "Couldn't reach the server. Check the address and try again.");
  }
}

// This device's notifications end with the sign-in, also when the server can't be reached to hear of it: the browser's
// subscription, and the alarms the Android app has set. (Signing in again turns them back on: core/reminders.js.)
async function endNotifications() {
  await window.Capacitor?.Plugins?.CalendarNotify?.setup({ on: false });
  const reg = await navigator.serviceWorker?.getRegistration();
  await (await reg?.pushManager?.getSubscription())?.unsubscribe();
}
export async function signOut(everywhere = false) {
  // (at most 3 seconds: a slow push service must not hold up signing out)
  const ended = Promise.race([endNotifications().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  // (a key the server no longer knows, 401, is signed out already)
  const heard = await call("auth/logout", { method: "POST", body: { everywhere } }).then(() => true, (e) => e.status === 401);
  await ended;
  setToken(null);
  localStorage.removeItem(LAST);
  startOver(heard ? undefined : LEFT_IN);
}
