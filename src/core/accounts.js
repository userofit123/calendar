import { reactive } from "vue";
import { ACCOUNT_KEYS, refusedText } from "./session.js";
import { serverAddress, startState, baseFor, addServerTo, removeFrom, blockedMixed, cleanName, ownName } from "./serverList.js";

// Accounts, in the apps (desktop and Android): the app can hold several side by side and switch between them.
//  - local: everything stays on this device. In the desktop app that's the app's own server running inside the
//    app (desktop/local-server.js, handed over as window.calendarApp.local = { url, token }). On Android it's the
//    server's own code running inside the app, with its files kept on the phone (src/phone/, handed over the same way).
//  - server: a Calendar server somewhere else (the home server, a friend's…), signed in on the usual sign-in screen.
//  - here: a browser's own server, the site the page came from. A browser holds accounts too: it can add
//    other Calendar servers and switch to them in place. The page stays where it is; only the server it asks
//    (calendar:server) and the key it sends (calendar:token, a Bearer key, never a cookie) change.
// Only the open account's things are in the usual places (ACCOUNT_KEYS); the others wait in calendar:acct:<id>.
// Switching only leaves a note and reloads: the swap happens here on the next start, before any store reads
// anything, so what the closing page writes as it goes is kept with the account it belongs to.
const LIST = "calendar:accounts";
const SWITCH = "calendar:switch-to";
const stashKey = (id) => "calendar:acct:" + id;
const host = typeof window !== "undefined" ? window.calendarApp ?? null : undefined;
export const inApp = !!(host?.desktop || host?.android);
// The words for this device, in the local account's name and the notes about it.
export const thisDevice = host?.android ? "This phone" : "This computer";
const localServer = host?.local ?? null;
const newId = () => crypto.randomUUID();
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

// chosen: the person has said where this app points (this device or a server), on the first start's
// "Where should Calendar run?" screen (auth/ChooseWhere.vue) or by adding a server.
export const accounts = reactive({ list: [], active: null, chosen: false });
const save = () => localStorage.setItem(LIST, JSON.stringify({ list: accounts.list, active: accounts.active, chosen: accounts.chosen }));
export const activeAccount = () => accounts.list.find((a) => a.id === accounts.active) ?? null;

function stash(id) {
  const kept = {};
  for (const k of ACCOUNT_KEYS) { const v = localStorage.getItem(k); if (v !== null) kept[k] = v; localStorage.removeItem(k); }
  if (id) localStorage.setItem(stashKey(id), JSON.stringify(kept));
}
function unstash(id) {
  for (const [k, v] of Object.entries(read(stashKey(id)) ?? {})) if (ACCOUNT_KEYS.includes(k)) localStorage.setItem(k, v);
  localStorage.removeItem(stashKey(id));
}

if (host !== undefined) {
  const saved = read(LIST);
  Object.assign(accounts, startState({ saved, before: inApp ? localStorage.getItem("calendar:server") : null, inApp, newId, deviceName: thisDevice }));
  const was = saved?.active; // whose things are in the usual places now
  const want = localStorage.getItem(SWITCH);
  localStorage.removeItem(SWITCH);
  if (want && want !== was && accounts.list.some((a) => a.id === want)) {
    // The account being left keeps its things (unless it was just removed: then they go).
    stash(accounts.list.some((a) => a.id === was) ? was : null);
    unstash(want);
    accounts.active = want;
  }
  save();
  const acc = activeAccount();
  if (acc.kind === "local") {
    // Its port changes from start to start; the key is the local server's own person.
    // If it didn't start, the old address (a port something else may use now) and key are dropped: "Not connected".
    if (localServer) { localStorage.setItem("calendar:server", localServer.url); localStorage.setItem("calendar:token", localServer.token); }
    else { localStorage.removeItem("calendar:server"); localStorage.removeItem("calendar:token"); }
  } else if (baseFor(acc) !== "keep") localStorage.setItem("calendar:server", baseFor(acc));
}

// The app's own account (this computer or this phone): its person belongs to the app, so there's no signing out of it.
export const isLocalApp = () => inApp && activeAccount()?.kind === "local";

// This device can keep calendars on its own (the desktop app's server started; the Android app always can).
export const canKeepHere = () => inApp && !!localServer;
export const canAddLocal = () => canKeepHere() && !accounts.list.some((a) => a.kind === "local");

// The first start's question is still open (the apps only).
export const choosing = () => inApp && !accounts.chosen;
// "On this computer/phone": the account that's already open.
export function chooseHere() {
  if (!accounts.list.some((a) => a.kind === "local")) return addLocal();
  accounts.chosen = true;
  save();
  if (activeAccount()?.kind !== "local") switchTo(accounts.list.find((a) => a.kind === "local").id);
}

export function switchTo(id) {
  if (id === accounts.active) return;
  localStorage.setItem(SWITCH, id);
  location.reload();
}

export function addLocal() {
  if (!canAddLocal()) return;
  const acc = { id: newId(), kind: "local", name: thisDevice };
  accounts.list.push(acc);
  accounts.chosen = true;
  save();
  switchTo(acc.id);
}

// "192.0.2.10:8080", "home.example" or "https://home.example/dash/" → a full address (core/serverList.js).
export { serverAddress };

// Checks that a Calendar server answers there, then opens it (its sign-in screen comes up). Throws a plain reason.
// The check sends nothing of this device's: no key, no cookies.
export async function addServer(input) {
  const { list, url } = addServerTo(accounts.list, input, newId);
  if (blockedMixed(location.protocol, url, inApp))
    throw new Error(`${url} uses http, and this page is on https, so the browser won't let Calendar talk to it. Give that server an https address (through your reverse proxy), or open this server by its http address.`);
  let s;
  try {
    const r = await fetch(url + "/api/auth/status", { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(8000) });
    s = await r.json();
  } catch { throw new Error(`Nothing answered at ${url}. Check the address, and that ${thisDevice.toLowerCase()} can reach it.`); }
  if (s?.error === "host-not-allowed") throw new Error(`That server doesn't know this address. ${refusedText(s.host)}`);
  if (!s || typeof s.mode !== "string") throw new Error(`Something answered at ${url}, but it isn't a Calendar server.`);
  accounts.list = list;
  accounts.chosen = true;
  save();
  switchTo(list[list.length - 1].id);
}

export function renameAccount(id, name) {
  const acc = accounts.list.find((a) => a.id === id);
  if (!acc || !cleanName(name)) return;
  acc.name = cleanName(name);
  save();
}
// The server's own name, once known, for an account nobody named (core/servers.js).
export function noteOwnName(name, host) {
  const next = ownName(accounts.list, accounts.active, name, host);
  if (next !== accounts.list) { accounts.list = next; save(); }
}

// Takes it off this device. A server account's things stay on its server; the local account's data stays in the
// app's folder, and comes back when this computer is added again. A browser's own server stays.
export function removeAccount(id) {
  const { list, open } = removeFrom(accounts.list, id, accounts.active);
  if (list === accounts.list) return;
  accounts.list = list;
  localStorage.removeItem(stashKey(id));
  save();
  if (open) switchTo(open);
}
