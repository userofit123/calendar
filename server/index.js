// Calendar server: serves the app, keeps each person's list of calendars (calendar.js), reads and writes them
// (CalDAV, ics links, holidays, events sent by other apps), and tells every open page about changes straight away.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import crypto from "node:crypto";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAuth, ACCOUNTS_HELP } from "./auth.js";
import { createCalendar } from "./calendar.js";
import { createPrioreKeys } from "./prioreKeys.js";
import { createReminders } from "./reminders.js";
import { createDevices } from "./devices.js";
import { createRelease } from "./release.js";
import { createGeo } from "./geo.js";
import { complain } from "./log.js";
import { writeWhole } from "./saved.js";
import { makePrivate } from "./private.js";
import { ON_HOST } from "./services.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
const WEB = path.resolve(process.env.WEB_DIR ?? path.join(here, "..", "dist"));
const DATA = path.resolve(process.env.DATA_DIR ?? path.join(here, "..", "data"));
// Optional: Docker, to find CalDAV servers running beside this one. A socket file, or a docker-socket-proxy address
// like http://socket-proxy:2375. Without it, CalDAV servers are added by their address.
const DOCKER = process.env.DOCKER_HOST ?? "/var/run/docker.sock";
fs.mkdirSync(DATA, { recursive: true });
makePrivate(DATA);

// Sign-ins, wrong passwords and account changes go to the server's log (docker compose logs calendar).
const authLog = (e) => (e.level === "warn" ? console.warn : console.log)(`Calendar: ${e.what}${e.user ? ` (${e.user})` : ""}${e.ip ? ` from ${e.ip}` : ""}`);
const auth = createAuth(DATA, { log: authLog });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".ico": "image/x-icon" };

// Docker's list of containers, or an empty one when there is no Docker here (it's optional). Any other failure says why:
// docker: "denied" (no permission for its socket; "denied-host" when Calendar runs outside a container), "proxy" (the socket proxy says no) or "away" (no usable answer).
function dockerGet(p) {
  return new Promise((resolve, reject) => {
    const fail = (docker, why) => reject(Object.assign(new Error(why), { docker }));
    const u = /^(http|tcp):/.test(DOCKER) ? new URL(p, DOCKER.replace(/^tcp:/, "http:")) : null;
    if (!u && !fs.existsSync(DOCKER)) return resolve([]);
    const opts = u ? { hostname: u.hostname, port: u.port, path: u.pathname + u.search } : { socketPath: DOCKER, path: p };
    const r = http.get(opts, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("error", (e) => fail("away", `Docker's answer broke off (${e.code ?? e.message})`));
      res.on("end", () => {
        if (res.statusCode >= 400) return fail([401, 403].includes(res.statusCode) ? "proxy" : "away", `Docker answered ${res.statusCode}`);
        try { resolve(JSON.parse(Buffer.concat(parts))); } catch { fail("away", "Docker's answer isn't a list of containers"); }
      });
    });
    r.setTimeout(10_000, () => r.destroy(new Error("no answer in 10 seconds")));
    r.on("error", (e) => (["EACCES", "EPERM"].includes(e.code) ? fail(ON_HOST ? "denied-host" : "denied", `no permission for Docker's socket (${e.code})`) : fail("away", `Docker isn't answering (${e.code ?? e.message})`)));
  });
}

// Live updates: every open page keeps one of these open. Each one belongs to a person; a change to someone's
// calendars goes only to them.
const listeners = new Set();
function broadcast(type, data, user = null) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of listeners) if (!user || res.user === user) res.write(msg);
}
setInterval(() => { for (const res of listeners) res.write(": still here\n\n"); }, 25_000);

// Priore keys typed once for a calendar, kept to be picked again for another one (prioreKeys.js).
const prioreKeys = createPrioreKeys(DATA, {
  collect: (u) => calendar.prioreSources(u),
  usedBy: (u) => {
    const m = new Map();
    for (const c of calendar.prioreSources(u)) { const id = prioreKeys.idOf(c.url, c.key); m.set(id, [...(m.get(id) ?? []), { calendar: c.name }]); }
    return m;
  },
});
// An event or a Priore task changed: the person's open pages hear it ("calendar" or "priore") and ask again.
const calendar = createCalendar(DATA, { containers: () => dockerGet("/containers/json"), changed: (u, what) => broadcast(what, {}, u), keys: prioreKeys,
  isAdmin: (u) => auth.list().some((x) => x.id === u && x.admin) });
