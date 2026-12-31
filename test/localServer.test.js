// The desktop app's own server (desktop/local-server.js): it comes back by itself when it stops, says what is wrong when
// it can't, and stops for good when the app quits. Run on the real server, as a plain Node process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { until } from "./server.js";
const { localServer } = createRequire(import.meta.url)("../desktop/local-server.js");

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The app picks a free port, then starts its server there. Here each one has a port of its own to want, below those the
// system hands out by itself, or another test could get it in between.
let ports = 10_000 + (process.pid * 16) % 20_000;
// opts.server: another server than Calendar's, as code. Electron's process talks through process.parentPort; here it is
// Node's own channel to the process that started it.
function setUp(t, { server, ...opts } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cal-local-"));
  let base = process.cwd();
  if (server) {
    base = path.join(home, "app");
    fs.mkdirSync(path.join(base, "server"), { recursive: true });
    fs.writeFileSync(path.join(base, "package.json"), '{"type":"module"}');
    fs.writeFileSync(path.join(base, "server", "index.js"), server);
  }
  fs.mkdirSync(path.join(home, "local"));
  fs.writeFileSync(path.join(home, "local", "account.json"), JSON.stringify({ port: ports++ }));
  const procs = [], ups = [], failed = [];
  const s = localServer({
    dir: path.join(home, "local"), base, web: path.join(home, "web"), pauses: [30, 60, 90],
    fork: (file, env) => {
      const c = fork("desktop/server-process.js", [file], { env, silent: true, execArgv: ["--import", "data:text/javascript,process.parentPort=process"] });
      c.postMessage = (m) => c.send(m);
      procs.push(c);
      return c;
    },
    onUp: (now) => ups.push(now), onFailed: () => failed.push(s.trouble()), ...opts,
  });
  t.after(async () => { await s.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  return { s, home, procs, ups, failed };
}
const signedIn = async ({ url, token }) => !!(await (await fetch(`${url}/api/auth/status`, { headers: { authorization: `Bearer ${token}` } })).json()).user;

test("a server that ended comes back by itself, at the same address and with the same key", async (t) => {
  const { s, procs, ups } = setUp(t);
  await s.start();
  const before = s.now();
  assert.ok(await signedIn(before));
  procs[0].kill("SIGKILL");
  await until(() => ups.length === 2, "started again");
  assert.deepEqual(ups[1], before);
  assert.ok(await signedIn(ups[1]));
  assert.match(fs.readFileSync(s.log, "utf8"), /the local server stopped/);
});

test("its port taken meanwhile: it comes back at another one, and tells which", async (t) => {
  const { s, procs, ups } = setUp(t, { pauses: [400] });
  await s.start();
  const old = s.now();
  const other = net.createServer().on("error", () => {});
  t.after(() => other.close());
  procs[0].kill("SIGKILL");
  await until(() => new Promise((r) => { other.once("error", () => r(false)); other.listen(+new URL(old.url).port, "127.0.0.1", () => r(true)); }), "the port is free");
  await until(() => ups.length === 2, "started again");
  assert.notEqual(ups[1].url, old.url);
  assert.ok(await signedIn(ups[1]));
});

test("it keeps failing: tried again with the pauses, then it says so; Try again starts it once more", async (t) => {
  const { s, procs, failed } = setUp(t, { server: 'console.error("broken on purpose"); process.exit(3);' });
  const t0 = Date.now();
  await s.start();
  await until(() => failed.length, "gives up");
  assert.equal(procs.length, 4);
  assert.ok(Date.now() - t0 >= 180, "it waited between the tries");
  assert.match(failed[0], /tried 4 times/);
  assert.equal(s.now(), null);
  assert.match(fs.readFileSync(s.log, "utf8"), /broken on purpose/);
  s.again();
  assert.equal(s.trouble(), null);
  await until(() => failed.length === 2, "gives up again");
  assert.equal(procs.length, 8);
});

test("what is wrong is said in words", async (t) => {
  const { s, failed } = setUp(t, { pauses: [], server: 'throw new Error("ENOSPC: no space left on device, write");' });
  await s.start();
  assert.match(failed[0], /disk is full/);
});

test("stopped by the app: a save is finished first, and it is never started again", async (t) => {
  const { s, home, procs } = setUp(t, { server: `
    import http from "node:http"; import fs from "node:fs";
    http.createServer((q, r) => r.end('{"user":{"id":"1"}}')).listen(process.env.PORT, "127.0.0.1");
    process.on("SIGTERM", () => setTimeout(() => { fs.writeFileSync(process.env.DATA_DIR + "/saved", "1"); process.exit(0); }, 300));` });
  await s.start();
  assert.ok(s.now());
  await s.stop();
  assert.ok(fs.existsSync(path.join(home, "local", "data", "saved")), "the save was finished");
  assert.equal(alive(procs[0].pid), false);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(procs.length, 1);
});

test("a server that won't stop is ended after the limit", async (t) => {
  const { s, procs } = setUp(t, { stopLimit: 200, server: `
    import http from "node:http";
    http.createServer((q, r) => r.end('{"user":{"id":"1"}}')).listen(process.env.PORT, "127.0.0.1");
    process.on("SIGTERM", () => {});` });
  await s.start();
  await s.stop();
  assert.equal(alive(procs[0].pid), false);
});

test("stopped while it is starting: nothing is left running", async (t) => {
  const { s, procs } = setUp(t);
  const started = s.start();
  await until(() => procs.length, "its process");
  await s.stop();
  await started;
  assert.equal(s.now(), null);
  assert.equal(alive(procs[0].pid), false);
});

test("while an update is installed it stays stopped; the update cancelled, it starts again", async (t) => {
  const { s, procs, ups } = setUp(t);
  await s.start();
  s.hold(true);
  procs[0].kill("SIGKILL");
  await until(() => procs[0].signalCode, "ended");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(procs.length, 1);
  s.hold(false);
  await until(() => ups.length === 2, "started again");
});

test("a server that runs but no longer answers is started again", async (t) => {
  const { s, procs, ups } = setUp(t, { look: 60, stopLimit: 100 });
  await s.start();
  procs[0].kill("SIGSTOP");
  await until(() => ups.length === 2, "started again");
  assert.ok(await signedIn(ups[1]));
  assert.match(fs.readFileSync(s.log, "utf8"), /doesn't answer any more/);
});

test("a server that is slow for a while, or answers with an error, is left alone", async (t) => {
  // stuck for 2 questions out of 4 again and again; every answer it gives after the start is an error
  const { s, procs } = setUp(t, { look: 200, server: `
    import http from "node:http"; let n = 0;
    http.createServer((q, r) => { if (n++) r.statusCode = 503; r.end('{"user":{"id":"1"}}'); }).listen(process.env.PORT, "127.0.0.1");
    setInterval(() => { for (const end = Date.now() + 450; Date.now() < end;); }, 1000);` });
  await s.start();
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(procs.length, 1);
  assert.equal(procs[0].exitCode ?? procs[0].signalCode, null);
});

test("the app's own files are written whole: a write that fails leaves the old one", (t) => {
  const writeWhole = createRequire(import.meta.url)("../desktop/write-whole.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-whole-")), f = path.join(dir, "settings.json");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeWhole(f, "old");
  t.mock.method(fs, "writeFileSync", (to) => { fs.closeSync(fs.openSync(to, "w")); throw new Error("ENOSPC"); });
  assert.throws(() => writeWhole(f, "new"));
  assert.equal(fs.readFileSync(f, "utf8"), "old");
  assert.deepEqual(fs.readdirSync(dir), ["settings.json"]);
});

test("the log of the time before is kept", async (t) => {
  const { s } = setUp(t, { pauses: [], server: "console.log('run ' + process.pid); process.exit(1);" });
  await s.start();
  const old = fs.readFileSync(s.log, "utf8");
  await s.stop();
  await s.start();
  assert.equal(fs.readFileSync(s.log + ".1", "utf8"), old);
});

test("every file the desktop app needs is packed with it", () => {
  const packed = JSON.parse(fs.readFileSync("desktop/package.json", "utf8")).build.files;
  const used = new Set(["main.js"]);
  for (const f of used) for (const m of fs.readFileSync(`desktop/${f}`, "utf8").matchAll(/(?:require\("\.\/|__dirname, ")([\w-]+\.js)"/g)) used.add(m[1]);
  assert.ok(used.has("server-process.js"));
  assert.deepEqual([...used].filter((f) => !packed.includes(f)), []);
});
