import { test } from "node:test";
import assert from "node:assert/strict";

// Signing out on a device (src/core/session.js), with a browser's parts made up.
const store = { "calendar:token": "k" }, did = [];
const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
def("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] });
def("window", globalThis);
def("document", { hidden: false, addEventListener() {}, createElement: () => ({}) });
def("addEventListener", () => {});
def("location", { href: "http://calendar.local/", reload: () => did.push("reload") });
const sub = { unsubscribe: async () => did.push("unsubscribed") };
def("navigator", { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } });
def("Capacitor", { Plugins: { CalendarNotify: { setup: async (o) => did.push("alarms " + o.on) } } });
let answer = async () => { throw new Error("no network"); };
def("fetch", (...a) => answer(...a));
const { signOut, checkSession } = await import("../src/core/session.js");
const { notes, dismissToast } = await import("../src/stores/notes.js");

test("signing out ends this device's notifications, also when the server can't be reached", async () => {
  await signOut();
  assert.deepEqual(did, ["alarms false", "unsubscribed", "reload"]);
  assert.equal(store["calendar:token"], undefined);
});

test("a server that doesn't know the address: said once, with what to set", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  answer = async () => new Response(JSON.stringify({ error: "host-not-allowed", host: "calendar.example.com" }), { status: 403 });
  assert.equal(await checkSession(), "away");
  await checkSession();
  assert.equal(notes.toasts.length, 1);
  assert.match(notes.toasts[0].message, /calendar\.example\.com to ALLOWED_HOSTS/);
  dismissToast(notes.toasts[0].id);
});

test("signing out that the server didn't hear of is said after the page reloads; a key it no longer knew isn't", async () => {
  const reloaded = async () => { notes.toasts = []; await import(`../src/core/session.js?${Math.random()}`); return notes.toasts.map((t) => t.title); };
  for (const [how, said] of [[async () => { throw new Error("no network"); }, true], [async () => new Response("{}", { status: 500 }), true],
    [async () => new Response("{}", { status: 401 }), false], [async () => new Response("{}"), false]]) {
    answer = how;
    await signOut();
    assert.deepEqual(await reloaded(), said ? ["Signed out on this device only"] : []);
    assert.deepEqual(await reloaded(), []); // (once)
  }
});

test("a damaged account file: the server's reason, once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  notes.toasts = [];
  answer = async () => new Response(JSON.stringify({ error: "accounts-damaged" }), { status: 503 });
  assert.equal(await checkSession(), "away");
  await checkSession();
  assert.deepEqual(notes.toasts.map((n) => n.title), ["The server can't sign you in"]);
  assert.match(notes.toasts[0].message, /account file is damaged/);
  dismissToast(notes.toasts[0].id);
});

test("the desktop app's own server came back on another port: its key is still renewed there", async (t) => {
  t.after(() => { delete globalThis.calendarApp; delete store["calendar:server"]; });
  store["calendar:server"] = "http://127.0.0.1:2222";
  def("calendarApp", { desktop: true, local: { url: "http://127.0.0.1:1111", token: "old" }, localUrl: () => "http://127.0.0.1:2222", localSignIn: async () => ({ url: "http://127.0.0.1:2222", token: "new" }) });
  answer = async (_url, o) => new Response(JSON.stringify(o.headers.authorization === "Bearer new" ? { user: { id: "1" } } : {}));
  assert.equal(await checkSession(), "in");
  assert.equal(store["calendar:token"], "new");
});
