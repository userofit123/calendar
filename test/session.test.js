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
