import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { savedFile, writeWhole, isObject } from "../server/saved.js";
import { createAuth, ensurePassword } from "../server/auth.js";
import { createReminders } from "../server/reminders.js";
import { createDevices } from "../server/devices.js";
import { createPrioreKeys } from "../server/prioreKeys.js";
import { createRelease } from "../server/release.js";
import { loadKeys } from "../server/webpush.js";
import { secretBox } from "../server/secrets.js";

// The files the server saves: damaged on purpose, on a full disk (stood in for by a folder nothing can be written to),
// and with the secret key gone.
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-saved-"));
const root = process.getuid?.() === 0; // root reads and writes anything: nothing to see there
const DAMAGE = {
  empty: (f) => fs.writeFileSync(f, ""),
  "cut in half": (f) => { const t = fs.readFileSync(f); fs.writeFileSync(f, t.subarray(0, t.length >> 1)); },
  zeros: (f) => fs.writeFileSync(f, Buffer.alloc(fs.statSync(f).size)),
  "the wrong type": (f) => fs.writeFileSync(f, "\"text\""),
  "null in it": (f) => fs.writeFileSync(f, "null"),
  missing: (f) => fs.rmSync(f),
  "a folder": (f) => { fs.rmSync(f); fs.mkdirSync(f); },
  ...(root ? {} : { "no permission": (f) => fs.chmodSync(f, 0) }),
};
const aside = (d, n) => fs.readdirSync(d).filter((f) => f.startsWith(n + ".broken-"));
// Runs fn without the log's lines on the screen, and gives them back.
function quietly(fn) {
  const lines = [], was = [console.error, console.warn];
  console.error = console.warn = (...a) => lines.push(a.join(" "));
  try { return { out: fn(), log: lines.join("\n") }; } finally { [console.error, console.warn] = was; }
}

test("a saved file: whatever happens to it, the copy is used, the log says so and the damaged one is kept", () => {
  for (const [how, damage] of Object.entries(DAMAGE)) {
    const d = tmp(), f = path.join(d, "x.json"), open = () => savedFile(f, { ok: isObject });
    assert.equal(open().read(), undefined, "nothing saved yet");
    open().write({ n: 1 }); open().write({ n: 2 });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    damage(f);
    const { out, log } = quietly(() => open().read());
    assert.deepEqual(out, { n: 2 }, how);
    assert.match(log, /x\.json/, how);
    assert.equal(aside(d, "x.json").length, how === "missing" ? 0 : 1, how);
    assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")), { n: 2 }, how + ": put back");
  }
});

test("a saved file with no good copy: a damaged one is set aside, an unreadable one is never saved over", () => {
  for (const [how, damage] of Object.entries(DAMAGE)) {
    const d = tmp(), f = path.join(d, "x.json"), file = savedFile(f, { ok: isObject });
    file.write({ n: 1 }); fs.rmSync(f + ".copy");
    damage(f);
    const { out } = quietly(() => file.read());
    assert.equal(out, undefined, how);
    if (how === "a folder" || how === "no permission") {
      assert.ok(file.trouble, how);
      assert.throws(() => file.write({ n: 9 }), /nothing is saved over it/, how);
      assert.equal(aside(d, "x.json").length, 0, how);
    } else {
      file.write({ n: 9 });
      assert.equal(aside(d, "x.json").length, how === "missing" ? 0 : 1, how);
    }
  }
});

test("a file from before copies were kept gets one, and a backup put back wins over the copy", () => {
  const d = tmp(), f = path.join(d, "x.json"), file = savedFile(f, { ok: isObject });
  fs.writeFileSync(f, '{"n":1}');
  assert.deepEqual(file.read(), { n: 1 });
  fs.writeFileSync(f, '{"n":0}');
  assert.deepEqual(file.read(), { n: 0 });
  assert.equal(fs.readFileSync(f + ".copy", "utf8"), '{"n":0}');
});

test("a save that fails half-way leaves the file as it was", (t) => {
  const d = tmp(), f = path.join(d, "x.json"), file = savedFile(f, { ok: isObject });
  file.write({ n: 1 });
  const real = fs.writeFileSync;
  t.after(() => { fs.writeFileSync = real; });
  fs.writeFileSync = (p, data, o) => { real(p, String(data).slice(0, 3), o); throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); };
  assert.throws(() => file.write({ n: 2 }), (e) => e.notSaved === true);
  assert.throws(() => writeWhole(f, "cut"));
  assert.equal(quietly(() => file.tryWrite({ n: 2 })).out, false);
  assert.ok(file.behind);
  fs.writeFileSync = real;
  assert.deepEqual(file.read(), { n: 1 });
  assert.deepEqual(fs.readdirSync(d).sort(), ["x.json", "x.json.copy"]);
});

