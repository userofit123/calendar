import { reactive } from "vue";
import { call, session, serverBase, token, noServer, deviceId } from "./server.js";
import { toast } from "../stores/notes.js";
import { saver } from "./save.js";

// Reminders on this device. The server works out when each one goes off (server/reminders.js); how it reaches this
// device depends on where Calendar runs:
// - "push": a browser or installed web app on https (or this computer's own address): the server sends each one by
//   Web Push, so it shows even while Calendar is closed (public/sw-push.js shows it).
// - "page": a browser that can show notifications but has no Web Push: shown while Calendar is open in a tab.
// - "inpage": a browser that can't show notifications at all (a page on plain http on the home network): shown inside
//   Calendar while it is open.
// - "desktop": the desktop app shows the system's own notifications, while it runs (it can keep running when its
//   window is closed: Settings → Notifications).
// - "android": the Android app sets the phone's own alarms for them, and looks for new ones every 15 minutes or so
//   while closed (CalendarNotifyPlugin.java).
// Whether this device shows them is its own choice (kept here); the usual reminders and which calendars remind are
// this device's own too, kept on the server by the device's id (server/reminders.js) so Settings > Devices can show them.
const ON = "calendar:reminders";
const FIRED = "calendar:reminders-fired";
const plugin = () => window.Capacitor?.Plugins?.CalendarNotify ?? null;
const desktop = () => (window.calendarApp?.desktop ? window.calendarApp : null);

export function how() {
  if (window.calendarApp?.android) return plugin() ? "android" : "inpage";
  if (desktop()) return desktop().notify ? "desktop" : "inpage";
  const notes = "Notification" in window && window.isSecureContext;
  // Push needs the service worker, which only the built app has (not the dev server or the demo).
  const sw = import.meta.env.PROD && import.meta.env.MODE !== "demo";
  if (notes && sw && "serviceWorker" in navigator && "PushManager" in window) return "push";
  return notes ? "page" : "inpage";
}

export const remind = reactive({
  settings: null, // { timed: [min], allDay: [min], off: [calendar ids], tz, pushKey }
  on: localStorage.getItem(ON) === "on",
  how: "inpage",
  perm: "default", // the system's permission: granted, denied, default (not asked yet)
  exact: true, // Android: exact alarms allowed
  busy: false,
  error: "",
  upcoming: [], // the next ones, for Settings
  ahead: 24, // how many hours ahead they were looked for
});

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
export async function loadSettings() {
  if (noServer()) return null;
  try {
    await change(null, { by: () => call("reminders/settings") });
    // the server works out whole-day reminders on the person's clock
    if (remind.settings.tz !== tz() && remind.on) saveSettings({ tz: tz() }).catch(() => {}); // (asked again next time)
  } catch { /* the calendar says when the server is away */ }
  return remind.settings;
}
// patch: as in core/save.js. Throws when it wasn't saved.
const change = saver(async (patch, kept) => ({ ...kept, ...(await call("reminders/settings", { method: "PUT", body: patch })) }), (v) => (remind.settings = v));
export async function saveSettings(patch) { await change(patch); sync(); }

async function permission() {
  if (remind.how === "android") { const s = await plugin().state(); remind.exact = s.exact !== false; return s.perm; }
  if (remind.how === "push" || remind.how === "page") return Notification.permission;
  return "granted";
}

// Web Push: this browser's subscription, kept on the server.
async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const key = remind.settings?.pushKey;
  if (!key) throw new Error("no key");
  const want = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  // made with another server's key (another account): made again
  const has = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && has && (has.length !== want.length || has.some((b, i) => b !== want[i]))) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  await call("reminders/push", { method: "POST", body: { subscription: sub.toJSON() } });
  return sub;
}
// Throws when the server still has it: reminders would go on coming. (Once the server has let go of it, nothing comes.)
async function unsubscribe() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await call("reminders/push", { method: "DELETE", body: { endpoint: sub.endpoint } });
  await sub.unsubscribe().catch(() => {});
}

