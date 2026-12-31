import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

// The whole server, as it runs: which requests it answers, and what ends when a sign-in ends.
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-req-"));
const DEV = { a: "device-aaaa-1111", b: "device-bbbb-2222" };
const PW = "correct horse", OWNER = { name: "owner", password: PW };

async function start(t, env = {}, dir = tmp()) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const clean = { ...process.env };
  for (const k of ["AUTH", "AUTH_HEADER", "TRUSTED_PROXIES", "ALLOWED_HOSTS", "CALENDAR_SETUP_CODE", "TLS_CERT", "TLS_KEY"]) delete clean[k];
  const srv = spawn(process.execPath, ["server/index.js"], { env: { ...clean, DATA_DIR: dir, PORT: String(port), LISTEN_HOST: "127.0.0.1", DOCKER_HOST: path.join(dir, "none"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  t.after(() => srv.kill());
  const ask = (p, { method = "GET", headers = {}, body, dev, token } = {}) => new Promise((ok, no) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, method, agent: false, headers: { ...(dev ? { "x-calendar-device": dev } : {}), ...(token ? { authorization: "Bearer " + token } : {}), ...headers } }, (a) => {
      let text = ""; a.on("data", (c) => (text += c)); a.on("end", () => { let data = null; try { data = JSON.parse(text); } catch {} ok({ code: a.statusCode, text, data }); });
    });
    r.on("error", no);
    r.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
  for (let i = 0; ; i++) { try { await ask("/api/auth/status"); break; } catch (e) { if (i > 80) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  return { ask, port, dir, srv, log: () => log };
}
// An address exactly as written (http.request would refuse some of them).
const raw = (port, line) => new Promise((ok, no) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(`${line}\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`));
  let b = ""; s.on("data", (d) => (b += d)); s.on("end", () => ok(b)); s.on("error", no);
});
const until = async (fn, what) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(what); };

test("files an earlier version saved for everyone are put right as the server starts, and one that can't be never stops it", async (t) => {
  const dir = tmp(), mode = (f) => (fs.statSync(path.join(dir, f)).mode & 0o777).toString(8);
  const files = ["calendar.json", "geo.json", "calendar-feeds/me.a.ics", "wallpapers/a.jpg"];
  for (const d of ["calendar-feeds", "wallpapers"]) { fs.mkdirSync(path.join(dir, d)); fs.chmodSync(path.join(dir, d), 0o755); }
  for (const f of files) { fs.writeFileSync(path.join(dir, f), f === "calendar.json" ? '{"sources":[],"holidaysChosen":true}' : "{}"); fs.chmodSync(path.join(dir, f), 0o644); }
  const s = await start(t, { AUTH: "off" }, dir);
  assert.deepEqual([...files, "calendar-feeds", "wallpapers"].map(mode), ["600", "600", "600", "600", "700", "700"]);
  assert.equal((await s.ask("/api/calendar/sources")).code, 200);
  // a folder of someone else's, or one that can't be written to: every change is refused
  const other = tmp(), no = path.join(other, "no.mjs");
  fs.writeFileSync(path.join(other, "geo.json"), "{}"); fs.chmodSync(path.join(other, "geo.json"), 0o644);
  fs.writeFileSync(no, 'import fs from "node:fs"; for (const f of ["chmodSync", "lstatSync"]) { const real = fs[f]; fs[f] = (p, ...a) => { if (f === "chmodSync" || /wallpapers$/.test(p)) throw Object.assign(new Error("EPERM"), { code: f === "chmodSync" ? "EPERM" : "EACCES" }); return real(p, ...a); }; }');
  const s2 = await start(t, { AUTH: "off", NODE_OPTIONS: `--import ${no}` }, other);
  assert.equal((await s2.ask("/api/auth/status")).code, 200);
  await until(() => /couldn't make its saved files private \(E/.test(s2.log()), "it is said in the log");
});

test("an address that can't be read is refused, and the server goes on", async (t) => {
  const s = await start(t);
  for (const a of ["//", "http://["]) assert.match(await raw(s.port, `GET ${a} HTTP/1.1`), /^HTTP\/1\.1 400 /, a);
  assert.equal((await s.ask("/api/auth/status")).code, 200);
  assert.equal(s.srv.exitCode, null);
});

test("an unexpected error in a request is answered and logged, and the server goes on", async (t) => {
  const s = await start(t, { AUTH: "off" });
  fs.writeFileSync(path.join(s.dir, "wallpapers"), ""); // a file where the folder should be: the route fails
  const code = await new Promise((ok) => { const q = http.request({ host: "127.0.0.1", port: s.port, path: "/api/wallpaper?token=private", method: "POST" }, (a) => { a.resume(); ok(a.statusCode); }); q.end(Buffer.from([0xff, 0xd8, 0xff, 0xe0])); });
  assert.equal(code, 503);
  await until(() => /POST \/api\/wallpaper failed: .*Error/.test(s.log()), "the error is in the log");
  assert.doesNotMatch(s.log(), /token=private/);
  assert.equal((await s.ask("/api/auth/status")).code, 200);
});

test("behind a login service, only Calendar's own page may ask", async (t) => {
  const s = await start(t, { AUTH_HEADER: "Remote-User", TRUSTED_PROXIES: "127.0.0.1" });
  const post = (headers) => s.ask("/api/reminders/settings", { method: "PUT", body: { timed: [5] }, headers: { "remote-user": "owner", host: "cal.example.com", ...headers } });
  assert.equal((await post({ origin: "https://other.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" })).code, 403);
  assert.equal((await post({ origin: "https://app.example.com", "sec-fetch-site": "same-site" })).code, 403);
  assert.equal((await post({ origin: "https://cal.example.com", "sec-fetch-site": "same-origin" })).code, 200);
  assert.equal((await post({ origin: "https://cal.example.com" })).code, 200, "a browser that doesn't say Sec-Fetch-Site");
  assert.equal((await post({ origin: "http://cal.example.com", host: "calendar:8080", "x-forwarded-host": "cal.example.com" })).code, 200, "a proxy that changes Host");
  assert.equal((await post({ origin: "https://cal.example.com", host: "calendar:8080", "x-forwarded-host": "cal.example.com, inner" })).code, 200, "two proxies");
  assert.equal((await post({ origin: "https://inner", host: "calendar:8080", "x-forwarded-host": "cal.example.com, inner" })).code, 403);
  assert.equal((await post({})).code, 200, "a script");
});

test("sign-in off: unknown names are refused with the reason, but get the app that shows it; home names and listed ones work", async (t) => {
  const web = tmp();
  fs.writeFileSync(path.join(web, "index.html"), "the app"); fs.writeFileSync(path.join(web, "sw.js"), "its worker");
  const s = await start(t, { AUTH: "off", ALLOWED_HOSTS: "calendar.example.com", WEB_DIR: web });
  const get = (host, p = "/api/calendar/sources") => s.ask(p, { headers: { host } });
  const no = await get("other.example:8080");
  assert.equal(no.code, 403);
  assert.deepEqual(no.data, { error: "host-not-allowed", host: "other.example" });
  assert.equal((await s.ask("/api/reminders/settings", { method: "PUT", body: {}, headers: { host: "other.example", origin: "http://other.example" } })).code, 403);
  for (const [p, text] of [["/", "the app"], ["/sw.js", "its worker"]]) {
    const file = await get("other.example:8080", p);
    assert.deepEqual([file.code, file.text], [200, text]);
  }
  assert.match(s.log(), /refused a request for other\.example/);
  for (const h of ["127.0.0.1:8080", "[::1]:8080", "localhost", "server:8080", "calendar.local", "Calendar.example.com:443"]) assert.equal((await get(h)).code, 200, h);
});

test("sign-in on: every name works, as before", async (t) => {
  const s = await start(t);
  assert.equal((await s.ask("/api/auth/status", { headers: { host: "any.example" } })).code, 200);
});

// Two devices signed in with notifications on and an open page each.
async function twoDevices(t) {
  const s = await start(t), token = {}, live = {};
  token.a = (await s.ask("/api/auth/setup", { method: "POST", dev: DEV.a, body: OWNER })).data.token;
  token.b = (await s.ask("/api/auth/login", { method: "POST", dev: DEV.b, body: OWNER })).data.token;
  for (const d of ["a", "b"]) {
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/" + d, keys: { p256dh: "x", auth: "y" } };
    assert.equal((await s.ask("/api/reminders/push", { method: "POST", dev: DEV[d], token: token[d], body: { subscription } })).code, 200);
    live[d] = { open: true };
    await new Promise((ok) => { const q = http.get({ host: "127.0.0.1", port: s.port, path: "/api/events?token=" + token[d], agent: false }, (r) => { r.on("data", ok); r.on("close", () => (live[d].open = false)); }); q.on("error", () => {}); t.after(() => q.destroy()); });
  }
  const subs = () => JSON.parse(fs.readFileSync(path.join(s.dir, "reminders.json"), "utf8")).users.me.subs.map((x) => x.endpoint.slice(-1)).sort().join("");
  const left = async (want, what) => {
    assert.equal(subs(), want, what + ": subscriptions");
    await until(() => ["a", "b"].every((d) => live[d].open === want.includes(d)), what + ": open connections");
  };
  await left("ab", "before");
  return { ...s, token, left };
}
test("signing out ends that device's notifications and live updates", async (t) => {
  const s = await twoDevices(t);
  await s.ask("/api/auth/logout", { method: "POST", body: {}, dev: DEV.a, token: "made-up" });
  await s.left("ab", "someone who isn't signed in");
  await s.ask("/api/auth/logout", { method: "POST", body: {}, dev: DEV.b, token: s.token.b });
  await s.left("a", "signed out");
});
test("signing out everywhere ends every device's", async (t) => {
  const s = await twoDevices(t);
  await s.ask("/api/auth/logout", { method: "POST", body: { everywhere: true }, dev: DEV.a, token: s.token.a });
  await s.left("", "everywhere");
});
test("a new password ends the other devices'", async (t) => {
  const s = await twoDevices(t);
  assert.equal((await s.ask("/api/auth/password", { method: "POST", dev: DEV.a, token: s.token.a, body: { old: PW, password: "another horse" } })).code, 200);
  await s.left("a", "new password");
});
test("signing a device out in Settings ends its", async (t) => {
  const s = await twoDevices(t);
  assert.equal((await s.ask("/api/devices?id=" + DEV.b, { method: "DELETE", dev: DEV.a, token: s.token.a })).code, 200);
  await s.left("a", "removed");
});

test("the first account: a request that is never finished doesn't hold up a proper one", async (t) => {
  const s = await start(t);
  const held = net.connect(s.port, "127.0.0.1", () => held.write("POST /api/auth/setup HTTP/1.1\r\nHost: x\r\nContent-Length: 500\r\n\r\n{"));
  held.on("error", () => {}); t.after(() => held.destroy());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await s.ask("/api/auth/setup", { method: "POST", body: OWNER })).code, 200);
  const two = await start(t);
  const both = await Promise.all([1, 2].map(() => two.ask("/api/auth/setup", { method: "POST", body: OWNER })));
  assert.deepEqual(both.map((r) => r.code).sort(), [200, 409], "two at once: one account");
});