// Reminders: when they go off, and sent to the browsers that asked (reminders.js).
const reminders = createReminders(DATA, { calendar, signedIn: auth.signedIn });
// A sign-in ended: that device gets no more notifications, and its open pages no more live updates.
auth.onEnd((u, e) => {
  reminders.tidy(u, e);
  for (const res of listeners) if (e.keys.includes(res.session)) { listeners.delete(res); res.end(); }
});
// Settings > Devices: where the person is signed in, and each device's reminders (devices.js).
const devices = createDevices(DATA, { auth, reminders });
// The newest release, so the apps can say there is a newer version (Settings → This device).
const VERSION = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8")).version;
const geo = createGeo(DATA);
const release = createRelease(DATA, { current: VERSION, isAdmin: (u) => auth.list().some((x) => x.id === u && x.admin) });

// Other apps and the Android app ask from another origin, so every answer says it may be read. A browser never sends
// cookies with "*", and with sign-in on only a real key gets in.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization, x-calendar-key, x-calendar-device", "access-control-allow-methods": "GET,PUT,PATCH,POST,DELETE" };
// With sign-in off, anyone who can reach the server may use it, and behind a login service the browser may add the
// person's login to any request, but another website open in the same browser must not read or change anything for
// them. So the API then answers only this app: its own page (the browser says so with
// Sec-Fetch-Site, or names the page asking and that is this server), the desktop app (its page is a file, and Electron
// sends no Origin), the Android app (its page is https://localhost; http://localhost before) or a script (no browser, no Origin).
const APP_ORIGINS = new Set(["http://localhost", "https://localhost"]);
// (A login proxy that passes on another Host says the real one in X-Forwarded-Host; with several proxies, the first.)
const fromApp = (req) => !req.headers.origin || APP_ORIGINS.has(req.headers.origin) || req.headers["sec-fetch-site"] === "same-origin" ||
  (() => { try { const { host } = new URL(req.headers.origin); return host === req.headers.host || (auth.fromProxy(req) && host === String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim()); } catch { return false; } })();
// Other apps sending their events (POST /api/calendar/feed) prove who they are with the calendar's own key.
const byKey = { "POST /api/calendar/feed": (req) => calendar.feedKeyOk(req) };

// Sent smaller when the asker takes it (brotli, else gzip): a list of events is a fifteenth of its size that way, which
// counts on a phone's mobile data (audit 2026-12-19). A GET answer carries a tag of its content, so a look that would
// bring back the same (the 2-minute look) is answered "not modified" with nothing in it, and the asker's own copy used.
// (`at`, the moment it was sent, isn't part of the tag: it differs every time and says nothing new.)
const packed = (req) => { const a = String(req?.headers["accept-encoding"] ?? ""); return /\bbr\b/.test(a) ? "br" : /\bgzip\b/.test(a) ? "gzip" : null; };
function pack(how, buf) {
  return how === "br" ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    : zlib.gzipSync(buf, { level: 6 });
}
function send(res, code, data) {
  const req = res.req, body = Buffer.from(JSON.stringify(data));
  const head = { "content-type": "application/json", "cache-control": "no-store", vary: "accept-encoding", ...CORS };
  if (code === 200 && req?.method === "GET" && body.length > 1024) {
    const plain = data && typeof data === "object" && !Array.isArray(data) && "at" in data ? JSON.stringify({ ...data, at: 0 }) : body;
    const tag = `"${crypto.createHash("sha1").update(plain).digest("base64url").slice(0, 22)}"`;
    // (kept by the asker, but asked about each time: no-cache, not no-store, or there is nothing to tag)
    Object.assign(head, { etag: tag, "cache-control": "private, no-cache" });
    if (req.headers["if-none-match"] === tag) { delete head["content-type"]; res.writeHead(304, head); return res.end(); }
  }
  const how = body.length > 1024 ? packed(req) : null;
  if (how) { head["content-encoding"] = how; res.writeHead(code, head); return res.end(pack(how, body)); }
  res.writeHead(code, head);
  res.end(body);
}
// The app's own files, packed once each (by their name and when they last changed) and kept: they are built once and
// sent many times (the script: 433 KB as it is, 129 KB packed).
const PACKS = new Set([".html", ".js", ".css", ".svg", ".json", ".webmanifest", ".txt", ".map"]);
const filePacks = new Map();
function packedFile(file, how) {
  const st = fs.statSync(file), k = `${how}:${file}:${st.mtimeMs}:${st.size}`;
  let buf = filePacks.get(k);
  if (!buf) {
    const raw = fs.readFileSync(file);
    buf = how === "br" ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }) : zlib.gzipSync(raw, { level: 9 });
    for (const old of filePacks.keys()) if (old.startsWith(`${how}:${file}:`)) filePacks.delete(old);
    filePacks.set(k, buf);
  }
  return buf;
}