test("reminders, devices, Priore keys, the release token and the push key come back after damage", async () => {
  const calendar = { events: async () => ({ events: [] }) }, dev = "phone-1234-abcd";
  const ask = (routes, key, body, query = "") => new Promise((ok, no) => {
    const req = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers: { "x-calendar-device": dev }, user: { id: "me" } });
    Promise.resolve(routes[key](req, {}, new URL("http://x/" + query), (_, code, data) => ok(data))).catch(no);
  });
  for (const [how, damage] of Object.entries(DAMAGE)) {
    const d = tmp(), parts = () => {
      const reminders = createReminders(d, { calendar, look: 0 });
      return { reminders, keys: createPrioreKeys(d), push: loadKeys(d).pub.toString("hex"),
        devices: createDevices(d, { auth: { off: true, devOf: (r) => r.headers["x-calendar-device"] }, reminders }),
        release: createRelease(d, { current: "1.0.0", isAdmin: () => true, fetcher: async () => { throw new Error("offline"); } }) };
    };
    const a = parts();
    await ask(a.reminders, "PUT /api/reminders/settings", { timed: [25] });
    await ask(a.devices, "POST /api/devices/me", { name: "My phone" });
    await ask(a.release, "PUT /api/app/release-token", { token: "t".repeat(30) });
    const id = a.keys.remember("me", "", "key-1");
    for (const n of ["reminders.json", "devices.json", "priore-keys.json", "push-key.json", "release.json", "secret.key"]) damage(path.join(d, n));
    const b = quietly(parts).out;
    assert.deepEqual((await ask(b.reminders, "GET /api/reminders/settings")).timed, [25], how);
    assert.equal((await ask(b.devices, "GET /api/devices")).devices[0].name, "My phone", how);
    assert.equal((await ask(b.release, "GET /api/app/release")).token, true, how);
    assert.equal(b.push, a.push, how);
    assert.equal(quietly(() => b.keys.resolve("me", id)).out?.key, "key-1", how);
  }
});

