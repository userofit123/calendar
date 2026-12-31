const path = require("path");
const fs = require("fs");
const net = require("net");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const writeWhole = require("./write-whole.js");

// The local account: the calendar's own server, running inside the app on this computer only (127.0.0.1), with its
// data in the app's folder (userData/local/data). It has one person, made on the first start with a random password
// that never leaves this folder; the page gets that person's key from preload.js (window.calendarApp.local).
// When it stops by itself, or stops answering, it is started again, after a pause that grows while it keeps failing; after the last one it
// stays stopped and trouble() says why, until again(). Plain node, so test/localServer.test.js can run it: main.js
// gives the folders and the way to start the process.
const PAUSES = [1000, 3000, 10_000, 30_000];
const STEADY = 5 * 60_000; // up this long: the next stop is a new problem, not the same one again
const STOP_LIMIT = 9000; // (the server gives a save 8 seconds)
// Asked this often whether it still answers, and given up on after this many misses in a row (over 2 minutes). A long
// save doesn't count as one: the server answers other questions meanwhile.
const LOOK = 30_000, MISSES = 4;

const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = (want) => new Promise((ok) => {
  const s = net.createServer();
  s.once("error", () => (want ? freePort(0).then(ok) : ok(0)));
  s.listen(want ?? 0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
});

const pick = (names) => Object.fromEntries(names.filter((n) => process.env[n] != null).map((n) => [n, process.env[n]]));

// What is wrong and how to go on, in words, from what the server last said.
function reason(said, dir, times) {
  if (/ENOSPC/.test(said)) return "The disk is full. Free some space, then try again.";
  if (/(EACCES|EPERM|EROFS)[^\n]*(open|mkdir|rename|unlink|scandir)/.test(said)) return `Calendar can't write in this folder:\n${dir}\n\nAllow Calendar to change it, then try again.`;
  if (/ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test(said)) return "Some of Calendar's files are missing. Install Calendar again.";
  return `Calendar tried ${times} times. If Try again doesn't help, restart the computer. The log has the details.`;
}

// dir: the local account's folder. base: the folder that holds server/. web: the built page.
// fork(file, env): starts server-process.js on that file. onUp(now): it runs (again). onFailed(): it stays stopped.
function localServer({ dir, base, web, fork, onUp = () => {}, onFailed = () => {}, pauses = PAUSES, steady = STEADY, stopLimit = STOP_LIMIT, look = LOOK }) {
  const CREDS = path.join(dir, "account.json"), LOG = path.join(dir, "server.log");
  const save = (c) => writeWhole(CREDS, JSON.stringify(c, null, 1));

  let wanted = false, held = false; // it should run; an update is being installed: not started again meanwhile
  let child = null, creds = null, now = null; // now: { url, token }, also while it is being started again
  let starting = null, timer = null, steadyTimer = null, lookTimer = null, tries = 0, trouble = null, said = "";

  // server.log holds everything since the app started; the time before that is in server.log.1.
  const keepLog = () => { try { fs.renameSync(LOG, LOG + ".1"); } catch { /* the first start */ } };
  const note = (line) => { said = (said + line).slice(-4000); try { fs.appendFileSync(LOG, line); } catch { /* a full disk: it runs without a log */ } };

  async function ask(url, p, opts = {}) {
    const r = await fetch(`${url}/api/${p}`, { ...opts, headers: { "content-type": "application/json", ...(opts.headers ?? {}) }, signal: AbortSignal.timeout(10_000) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    return body;
  }
  // Signs the local person in again: a new key, kept in account.json.
  async function login(url) {
    creds.token = (await ask(url, "auth/login", { method: "POST", body: JSON.stringify({ name: creds.name, password: creds.password }) })).token;
    save(creds);
    return { url, token: creds.token };
  }

  // Starts the process and waits until it answers. Throws when it doesn't.
  async function launch() {
    said = "";
    fs.mkdirSync(path.join(dir, "data"), { recursive: true });
    creds = read(CREDS) ?? {};
    creds.name ??= "Me";
    creds.password ??= crypto.randomBytes(24).toString("base64url");
    // The same port as last time when it's free (the page asks for it on every start).
    const port = await freePort(creds.port);
    const code = crypto.randomBytes(12).toString("base64url");
    // The person already there (a lost or changed account.json): their password is set to the one kept here, through
    // the server's own code, before it starts, so signing in below works.
    try {
      const { ensurePassword } = await import(pathToFileURL(path.join(base, "server", "auth.js")).href);
      const name = await ensurePassword(path.join(dir, "data"), creds.name, creds.password);
      if (name) creds.name = name;
    } catch (e) { note(`Calendar: couldn't check the local account's password: ${e.message}\n`); }
    save(creds);
    if (!wanted) throw new Error("stopped");
    const me = child = fork(path.join(base, "server", "index.js"), {
      // Only what it needs, not the app's whole environment: no DOCKER_HOST, TRUSTED_PROXIES or AUTH_HEADER (the local
      // account has no Docker and no proxy in front of it). Its own settings are set below. DOCKER_HOST is set to nothing
      // that exists, so it never looks for Docker.
      ...pick(["PATH", "HOME", "USER", "LOGNAME", "TZ", "LANG", "LC_ALL", "TMPDIR", "XDG_RUNTIME_DIR", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]),
      NODE_ENV: "production", PORT: String(port), LISTEN_HOST: "127.0.0.1", DATA_DIR: path.join(dir, "data"), WEB_DIR: web,
      AUTH: "on", CALENDAR_SETUP_CODE: code, DOCKER_HOST: path.join(dir, "no-docker"), CALENDAR_IN_CONTAINER: "0",
    });
    me.stdout?.on("data", (b) => note(String(b)));
    me.stderr?.on("data", (b) => note(String(b)));
    let up = false;
    me.on("error", (e) => note(`Calendar: the local server's process: ${e?.message ?? e}\n`));
    me.once("exit", (c) => {
      if (child === me) child = null;
      if (wanted) note(`Calendar: the local server stopped (code ${c}).\n`);
      if (up) down();
    });

    const url = `http://127.0.0.1:${port}`;
    const auth = creds.token ? { authorization: "Bearer " + creds.token } : {};
    let status = null;
    for (const end = Date.now() + 20_000; !status && Date.now() < end;) {
      if (child !== me) throw new Error("the local server stopped");
      status = await ask(url, "auth/status", { headers: auth }).catch(() => null);
      if (!status) await sleep(150);
    }
    if (!status) throw new Error("the local server didn't answer");
    creds.port = port;
    let got = { url, token: creds.token };
    if (status.user) save(creds);
    else if (status.setup) {
      creds.token = got.token = (await ask(url, "auth/setup", { method: "POST", body: JSON.stringify({ name: creds.name, password: creds.password, code }) })).token;
      save(creds);
    } else got = await login(url);
    if (child !== me) throw new Error("the local server stopped");
    up = true;
    return got;
  }

  function watch(me, url, missed = 0) {
    lookTimer = setTimeout(async () => {
      const asked = Date.now();
      // (any answer will do)
      const ok = await fetch(`${url}/api/auth/status`, { signal: AbortSignal.timeout(Math.round(look / 3)) }).then((r) => r.arrayBuffer()).then(() => true, () => false);
      if (child !== me || !wanted) return;
      // the computer slept while it was asked, or an update is being installed: not a miss
      missed = ok || held || Date.now() - asked > look ? 0 : missed + 1;
      if (missed < MISSES) return watch(me, url, missed);
      note("Calendar: the local server doesn't answer any more.\n");
      end();
    }, look);
  }

  // Ends the process: asked first, so that a save is finished, then for sure.
  async function end() {
    const c = child;
    if (!c) return;
    const gone = new Promise((r) => c.once("exit", r));
    try { c.postMessage("stop"); } catch { /* it's gone already */ }
    const late = setTimeout(() => { try { process.kill(c.pid, "SIGKILL"); } catch { /* it just went */ } }, stopLimit);
    await gone;
    clearTimeout(late);
  }

  async function attempt() {
    try {
      const got = await launch();
      if (!wanted) return;
      now = got;
      steadyTimer = setTimeout(() => { tries = 0; }, steady);
      watch(child, now.url);
      onUp(now);
    } catch (e) {
      if (!wanted) return;
      note(`Calendar: ${e.message}\n`);
      await end();
      down();
    }
  }
  const go = () => (starting = attempt().finally(() => { starting = null; }));

  function down() {
    clearTimeout(steadyTimer);
    clearTimeout(lookTimer);
    if (!wanted || held) return;
    if (tries < pauses.length) { timer = setTimeout(go, pauses[tries++]); return; }
    trouble = reason(said, dir, tries + 1);
    now = null; // (its port may be something else's from now on)
    onFailed();
  }

  function again() {
    if (!wanted || child || starting) return starting;
    clearTimeout(timer);
    tries = 0;
    trouble = null;
    return go();
  }

  return {
    // Resolves once the first try is over, whether it worked or not.
    start() { wanted = true; keepLog(); return again(); },
    again,
    // While an update is installed, a server that stops stays stopped.
    hold(on) { held = on; clearTimeout(timer); if (!on) again(); },
    // Stopped for good (quitting, an update): resolves when it's gone.
    async stop() { wanted = false; clearTimeout(timer); clearTimeout(steadyTimer); clearTimeout(lookTimer); await end(); await starting; },
    now: () => now,
    trouble: () => trouble,
    log: LOG,
    async signIn() {
      if (!child || !now) throw new Error("the local server isn't running");
      return (now = await login(now.url));
    },
  };
}

module.exports = { localServer };
