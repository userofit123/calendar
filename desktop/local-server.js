const { app, utilityProcess } = require("electron");
const path = require("path");
const fs = require("fs");
const net = require("net");
const crypto = require("crypto");
const { pathToFileURL } = require("url");

// The local account: the calendar's own server, running inside the app on this computer only (127.0.0.1), with its
// data in the app's folder (userData/local/data). It has one person, made on the first start with a random password
// that never leaves this folder; the page gets that person's key from preload.js (window.calendarApp.local).
const DIR = () => path.join(app.getPath("userData"), "local");
const CREDS = () => path.join(DIR(), "account.json");
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
// Only this computer's user can read it (it holds the password), and a crash never leaves half a file.
const save = (c) => { fs.writeFileSync(CREDS() + ".tmp", JSON.stringify(c, null, 1), { mode: 0o600 }); fs.renameSync(CREDS() + ".tmp", CREDS()); };

const freePort = (want) => new Promise((ok) => {
  const s = net.createServer();
  s.once("error", () => (want ? freePort(0).then(ok) : ok(0)));
  s.listen(want ?? 0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); });
});

const pick = (names) => Object.fromEntries(names.filter((n) => process.env[n] != null).map((n) => [n, process.env[n]]));

let child = null;
// While it runs: its address, a way to ask it things, and account.json's contents.
let url = null, ask = null, creds = null;

async function start() {
  const dir = DIR();
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  creds = read(CREDS()) ?? {};
  creds.name ??= "Me";
  creds.password ??= crypto.randomBytes(24).toString("base64url");
  // The same port as last time when it's free (the page asks for it on every start).
  const port = await freePort(creds.port);
  const code = crypto.randomBytes(12).toString("base64url");
  const base = app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, "..");
  const web = app.isPackaged ? path.join(process.resourcesPath, "web") : path.join(__dirname, "..", "dist");
  // The person already there (a lost or changed account.json): their password is set to the one kept here, through
  // the server's own code, before it starts, so signing in below works.
  try {
    const { ensurePassword } = await import(pathToFileURL(path.join(base, "server", "auth.js")).href);
    const name = await ensurePassword(path.join(dir, "data"), creds.name, creds.password);
    if (name) creds.name = name;
  } catch (e) { console.error("Calendar: couldn't check the local account's password: " + e.message); }
  save(creds);
  const log = fs.createWriteStream(path.join(dir, "server.log"), { flags: "w" });
  child = utilityProcess.fork(path.join(base, "server", "index.js"), [], {
    serviceName: "Calendar server",
    stdio: "pipe",
    // Only what it needs, not the app's whole environment: no DOCKER_HOST, TRUSTED_PROXIES or AUTH_HEADER (the local
    // account has no Docker and no proxy in front of it). Its own settings are set below. DOCKER_HOST is set to nothing
    // that exists, so it never looks for Docker.
    env: { ...pick(["PATH", "HOME", "USER", "LOGNAME", "TZ", "LANG", "LC_ALL", "TMPDIR", "XDG_RUNTIME_DIR", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"]),
      NODE_ENV: "production", PORT: String(port), LISTEN_HOST: "127.0.0.1", DATA_DIR: path.join(dir, "data"), WEB_DIR: web,
      AUTH: "on", CALENDAR_SETUP_CODE: code, DOCKER_HOST: path.join(dir, "no-docker"), CALENDAR_IN_CONTAINER: "0" },
  });
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  const exited = new Promise((r) => child.once("exit", (c) => r(c)));
  child.once("exit", () => (child = null));

  url = `http://127.0.0.1:${port}`;
  ask = async (p, opts = {}) => {
    const r = await fetch(`${url}/api/${p}`, { ...opts, headers: { "content-type": "application/json", ...(opts.headers ?? {}) } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    return body;
  };
  // Wait until it answers (or gives up: then the page shows "Not connected").
  const auth = (t) => (t ? { authorization: "Bearer " + t } : {});
  let status = null;
  for (let i = 0; i < 100 && !status; i++) {
    if (!child) throw new Error(`the local server stopped (code ${await exited}); see ${path.join(dir, "server.log")}`);
    status = await ask("auth/status", { headers: auth(creds.token) }).catch(() => null);
    if (!status) await new Promise((r) => setTimeout(r, 150));
  }
  if (!status) throw new Error("the local server didn't answer");
  creds.port = port;
  if (status.user) { save(creds); return { url, token: creds.token }; }
  if (status.setup) {
    const r = await ask("auth/setup", { method: "POST", body: JSON.stringify({ name: creds.name, password: creds.password, code }) });
    creds.token = r.token;
    save(creds);
    return { url, token: creds.token };
  }
  return signIn();
}

// Signs the local person in again: a new key, kept in account.json (on start, and when the page's key stopped working).
async function signIn() {
  if (!child || !ask) throw new Error("the local server isn't running");
  const r = await ask("auth/login", { method: "POST", body: JSON.stringify({ name: creds.name, password: creds.password }) });
  creds.token = r.token;
  save(creds);
  return { url, token: creds.token };
}

const stop = () => { child?.kill(); child = null; };

module.exports = { start, signIn, stop };
