// Reminders shown by the page itself, while Calendar is open in a tab (src/core/reminders.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
let store = {};
def("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] });
def("window", globalThis);
def("document", { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => ({}) });
def("location", { href: "http://calendar.local/", origin: "http://calendar.local", reload() {} });
def("navigator", {});
const heard = {};
def("addEventListener", (what, fn) => (heard[what] = fn)); def("removeEventListener", (what) => delete heard[what]);
def("isSecureContext", true);
let list = [];
def("fetch", async (url) => new Response(JSON.stringify(/reminders\?/.test(url) ? { reminders: list } : { timed: [10], tz: Intl.DateTimeFormat().resolvedOptions().timeZone })));

// (as a browser gets it: Vite fills in import.meta.env)
const { outputFiles: [js] } = await build({ bundle: true, write: false, format: "esm", define: { "import.meta.env.PROD": "false", "import.meta.env.MODE": '"test"' }, logLevel: "error",
  stdin: { resolveDir: process.cwd(), contents: 'export * from "./src/core/reminders.js"; export { session } from "./src/core/server.js"; export { notes } from "./src/stores/notes.js";' } });
const page = () => import(`data:text/javascript;base64,${Buffer.from(js.contents).toString("base64")}#${Math.random()}`);

const MIN = 60_000, NOW = Date.UTC(2027, 0, 5, 9);
const settle = () => new Promise((r) => setImmediate(r)).then(() => new Promise((r) => setImmediate(r)));
// A page just opened by someone signed in. asks: what the browser says to "may it show notifications?", null: it can't at all.
async function open(t, asks, kept = {}) {
  store = kept;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const shown = [];
  if (asks) def("Notification", Object.assign(class { constructor(title, o) { shown.push(`${title}: ${o.body}`); } }, { permission: "default", requestPermission: async () => asks }));
  else delete globalThis.Notification;
  const p = await page();
  p.session.status = "in";
  await p.startReminders();
  await settle();
  t.after(() => p.stopReminders());
  const pass = async (min) => { t.mock.timers.tick(min * MIN); await settle(); };
  return { p, shown, pass };
}
const due = (id, min) => ({ id, at: NOW + min * MIN, title: id, body: "at 9:20" });

test("a reminder shows when it is due, once, also when the calendar is read again meanwhile", async (t) => {
  list = [due("Dentist", 5), due("Bus", 8)];
  const { p, shown, pass } = await open(t, "granted");
  await pass(6);
  assert.deepEqual(shown, [], "nothing before they are turned on");
  await p.turnOn();
  await pass(0);
  assert.equal(p.remind.on, true);
  assert.deepEqual(shown, ["Dentist: at 9:20"], "just missed: shown at once");
  heard["calendar:calendar"](); await settle();
  await pass(1); assert.equal(shown.length, 1);
  await pass(1); assert.deepEqual(shown, ["Dentist: at 9:20", "Bus: at 9:20"]);
  await pass(30); assert.equal(shown.length, 2);
});

test("one missed by more than five minutes isn't shown any more, and none is once they are turned off", async (t) => {
  list = [due("Old", -6), due("Soon", 5)];
  const { p, shown, pass } = await open(t, "granted", { "calendar:reminders": "on" });
  await pass(0);
  assert.deepEqual(shown, []);
  await p.turnOff();
  await pass(20);
  assert.deepEqual(shown, []);
});

test("a new event's reminder is picked up while the page stays open", async (t) => {
  list = [];
  const { p, shown, pass } = await open(t, "granted", { "calendar:reminders": "on" });
  assert.equal(p.remind.on, true);
  list = [due("New", 15)];
  await pass(10); await pass(5);
  assert.deepEqual(shown, ["New: at 9:20"]);
});

test("not allowed by the browser: they stay off, and it says so", async (t) => {
  const { p } = await open(t, "denied");
  await p.turnOn();
  assert.deepEqual([p.remind.on, p.remind.error, store["calendar:reminders"]], [false, "denied", undefined]);
});

test("a browser that can't show notifications gets them inside Calendar", async (t) => {
  list = [due("Dentist", 1)];
  const { p, pass } = await open(t, null);
  await p.turnOn();
  await pass(1);
  assert.deepEqual(p.notes.toasts.map((n) => [n.title, n.message]), [["Dentist", "at 9:20"]]);
});