const routes = {
  // Your own wallpaper photo (Settings → Wallpaper): sent already made smaller by the app; named after its content, so
  // it can be kept long. The 40 newest are kept.
  "POST /api/wallpaper": async (req, res) => {
    const parts = []; let n = 0;
    for await (const d of req) { n += d.length; if (n > 12_000_000) return send(res, 413, { error: "too-big" }); parts.push(d); }
    const buf = Buffer.concat(parts);
    const kind = buf[0] === 0xff && buf[1] === 0xd8 ? "jpg" : buf.subarray(0, 4).toString("hex") === "89504e47" ? "png" : buf.subarray(8, 12).toString() === "WEBP" ? "webp" : null;
    if (!kind) return send(res, 415, { error: "not-a-picture" });
    const name = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 20) + "." + kind;
    const dir = path.join(DATA, "wallpapers");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeWhole(path.join(dir, name), buf);
    send(res, 200, { photo: "server:" + name });
    try {
      const old = fs.readdirSync(dir).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(40);
      for (const [f] of old) fs.rmSync(path.join(dir, f), { force: true });
    } catch {}
  },
  "GET /api/wallpaper": (req, res, url) => {
    const f = url.searchParams.get("f") ?? "";
    if (!/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(f) || !fs.existsSync(path.join(DATA, "wallpapers", f))) return send(res, 404, { error: "not-found" });
    res.writeHead(200, { "content-type": `image/${f.endsWith("jpg") ? "jpeg" : f.split(".").pop()}`, "cache-control": "private, max-age=31536000, immutable", ...CORS });
    fs.createReadStream(path.join(DATA, "wallpapers", f)).on("error", (e) => failed(req, res, e)).pipe(res);
  },
  "GET /api/events": (req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", ...CORS });
    res.write("event: hello\ndata: {}\n\n");
    res.user = req.user.id;
    res.session = req.user.session;
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
  },
};

// What the page itself may load and run: its own scripts only (nothing inline, no eval). The server it talks to can be
// another one (the desktop app, the Android app). index.html carries the same list.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; " +
  "font-src 'self' data:; connect-src 'self' http: https:; frame-src 'none'; worker-src 'self'; " +
  "manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