test("a file that can't be read is said in the log", { skip: process.getuid?.() === 0 }, async (t) => {
  const web = tmp(), dir = tmp(), photo = "a".repeat(20) + ".png";
  fs.mkdirSync(path.join(dir, "wallpapers"));
  for (const [f, size] of [[path.join(web, "a.png"), 10], [path.join(web, "b.js"), 5000], [path.join(dir, "wallpapers", photo), 10]]) fs.writeFileSync(f, "x".repeat(size), { mode: 0o000 });
  const s = await start(t, { AUTH: "off", WEB_DIR: web }, dir);
  for (const [p, headers] of [["/a.png"], ["/b.js", { "accept-encoding": "gzip" }], ["/api/wallpaper?f=" + photo]]) {
    await assert.rejects(s.ask(p, { headers }));
    await until(() => s.log().includes(`GET ${p.split("?")[0]} failed`), p + " in the log");
  }
});

test("asked to stop: it ends at once, also with a page open", async (t) => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const s = await start(t, { AUTH: "off" });
    const ended = new Promise((ok) => http.get({ host: "127.0.0.1", port: s.port, path: "/api/events", agent: false }, (r) => { r.resume(); r.on("end", () => ok("ended")); r.on("error", () => ok("cut off")); }));
    await new Promise((r) => setTimeout(r, 200));
    const gone = new Promise((ok) => s.srv.once("exit", (code) => ok(code))), at = Date.now();
    s.srv.kill(signal);
    assert.equal(await gone, 0, signal);
    assert.ok(Date.now() - at < 2000, signal);
    assert.equal(await ended, "ended");
  }
});

test("asked to stop: a change being made is saved and answered first, and no new request is taken", async (t) => {
  const s = await start(t, { AUTH: "off" });
  const body = JSON.stringify({ timed: [25] });
  let ok; const answered = new Promise((r) => (ok = r));
  const r = http.request({ host: "127.0.0.1", port: s.port, path: "/api/reminders/settings", method: "PUT", agent: false, headers: { "content-length": body.length } }, (a) => { a.resume(); a.on("end", () => ok(a.statusCode)); });
  r.on("error", (e) => ok(e.code));
  r.write(body.slice(0, 5));
  await new Promise((r) => setTimeout(r, 200));
  const gone = new Promise((ok) => s.srv.once("exit", (code) => ok(code)));
  s.srv.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  await assert.rejects(s.ask("/api/auth/status"));
  r.end(body.slice(5));
  assert.equal(await answered, 200);
  assert.equal(await gone, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dir, "reminders.json"), "utf8")).users.me.settings.timed, [25]);
});