test("starting without the secret key loses no saved password: it works again once the key is back", () => {
  const was = process.env.CALENDAR_SECRET_KEY, KEY = "ab".repeat(32), d = tmp();
  try {
    process.env.CALENDAR_SECRET_KEY = KEY;
    const id = createPrioreKeys(d).remember("me", "", "first");
    assert.ok(!fs.existsSync(path.join(d, "secret.key")));
    delete process.env.CALENDAR_SECRET_KEY;
    const without = createPrioreKeys(d);
    const { out, log } = quietly(() => without.resolve("me", id));
    assert.equal(out, null);
    assert.match(log, /can't be opened/);
    const second = quietly(() => without.remember("me", "https://p.example.com", "second")).out; // the file is written again
    const box = secretBox(d);
    quietly(() => { const sealed = JSON.parse(fs.readFileSync(path.join(d, "priore-keys.json"), "utf8")).keys[0].key; assert.ok(box.locked(box.open(sealed))); });
    process.env.CALENDAR_SECRET_KEY = KEY;
    assert.equal(createPrioreKeys(d).resolve("me", id).key, "first");
    assert.equal(createPrioreKeys(d).resolve("me", second).key, "second", "typed while it was gone");
    // typed again instead: used at once
    delete process.env.CALENDAR_SECRET_KEY;
    assert.equal(quietly(() => createPrioreKeys(d).remember("me", "", "first")).out, id);
    assert.equal(createPrioreKeys(d).resolve("me", id).key, "first");
  } finally { if (was === undefined) delete process.env.CALENDAR_SECRET_KEY; else process.env.CALENDAR_SECRET_KEY = was; }
});

test("damaged accounts: notifications aren't thrown away, and the desktop app's own account is made again", async () => {
  const d = tmp(), f = path.join(d, "users.json");
  fs.writeFileSync(f, "[{");
  const { out: auth, log } = quietly(() => createAuth(d, { mode: "on", say: () => assert.fail("no invitation to make an account") }));
  assert.match(log, /users\.json is damaged/);
  assert.equal(auth.signedIn("me", { session: "x" }), true);
  assert.equal(auth.damaged(), true);
  assert.equal(quietly(() => createAuth(d, { mode: "off" })).out.damaged(), false, "sign-in off needs no accounts");
  const was = console.error; console.error = () => {};
  try { assert.equal(await ensurePassword(d, "Me", "a password"), null); } finally { console.error = was; }
  assert.equal(aside(d, "users.json").length, 1);
  assert.equal(createAuth(d, { mode: "on", say: () => {} }).damaged(), false);
});

// ---- The whole server ----
const OWNER = { name: "owner", password: "correct horse" }, DEV = "device-aaaa-1111";
async function start(t, dir, env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000), clean = { ...process.env };
  for (const k of ["AUTH", "AUTH_HEADER", "TRUSTED_PROXIES", "ALLOWED_HOSTS", "CALENDAR_SETUP_CODE", "CALENDAR_SECRET_KEY", "TLS_CERT", "TLS_KEY"]) delete clean[k];
  const srv = spawn(process.execPath, ["server/index.js"], { env: { ...clean, DATA_DIR: dir, PORT: String(port), LISTEN_HOST: "127.0.0.1", DOCKER_HOST: path.join(dir, "none"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  srv.stdout.on("data", (x) => (log += x)); srv.stderr.on("data", (x) => (log += x));
  t.after(() => srv.kill());
  const ask = (p, { method = "GET", headers = {}, body, dev, token } = {}) => new Promise((ok, no) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, method, agent: false, headers: { ...(dev ? { "x-calendar-device": dev } : {}), ...(token ? { authorization: "Bearer " + token } : {}), ...headers } }, (a) => {
      let text = ""; a.on("data", (c) => (text += c)); a.on("end", () => { let data = null; try { data = JSON.parse(text); } catch {} ok({ code: a.statusCode, text, data }); });
    });
    r.on("error", no);
    r.end(body && JSON.stringify(body));
  });
  for (let i = 0; ; i++) { try { await ask("/api/auth/status"); break; } catch (e) { if (i > 80) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  return { ask, srv, log: () => log, stop: () => new Promise((r) => { srv.once("exit", r); srv.kill(); }) };
}

test("a damaged accounts file never lets anyone make an account", async (t) => {
  const d = tmp(), f = path.join(d, "users.json");
  const first = await start(t, d);
  assert.equal((await first.ask("/api/auth/setup", { method: "POST", body: OWNER })).code, 200);
  await first.stop();
  // with its copy, everything goes on
  fs.writeFileSync(f, "[]");
  const emptied = await start(t, d);
  assert.equal((await emptied.ask("/api/auth/login", { method: "POST", body: OWNER })).code, 200);
  await emptied.stop();
  fs.truncateSync(f, 20);
  const second = await start(t, d);
  assert.equal((await second.ask("/api/auth/status")).data.setup, false);
  assert.equal((await second.ask("/api/auth/login", { method: "POST", body: OWNER })).code, 200);
  await second.stop();
  // without: nobody gets in, by password or through a login service, and the page and the log say what to do
  fs.rmSync(f + ".copy"); fs.truncateSync(f, 20);
  const kept = fs.readFileSync(f, "utf8");
  for (const env of [{}, { AUTH_HEADER: "Remote-User", TRUSTED_PROXIES: "127.0.0.1" }]) {
    const s = await start(t, d, env), headers = { "remote-user": "stranger" };
    for (const [p, o] of [["/api/auth/status", {}], ["/api/auth/setup", { method: "POST", body: { name: "stranger", password: "stranger's own" } }], ["/api/calendar/sources", {}]]) {
      const r = await s.ask(p, { ...o, headers });
      assert.equal(r.code, 503, p); assert.deepEqual(r.data, { error: "accounts-damaged" }, p);
    }
    const page = await s.ask("/", { headers });
    assert.equal(page.code, 503); assert.match(page.text, /users\.json is damaged/); assert.match(page.text, /from a backup/);
    assert.match(s.log(), /users\.json is damaged/);
    await s.stop();
    assert.equal(fs.readFileSync(f, "utf8"), kept);
  }
  // an empty list is damage too: alone, and with a copy that says the same
  for (const files of [[f], [f, f + ".copy"]]) {
    for (const x of files) fs.writeFileSync(x, "[]");
    const s = await start(t, d);
    assert.equal((await s.ask("/api/auth/setup", { method: "POST", body: { name: "stranger", password: "stranger's own" } })).code, 503);
    await s.stop();
    assert.equal(fs.readFileSync(f, "utf8"), "[]");
  }
  fs.rmSync(f + ".copy");
  // removed on the server's own disk: made again
  fs.rmSync(f);
  assert.equal((await (await start(t, d)).ask("/api/auth/status")).data.setup, true);
});

test("a disk nothing can be saved on: the server goes on, and says a save failed", { skip: root }, async (t) => {
  const d = tmp(), s = await start(t, d), { token } = (await s.ask("/api/auth/setup", { method: "POST", body: OWNER })).data;
  await s.ask("/api/reminders/settings", { method: "PUT", token, body: { timed: [5] } });
  await s.ask("/api/calendar/sources", { token });
  const before = fs.readFileSync(path.join(d, "reminders.json"), "utf8");
  fs.chmodSync(d, 0o500); t.after(() => fs.chmodSync(d, 0o700));
  assert.equal((await s.ask("/api/calendar/sources", { token, dev: DEV })).code, 200, "a device not seen before");
  const more = await s.ask("/api/auth/login", { method: "POST", body: OWNER, dev: DEV });
  assert.equal(more.code, 200, "signing in");
  assert.equal((await s.ask("/api/calendar/sources", { token: more.data.token })).code, 200);
  const save = await s.ask("/api/reminders/settings", { method: "PUT", token, body: { timed: [50] } });
  assert.equal(save.code, 503); assert.deepEqual(save.data, { error: "not-saved" });
  assert.equal((await s.ask("/api/auth/password", { method: "POST", token, body: { old: OWNER.password, password: "another horse" } })).code, 503);
  assert.equal((await s.ask("/api/auth/login", { method: "POST", body: OWNER })).code, 200, "the old password still works");
  assert.match(s.log(), /couldn't save devices\.json/); assert.match(s.log(), /couldn't save sessions\.json/);
  assert.equal(s.srv.exitCode, null);
  assert.equal(fs.readFileSync(path.join(d, "reminders.json"), "utf8"), before);
});