// HTTPS of its own: TLS_CERT and TLS_KEY name a certificate and its key (PEM files), for a server that isn't behind a
// reverse proxy doing HTTPS. Passwords and sign-in keys then never cross the network as plain text.
const TLS = process.env.TLS_CERT && process.env.TLS_KEY ? { cert: fs.readFileSync(process.env.TLS_CERT), key: fs.readFileSync(process.env.TLS_KEY) } : null;
const working = new Set(); // the changes being made now: stopping waits for them (below)
const server = (TLS ? (h) => https.createServer({ ...TLS, minVersion: "TLSv1.2" }, h) : (h) => http.createServer(h))((req, res) => {
  // Whatever goes wrong with one request ends that request, never the server.
  const wrong = (e) => failed(req, res, e);
  res.on("error", wrong);
  const work = answer(req, res).catch(wrong).then(() => working.delete(work));
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) working.add(work);
});
// What went wrong is said in the log, with where in the code, except when it was the asker's doing: too much sent, or
// gone before the end. (The path only: the rest of an address can carry a key.) The asker hears only that it failed, or
// that it couldn't be saved.
function failed(req, res, e) {
  const big = e?.status === 413;
  const what = `${req.method} ${String(req.url).split("?")[0].slice(0, 200)}`;
  if (!big && !(req.destroyed && e?.code === "ECONNRESET")) complain(`${what} ${e?.message}`, `Calendar: ${what} failed:`, e);
  if (res.headersSent) return res.destroy();
  send(res, big ? 413 : 503, { error: big ? "too-big" : e?.notSaved ? "not-saved" : "failed" });
}
let toldOrigin = false; // said once in the log, not on every request
async function answer(req, res) {
  let url;
  try { url = new URL(req.url, "http://x"); } catch { return send(res, 400, { error: "bad-address" }); }
  // Requests from another origin with a key are checked first (preflight), remembered for 2 hours.
  if (req.method === "OPTIONS") { res.writeHead(204, { ...CORS, "access-control-max-age": "7200" }); return res.end(); }
  const key = `${req.method} ${url.pathname}`;
  const inApi = url.pathname.startsWith("/api/"), refused = auth.refusedHost(req);
  // (A name Calendar doesn't answer to is refused in the API only. The app's own files hold nothing private, and with them the
  // page can say what is wrong; refused too, a page saved earlier could never be replaced.)
  // The accounts can't be read: said to whoever opens Calendar. (Not "signed out": devices would forget their sign-in.)
  if (auth.damaged() && key !== "POST /api/calendar/feed") {
    if (inApi) return send(res, 503, { error: "accounts-damaged" });
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return res.end(`Calendar can't read its accounts: the file users.json is damaged.\n\n${ACCOUNTS_HELP}\n`);
  }
  // Everything needs a signed-in person, except signing in itself, and apps sending events with their key.
  if (inApi) req.user = auth.who(req, url);
  if (inApi && (refused || ((auth.off || req.user?.via === "header") && !fromApp(req))) && !byKey[key]?.(req, url)) {
    if (!refused && !auth.off && !toldOrigin) {
      toldOrigin = true;
      console.warn("Calendar: refused a request that came through the login service from another website's page. If it was Calendar's own page, let the proxy pass on the Host header, or send X-Forwarded-Host.");
    }
    return send(res, 403, refused ? { error: "host-not-allowed", host: refused } : { error: "not-from-app" });
  }
  const route = routes[key] ?? calendar[key] ?? reminders[key] ?? devices[key] ?? release[key] ?? geo[key] ?? prioreKeys[key] ?? auth.routes[key];
  if (route) {
    if (!req.user && !auth.routes[key] && key !== "POST /api/calendar/feed") return send(res, 401, { error: "sign-in" });
    devices.touch(req);
    return route(req, res, url, send);
  }
  if (inApi) return send(res, 404, { error: "not-found" });
  // The app's files, with index.html for anything else
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = "/"; }
  let file = path.join(WEB, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, "index.html");
  if (!fs.existsSync(file)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    return res.end("The app isn't built yet. Run `npm run build` (or use `npm run dev` while working on it).");
  }
  const html = file.endsWith(".html");
  const how = PACKS.has(path.extname(file)) && fs.statSync(file).size > 1024 ? packed(req) : null;
  res.writeHead(200, { ...(how ? { "content-encoding": how, vary: "accept-encoding" } : {}), "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "x-content-type-options": "nosniff",
    ...(html ? { "content-security-policy": CSP + "; frame-ancestors 'none'", "referrer-policy": "same-origin" } : {}),
    ...(TLS ? { "strict-transport-security": "max-age=31536000" } : {}),
    // the page itself must never be cached, or a new version never arrives; built files have hashed names
    "cache-control": html || file.endsWith("sw.js") ? "no-cache" : url.pathname.includes("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600" });
  if (how) { try { return res.end(packedFile(file, how)); } catch (e) { return failed(req, res, e); } }
  fs.createReadStream(file).on("error", (e) => failed(req, res, e)).pipe(res);
}
// LISTEN_HOST: the desktop app keeps its own server to this computer (127.0.0.1). Unset: every address.
server.listen(PORT, process.env.LISTEN_HOST || undefined, () => console.log(`Calendar on ${TLS ? "https" : "http"} :${server.address().port}`)); // (PORT=0: any free one)
// Sign-in on, plain http, and open to other computers: passwords would cross the network as plain text.
if (!TLS && !auth.off && !/^(127\.|::1$|localhost$)/.test(process.env.LISTEN_HOST ?? "") && !process.env.BEHIND_HTTPS_PROXY)
  console.warn("Calendar: this server talks plain http. Put it behind a reverse proxy with HTTPS, or set TLS_CERT and TLS_KEY. How: https://github.com/userofit123/calendar/blob/main/docs/server.md#https");

// Asked to stop (docker stop, an update, Ctrl+C): no new requests, and the live updates end. A change being made is
// finished and answered first, for 8 seconds at most (Docker ends the server itself after 10); a page being read isn't.
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(0), 8000);
  const looked = reminders.stop(); // (the reminders being sent are waited for too)
  server.close();
  for (const res of listeners) res.end();
  while (working.size) await Promise.all(working);
  await looked;
  // what was answered just now still has to leave
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 200);
}
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, stop);
