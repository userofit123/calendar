import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { swaps } from "./standIns.js";

// A calendar kept on the phone: the page's own reminders code (src/core/reminders.js) asks the server inside the app, and
// what it hands to Android is read from a stand-in for the CalendarNotify plugin.
const SRC = fileURLToPath(new URL("../src/", import.meta.url));

test("on this phone: a week of reminders is handed to Android", async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "phone-rem-")), "app.mjs");
  await build({
    stdin: { contents: 'export { answer } from "./phone/server.js"; export * from "./core/reminders.js"; export { session } from "./core/server.js";', resolveDir: SRC },
    bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], outfile: out, logLevel: "silent",
    define: { "import.meta.env.VITE_APP_VERSION": '"1.0.0"', "import.meta.env.PROD": "true", "import.meta.env.MODE": '"android"', "process.env.NODE_ENV": '"production"',
      __VUE_OPTIONS_API__: "false", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
    plugins: [await swaps("android")],
  });
  const store = { "calendar:reminders": "on", "calendar:server": "https://phone.invalid" }, asked = {};
  const page = new EventTarget();
  const plugin = { state: async () => ({ perm: "granted", exact: true }), setup: async (o) => { asked.setup = o; }, schedule: async (o) => { asked.schedule = o; } };
  globalThis.window = globalThis;
  // the phone's storage (src/phone/fs.js), empty and forgetful
  const soon = (o, name, result) => { setTimeout(() => { o.result = result; o[name]?.(); }); return o; };
  const table = { getAll: () => soon({}, "onsuccess", []), getAllKeys: () => soon({}, "onsuccess", []), get: () => soon({}, "onsuccess"), put: () => soon({}, "onsuccess"), delete: () => soon({}, "onsuccess") };
  globalThis.indexedDB = { open: () => soon({}, "onsuccess", { createObjectStore() {}, transaction: () => soon({ objectStore: () => table }, "oncomplete") }) };
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  globalThis.document = Object.assign(page, { hidden: false, documentElement: { dataset: {}, classList: { toggle() {}, add() {} } } });
  globalThis.location ??= new URL("https://localhost/");
  globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
  globalThis.Capacitor = { getPlatform: () => "android", Plugins: { CalendarNotify: plugin } };
  globalThis.calendarApp = { android: true };
  globalThis.calendarPhone = { url: "https://phone.invalid", token: "phone" };
  const app = await import(pathToFileURL(out).href);
  globalThis.fetch = async (u, init) => { const x = new URL(String(u)); return app.answer(x.pathname, x.search, init); };

  const day = 86400e3, stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
  const event = (uid, at) => ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 3600e3)}`, `SUMMARY:${uid}`, "END:VEVENT"].join("\r\n");
  const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${event("soon", Date.now() + 7200e3)}\r\n${event("in six days", Date.now() + 6 * day)}\r\n${event("in nine days", Date.now() + 9 * day)}\r\nEND:VCALENDAR\r\n`;
  const added = await app.answer("/api/calendar/upload", "", { method: "POST", body: JSON.stringify({ name: "Mine", ics: text }) });
  assert.equal(added.status, 200, await added.text());
  app.session.status = "in";
  await app.startReminders();
  app.stopReminders();
  assert.equal(asked.setup?.on, true);
  assert.deepEqual(asked.schedule?.reminders.filter((r) => r.kind === "reminder").map((r) => r.title), ["soon", "in six days"]);
});