// Turn them on for this device: asks the system first where it has to.
export async function turnOn() {
  remind.busy = true; remind.error = "";
  try {
    if (!remind.settings) await loadSettings();
    if (remind.how === "android") remind.perm = (await plugin().request()).perm;
    else if (remind.how === "push" || remind.how === "page") remind.perm = await Notification.requestPermission();
    else remind.perm = "granted";
    if (remind.perm !== "granted") { remind.error = "denied"; return; }
    if (remind.how === "push") await subscribe();
    if (remind.settings && remind.settings.tz !== tz()) await saveSettings({ tz: tz() });
    remind.on = true;
    localStorage.setItem(ON, "on");
    await sync();
  } catch { remind.error = "failed"; }
  finally { remind.busy = false; }
}
export async function turnOff() {
  remind.busy = true;
  try {
    if (remind.how === "push") await unsubscribe();
    remind.on = false;
    localStorage.setItem(ON, "off");
    clearTimers();
    if (remind.how === "android") await plugin().setup({ on: false });
  } finally { remind.busy = false; }
}

// A test, the way real ones come here.
export async function test() {
  const r = { id: "test", title: "Calendar", body: "Reminders will show like this." };
  if (remind.how === "push") {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    const { sent } = await call("reminders/test", { method: "POST", body: { endpoint: sub?.endpoint } });
    if (!sent) throw new Error("not sent");
  } else show(r);
}

// ---- Showing them while Calendar is open ----
let timers = [];
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
const fired = () => { try { return JSON.parse(localStorage.getItem(FIRED)) ?? []; } catch { return []; } };
function markFired(id) { localStorage.setItem(FIRED, JSON.stringify([id, ...fired().filter((x) => x !== id)].slice(0, 300))); }

async function show(r) {
  const tag = "reminder-" + r.id;
  if (remind.how === "desktop") return desktop().notify({ id: r.id, title: r.title, body: r.body });
  if (remind.how === "android") return plugin().show({ id: r.id, title: r.title, body: r.body, at: r.start ?? Date.now() });
  if (remind.how === "push" || remind.how === "page") {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) return reg.showNotification(r.title, { body: r.body, tag, icon: "icon-192.png" });
    return new Notification(r.title, { body: r.body, tag });
  }
  toast(r.title, { message: r.body || "Reminder", life: 60_000, level: "info" });
}

// The next day's reminders, asked again every 10 minutes, when a calendar changes and when the settings change.
// Android: handed to the phone, which sets its own alarms (they go off with the app closed). Push: the server sends
// them, so nothing is set here. Elsewhere: set here, shown while Calendar is open.
let every = null;
export async function sync() {
  clearTimers();
  if (!remind.on || session.status !== "in" || noServer()) return;
  const now = Date.now();
  let list = [];
  // the phone's own account: nothing can look again while the app is closed, so a week's alarms are set at once
  const own = !!window.calendarPhone && serverBase() === window.calendarPhone.url;
  const span = own && remind.how === "android" ? 7 * 24 : 24;
  try { list = (await call(`reminders?from=${now - 60_000}&to=${now + span * 3600_000}`)).reminders ?? []; } catch { return; }
  remind.upcoming = list.filter((r) => r.at > now).slice(0, 5);
  remind.ahead = span;
  if (remind.how === "android") {
    // its 15-minute look asks the server; the phone's own account has none to ask
    const server = own ? "" : serverBase() || location.origin;
    await plugin().setup({ server, token: own ? "" : token() ?? "", device: deviceId, on: true });
    await plugin().schedule({ reminders: list.filter((r) => r.at > now - 60_000).slice(0, 200) });
    return;
  }
  if (remind.how === "push") return;
  const done = new Set(fired());
  for (const r of list) {
    if (done.has(r.id)) continue;
    const wait = r.at - Date.now();
    if (wait < -5 * 60_000) continue;
    timers.push(setTimeout(() => { if (!fired().includes(r.id)) { markFired(r.id); show(r); } }, Math.max(0, wait)));
  }
}

export async function startReminders() {
  remind.how = how();
  try { remind.perm = await permission(); } catch { remind.perm = "default"; }
  // allowed before, taken back in the system's settings since: off here too
  if (remind.on && remind.perm === "denied") remind.on = false;
  await loadSettings();
  // a browser that had them on keeps its subscription up to date with this server
  if (remind.on && remind.how === "push") subscribe().catch(() => {});
  await sync();
  clearInterval(every);
  every = setInterval(sync, 10 * 60_000);
  addEventListener("calendar:calendar", sync);
  document.addEventListener("visibilitychange", onShown);
}
const onShown = () => { if (!document.hidden) sync(); };
export function stopReminders() { clearInterval(every); clearTimers(); removeEventListener("calendar:calendar", sync); document.removeEventListener("visibilitychange", onShown); }
