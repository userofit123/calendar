import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createAuth } from "../server/auth.js";
import { createReminders } from "../server/reminders.js";
import { createDevices } from "../server/devices.js";

// Settings > Devices: each device (the page's own id) is listed while it's signed in, can be named and signed out,
// and has its own reminders.
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-dev-"));
const PHONE = "phone-1234-abcd", LAPTOP = "laptop-5678-efgh";
function setup(mode = "on") {
  const d = dir(), auth = createAuth(d, { mode, log: () => {}, say: () => {} });
  const at = Date.UTC(2027, 0, 5, 9);
  const calendar = { events: async () => ({ events: [{ uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at }, { uid: "b", src: "s2", title: "Gym", at, end: at + 3600e3, rid: at }] }) };
  const reminders = createReminders(d, { calendar, look: 0 });
  const devices = createDevices(d, { auth, reminders });
  // a request as the server makes it: who's asking from the key, the device's id from its header
  const call = (routes, key, { dev, token, body, query = "" } = {}) => new Promise((resolve) => {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), { headers: { ...(dev ? { "x-calendar-device": dev } : {}), ...(token ? { authorization: "Bearer " + token } : {}) }, socket: { remoteAddress: "10.0.0.9" } });
    const url = new URL("http://x/" + query);
    req.user = auth.who(req, url);
    if (req.user) devices.touch(req);
    routes[key](req, {}, url, (_, code, data) => resolve({ code, data }));
  });
  return { auth, reminders, devices, call, at };
}

test("devices: each signed-in device is listed, can be renamed and signed out, but not this one", async () => {
  const { auth, devices, call } = setup();
  const made = await call(auth.routes, "POST /api/auth/setup", { dev: PHONE, body: { name: "owner", password: "correct horse" } });
  const phone = made.data.token;
  const laptop = (await call(auth.routes, "POST /api/auth/login", { dev: LAPTOP, body: { name: "owner", password: "correct horse" } })).data.token;
  await call(devices, "POST /api/devices/me", { dev: PHONE, token: phone, body: { name: "Android phone", kind: "app", platform: "android", app: "android", version: "0.3.9" } });
  await call(devices, "POST /api/devices/me", { dev: LAPTOP, token: laptop, body: { name: "Chrome on Linux", kind: "browser", platform: "linux", browser: "Chrome" } });
  let list = (await call(devices, "GET /api/devices", { dev: PHONE, token: phone })).data.devices;
  assert.deepEqual(list.map((d) => [d.name, d.me, d.signOut]), [["Android phone", true, false], ["Chrome on Linux", false, true]]);
  assert.equal(list[0].version, "0.3.9");
  assert.equal((await call(devices, "PATCH /api/devices", { dev: PHONE, token: phone, query: "?id=" + LAPTOP, body: { name: "Work laptop" } })).code, 200);
  assert.equal((await call(devices, "DELETE /api/devices", { dev: PHONE, token: phone, query: "?id=" + PHONE })).code, 400, "this device signs out under Account");
  assert.equal((await call(devices, "GET /api/devices", { dev: PHONE, token: phone })).data.devices[1].name, "Work laptop");
  assert.equal((await call(devices, "DELETE /api/devices", { dev: PHONE, token: phone, query: "?id=" + LAPTOP })).code, 200);
  assert.equal(auth.who({ headers: { authorization: "Bearer " + laptop } }, new URL("http://x/")), null, "the laptop's key stopped working");
  list = (await call(devices, "GET /api/devices", { dev: PHONE, token: phone })).data.devices;
  assert.deepEqual(list.map((d) => d.name), ["Android phone"]);
});

test("devices: a sign-in from before devices had ids is listed, and can be signed out", async () => {
  const { auth, devices, call } = setup();
  const phone = (await call(auth.routes, "POST /api/auth/setup", { dev: PHONE, body: { name: "owner", password: "correct horse" } })).data.token;
  const old = (await call(auth.routes, "POST /api/auth/login", { body: { name: "owner", password: "correct horse" } })).data.token; // no device id
  const list = (await call(devices, "GET /api/devices", { dev: PHONE, token: phone })).data.devices;
  const o = list.find((d) => d.old);
  assert.ok(o?.id.startsWith("s:"));
  assert.equal((await call(devices, "DELETE /api/devices", { dev: PHONE, token: phone, query: "?id=" + o.id })).code, 200);
  assert.equal(auth.who({ headers: { authorization: "Bearer " + old } }, new URL("http://x/")), null);
});

test("devices: each device has its own reminders, set from that device", async () => {
  const { reminders, call, auth, at } = setup("off");
  await call(reminders, "PUT /api/reminders/settings", { dev: PHONE, body: { off: ["s2"], timed: [10] } });
  await call(reminders, "PUT /api/reminders/settings", { dev: LAPTOP, body: { off: ["s1"], timed: [30] } });
  const get = async (dev) => (await call(reminders, "GET /api/reminders", { dev, query: `?from=${at - 3600e3}&to=${at}` })).data.reminders.map((r) => [r.title, r.min]);
  assert.deepEqual(await get(PHONE), [["Dentist", 10]]);
  assert.deepEqual(await get(LAPTOP), [["Gym", 30]]);
  assert.deepEqual(reminders.summary("me", PHONE), { push: false, calendarsOff: 1, timed: [10], allDay: reminders.summary("me", "x-none-1234").allDay });
  reminders.forgetDevice("me", PHONE);
  assert.equal(reminders.summary("me", PHONE).calendarsOff, 0, "a signed-out device's own settings go");
  assert.equal(auth.off, true);
});
