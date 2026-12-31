import { test, after } from "node:test";
import assert from "node:assert/strict";

// Signing out on a device (src/core/session.js), with a browser's parts made up.
const store = { "calendar:token": "k" }, did = [];
const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
def("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] });
def("window", globalThis);
def("document", { hidden: false, addEventListener() {}, createElement: () => ({}) });
const heard = {};
def("addEventListener", (what, fn) => (heard[what] = fn));
def("dispatchEvent", (e) => heard[e.type]?.(e));
def("location", { href: "http://calendar.local/", reload: () => did.push("reload") });
const sub = { unsubscribe: async () => did.push("unsubscribed") };
def("navigator", { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } });
def("Capacitor", { Plugins: { CalendarNotify: { setup: async (o) => did.push("alarms " + o.on) } } });
let answer = async () => { throw new Error("no network"); };
def("fetch", (...a) => answer(...a));
const { signOut, checkSession } = await import("../src/core/session.js");
const { call, session } = await import("../src/core/server.js");
const { rememberPlace, placeOf, setArea, myArea, setAreaAuto, areaAuto } = await import("../src/core/places.js");
const { notes, dismissToast } = await import("../src/stores/notes.js");
const noNotes = () => notes.toasts.forEach((n) => dismissToast(n.id)); // (with their timers, or the test waits for those)
after(noNotes);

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
  const reloaded = async () => { noNotes(); await import(`../src/core/session.js?${Math.random()}`); return notes.toasts.map((t) => t.title); };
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
  noNotes();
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

// what a device keeps of the calendar: the saved copy, the places looked up, the area. left(): which are still there
const COPIES = ["calendar:offline", "calendar:places", "calendar:area", "calendar:area-auto"];
function keepCopies() {
  Object.assign(store, { "calendar:offline": "{}", "calendar:token": "k", "calendar:theme": "{}" });
  setArea({ lat: 1, lon: 2, name: "Here" }); setAreaAuto(true); rememberPlace("Hall", { lat: 1, lon: 2 });
}
const left = () => COPIES.filter((k) => store[k] !== undefined);
const json = (status, body) => async () => new Response(JSON.stringify(body), { status });

test("the sign-in ended (signed out elsewhere, or not used for 90 days): the device's copy goes, its look stays", async () => {
  for (const [how, ask] of [[json(401, { error: "sign-in" }), () => call("calendar/events").catch(() => {})], [json(200, { mode: "on", setup: false, user: null }), checkSession]]) {
    keepCopies();
    answer = how;
    await ask();
    assert.equal(session.status, "out");
    assert.deepEqual(left(), []);
    assert.deepEqual([myArea(), areaAuto.on, placeOf("Hall")], [null, false, undefined]);
    assert.equal(store["calendar:theme"], "{}");
  }
});

test("no answer, or one that isn't clear, leaves the device's copy", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = async () => new Response("<h1>Sign in to the network</h1>", { status: 401 });
  for (const how of [async () => { throw new Error("no network"); }, page, json(401, { error: "proxy" }), json(403, { error: "host-not-allowed" }), json(503, { error: "accounts-damaged" }), json(200, {}), json(200, { mode: "on", setup: true, user: null })]) {
    keepCopies();
    answer = how;
    await call("calendar/events").catch(() => {});
    await checkSession();
    assert.deepEqual(left(), COPIES);
  }
});

test("signing out also takes the places looked up and the area", async () => {
  keepCopies();
  answer = json(200, {});
  await signOut();
  assert.deepEqual(left(), []);
});
