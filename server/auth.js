// Who may use Calendar. People sign in with a name and password; the first person to open a new server
// creates the first account (and may add others). Behind a login service (Authelia, Authentik...) the name
// can come from its header instead (AUTH_HEADER=Remote-User), but only on requests that come through the
// proxies listed in TRUSTED_PROXIES: anyone else could simply send that header. AUTH=off turns sign-in off.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { bodyJson } from "./net.js";
import { savedFile, isObject } from "./saved.js";

const DAY = 86_400_000;
const KEEP = 90 * DAY; // a device stays signed in this long after it was last used
const scrypt = promisify(crypto.scrypt);
// scrypt runs in the thread pool: many sign-in attempts don't hold up everyone else.
const hashOf = async (pw, salt) => (await scrypt(String(pw), salt, 64)).toString("hex");
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// "::ffff:10.0.0.2" (IPv4 seen by an IPv6 socket) is the same address as "10.0.0.2".
const plainIp = (a) => String(a ?? "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");

// TRUSTED_PROXIES: "172.18.0.0/16, 10.0.0.5, fd00::/8" → a test for an address, or null when the list is empty.
// Anything that isn't an address, or an address and a whole number in range ("10.0.0.5/" isn't), trusts nobody: warn hears of it.
export function proxyList(spec, warn = () => {}) {
  const list = new net.BlockList();
  let any = false;
  for (const part of String(spec ?? "").split(/[\s,]+/).filter(Boolean)) {
    let [ip, bits] = part.split("/");
    if (bits !== undefined) bits = /^\d{1,3}$/.test(bits) && part.split("/").length === 2 ? Number(bits) : -1;
    if (plainIp(ip) !== ip) { ip = plainIp(ip); if (bits !== undefined) bits -= 96; } // ::ffff:a.b.c.d/120
    const type = net.isIPv6(ip) ? "ipv6" : net.isIPv4(ip) ? "ipv4" : null;
    if (!type || (bits !== undefined && !(bits >= 0 && bits <= (type === "ipv4" ? 32 : 128)))) {
      warn(`Calendar: "${part}" in TRUSTED_PROXIES isn't an address like 10.0.0.5 or 172.18.0.0/16, so it is ignored.`);
      continue;
    }
    if (bits === undefined) list.addAddress(ip, type); else list.addSubnet(ip, bits, type);
    any = true;
  }
  if (!any) return null;
  return (addr) => {
    const a = plainIp(addr);
    return net.isIPv4(a) ? list.check(a, "ipv4") : net.isIPv6(a) ? list.check(a, "ipv6") : false;
  };
}

// A Host header's name ("Home.lan:8080" → "home.lan", "[::1]:8080" → "::1"), or null when it isn't one.
const hostName = (h) => { try { return new URL("http://" + String(h).trim().replace(/^https?:\/\//i, "")).hostname.replace(/^\[|\]$|\.$/g, "") || null; } catch { return null; } };
// The names a server with sign-in off answers to: addresses, names that only a home network has (nobody can own them on
// the internet and point them here), and the ones listed in ALLOWED_HOSTS ("calendar.example.com, other.example.com").
export function hostList(spec) {
  const listed = new Set(String(spec ?? "").split(/[\s,]+/).filter(Boolean).map(hostName));
  return (host) => {
    const n = hostName(host);
    return !!n && (!!net.isIP(n) || !n.includes(".") || /\.(localhost|local|lan|home|home\.arpa|internal)$/.test(n) || listed.has(n));
  };
}

// The accounts. Damaged and without a good copy, the file stays where it is and nobody can make an account: whoever came
// first would otherwise become the owner of the calendars kept here. (An empty list is damage too: none is ever saved.)
const accountsFile = (dir) => savedFile(path.join(dir, "users.json"), {
  ok: (v) => Array.isArray(v) && v.length > 0 && v.every((u) => typeof u?.id === "string" && typeof u.name === "string"), keep: true, help: ACCOUNTS_HELP,
});
export const ACCOUNTS_HELP = "Until this is put right, nobody can sign in or make an account. Stop Calendar, put users.json in its data folder back from a backup, and start it again. " +
  "Without a backup, remove users.json and users.json.copy there and make your account again: your calendars stay. If others can reach this server, set CALENDAR_SETUP_CODE first.";

// For the desktop app's local account (desktop/local-server.js), only while its server isn't running: makes sure
// the person named (or else the first admin with a password) has this password, setting it when it doesn't match.
// Returns that person's name, or null when there is nobody yet (the server's setup makes them).
export async function ensurePassword(dir, name, password) {
  const file = accountsFile(dir), users = file.read();
  // (nobody else can reach this account, and the app makes it again with a code only it knows)
  if (file.trouble) file.setAside();
  if (!users) return null;
  const u = users.find((x) => x.hash && sameName(x.name, name)) ?? users.find((x) => x.hash && x.id === "me") ?? users.find((x) => x.hash && x.admin);
  if (!u) return null;
  const a = Buffer.from(await hashOf(password, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return u.name;
  u.salt = crypto.randomBytes(16).toString("hex");
  u.hash = await hashOf(password, u.salt);
  file.write(users);
  return u.name;
}

export function createAuth(dir, {
  mode = process.env.AUTH ?? "on", header = process.env.AUTH_HEADER, trustedProxies = process.env.TRUSTED_PROXIES,
  log = () => {}, warn = (m) => console.warn(m), say = (m) => console.log(m),
  setupCode = process.env.CALENDAR_SETUP_CODE, allowedHosts = process.env.ALLOWED_HOSTS,
} = {}) {
  const file = (n) => path.join(dir, n);
  const accounts = accountsFile(dir), signIns = savedFile(file("sessions.json"), { ok: (v) => isObject(v) && Object.values(v).every(isObject) });
  let users = accounts.read() ?? [];
  const damaged = () => mode !== "off" && !!accounts.trouble;
  // Calendar is for one person: the account made first (id "me"; from an older data folder, the first admin).
  // Nobody else can sign in, and there is no way to add anyone.
  const owner = () => users.find((x) => x.id === "me") ?? users.find((x) => x.admin) ?? null;
  if (users.length > 1) warn(`Calendar is for one person. Only the first account can sign in; the other ${users.length - 1} in users.json are not used.`);
  // Sessions are kept by their token's fingerprint (sha256), never the token itself: a copy of sessions.json
  // can't be used to sign in. Tokens kept by older versions are changed over on start.
  const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
  let sessions = signIns.read() ?? {};
  if (Object.keys(sessions).some((k) => !/^[a-f0-9]{64}$/.test(k))) {
    sessions = Object.fromEntries(Object.entries(sessions).map(([k, v]) => [/^[a-f0-9]{64}$/.test(k) ? k : sha(k), v]));
    signIns.tryWrite(sessions);
  }

  const off = mode === "off";
  const trusted = proxyList(trustedProxies, warn);
  const fromProxy = (req) => !!trusted && trusted(req.socket?.remoteAddress);
  if (header && !off && !trusted) {
    warn(`Calendar: AUTH_HEADER is set but TRUSTED_PROXIES has no address, so the ${header} header is ignored and people sign in with a password. ` +
      "Set TRUSTED_PROXIES to your login proxy's address (for example 172.18.0.0/16) to use it.");
    header = null;
  }

  const DUMMY = { salt: "0".repeat(32), hash: "0".repeat(128) };
  const okPassword = async (u, pw) => {
    const a = Buffer.from(await hashOf(pw, (u ?? DUMMY).salt), "hex"), b = Buffer.from((u ?? DUMMY).hash, "hex");
    return !!u && a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const pub = (u) => u && { id: u.id, name: u.name, admin: !!u.admin };
  const ME = { id: "me", name: "Me", admin: true, via: "off" };
  const same = sameName;

  // Too many wrong passwords: from one address (8 a minute), or for one name from anywhere (20 in 15 minutes).
  const tries = new Map();
  const blocked = (k) => { const t = tries.get(k); return !!t && t.n >= t.max && Date.now() - t.at < t.win; };
  const failed = (k, max, win) => { const t = tries.get(k); tries.set(k, t && Date.now() - t.at < win ? { ...t, n: t.n + 1 } : { n: 1, at: Date.now(), max, win }); };

  // Every way a sign-in ends comes through here (signing out, a new password, Settings > Devices, not used for long), so
  // what belongs to it ends too: whoever listens (onEnd) hears which ones ended, and the device or "all" when the
  // person signed out there or everywhere. Returns how many ended. They end at once also when that can't be saved, but
  // then a restart would bring them back, so whoever asked for it hears that (quiet: nobody asked).
  const enders = [];
  function end(uid, pick, { dev = null, all = false, quiet = false } = {}) {
    const keys = Object.entries(sessions).filter(([key, s]) => s.user === uid && pick(key, s)).map(([key]) => key);
    for (const key of keys) delete sessions[key];
    const kept = !keys.length || signIns.tryWrite(sessions);
    if (keys.length || dev || all) for (const fn of enders) fn(uid, { keys, dev, all });
    if (!kept && !quiet) throw Object.assign(new Error("sessions.json couldn't be saved"), { notSaved: true });
    return keys.length;
  }

  // Old sessions and old counts are forgotten, so neither grows forever. What couldn't be saved before is tried again.
  function prune() {
    for (const uid of new Set(Object.values(sessions).map((s) => s.user))) end(uid, (key, s) => Date.now() - s.at > KEEP, { quiet: true });
    if (signIns.behind) signIns.tryWrite(sessions);
    for (const [k, t] of tries) if (Date.now() - t.at >= t.win) tries.delete(k);
  }
  prune();
  setInterval(prune, 3_600_000).unref?.();

  // The device a sign-in came from, as its browser describes itself (kept with the session).
  const deviceOf = (req) => String(req.headers?.["user-agent"] ?? "").slice(0, 160) || null;
  // The device's own id (the page keeps one, src/core/server.js deviceId, and sends it with every request): which
  // device each sign-in is, so Settings > Devices can list them and sign one out.
  const devOf = (req) => { const d = String(req.headers?.["x-calendar-device"] ?? ""); return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : null; };
  function newSession(u, req) {
    const token = crypto.randomBytes(32).toString("base64url");
    sessions[sha(token)] = { user: u.id, at: Date.now(), made: Date.now(), device: String(req.headers["user-agent"] ?? "").slice(0, 160), dev: devOf(req) };
    signIns.tryWrite(sessions); // (not saved: signed in until the server restarts)
    return token;
  }
  // The token goes in the Authorization header. Only the live connection and wallpaper pictures can't send
  // headers (EventSource, <img>), so only they may carry it in the address, where it can end up in logs.
  const IN_ADDRESS = ["/api/events", "/api/wallpaper"];
  const tokenOf = (req, url) => req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
    ?? ((req.method ?? "GET") === "GET" && IN_ADDRESS.includes(url.pathname) ? url.searchParams.get("token") : null);

  // The person named by the login service's header: only accounts it made (never a password account).
  const clashed = new Set(); // said once, not on every request
  function proxyUser(name) {
    name = String(name).trim().slice(0, 40);
    if (!name) return null;
    let u = owner();
    if (u && !same(u.name, name)) { if (!clashed.has("other:" + name)) clashed.add("other:" + name) && warn("Calendar: the login service names someone other than this calendar's owner; only the owner can use it."); return null; }
    if (u && !u.proxy) { if (!clashed.has(u.id)) clashed.add(u.id) && warn(`Calendar: the login service says "${name}", but that is a password account here, so it isn't used.`); return null; }
    if (!u) {
      u = { id: "me", name, admin: true, proxy: true };
      accounts.write([...users, u]); users.push(u);
      code = null; fs.rmSync(codeFile, { force: true }); // the account is made: no setup code any more
      log({ user: u.name, what: "Signed in for the first time through the login service" });
    }
    return u;
  }

  // The login service signs people in itself, so Calendar only sees their requests: each person from each address
  // is logged as signed in once every 12 hours (at most 500 remembered).
  const seen = new Map();
  function seenThroughProxy(u, req) {
    const ip = ipOf(req), key = u.id + " " + ip;
    if (Date.now() - (seen.get(key) ?? 0) < 12 * 3600_000) return;
    seen.delete(key); seen.set(key, Date.now());
    if (seen.size > 500) seen.delete(seen.keys().next().value);
    log({ kind: "signin", user: u.name, what: "Signed in through the login service", ip, device: deviceOf(req) });
  }

  // The person making this request, or null. `via` says how they were recognised: "header" (the login
  // service), "password" (this device signed in) or "off" (sign-in is off).
  function who(req, url) {
    if (off) return ME;
    if (damaged()) return null;
    if (header && fromProxy(req)) {
      const name = req.headers[header.toLowerCase()];
      const u = name && proxyUser(name);
      if (u) { seenThroughProxy(u, req); return { ...pub(u), via: "header" }; }
    }
    const t = tokenOf(req, url);
    const s = t && sessions[sha(t)];
    if (!s || Date.now() - s.at > KEEP) return null;
    const u = owner();
    if (!u || u.id !== s.user) return null;
    // (a sign-in from before devices had ids learns its device's id the first time that device asks for something)
    const d = devOf(req);
    if (Date.now() - s.at > DAY || (d && s.dev !== d)) { s.at = Date.now(); if (d) s.dev = d; signIns.tryWrite(sessions); }
    return { ...pub(u), via: "password", session: sha(t) };
  }

  // Whether something a device left here (its notifications) still belongs to a sign-in: the one it was made with, or,
  // when it was kept before that was noted, one of the same device. Always so where Calendar has no sign-ins of its own
  // (sign-in off, or a login service).
  function signedIn(uid, { session, dev }) {
    const o = owner();
    if (off || (header && (!o || o.proxy))) return true;
    if (accounts.trouble || signIns.trouble) return true; // (not known now: nothing is thrown away)
    if (o?.id !== uid) return false;
    return Object.entries(sessions).some(([key, s]) => s.user === uid && Date.now() - s.at <= KEEP && (session ? key === session : (s.dev ?? null) === (dev ?? null)));
  }

  // With sign-in off, a website could give its own name this server's address and be taken for Calendar's own page, so
  // only known names are answered. A refused one is said once in the log (at most 50: anyone can make names up).
  const known = hostList(allowedHosts), refused = new Set();
  // null when it may be answered, else the name to show.
  function refusedHost(req) {
    const host = req.headers.host;
    if (!off || !host || known(host)) return null;
    const name = (hostName(host) ?? "").replace(/[^a-z0-9.:-]/gi, "").slice(0, 100) || "(unreadable)";
    if (!refused.has(name) && refused.size < 50) {
      refused.add(name);
      warn(`Calendar: refused a request for ${name}. With sign-in off, only IP addresses, home network names and the names in ALLOWED_HOSTS are answered. If this is your server's name, set ALLOWED_HOSTS=${name}`);
    }
    return name;
  }

  const body = (req) => bodyJson(req, 20_000);
  // The visitor's address. X-Forwarded-For is only believed when a trusted proxy sent it (anyone can write one);
  // read from the right, the first address that isn't one of our proxies is the visitor.
  function ipOf(req) {
    const sock = plainIp(req.socket?.remoteAddress);
    if (!fromProxy(req) || !req.headers["x-forwarded-for"]) return sock;
    const chain = String(req.headers["x-forwarded-for"]).split(",").map((s) => plainIp(s.trim())).filter(Boolean);
    for (let i = chain.length - 1; i >= 0; i--) if (!trusted(chain[i])) return chain[i];
    return chain[0] ?? sock;
  }
  const goodName = (n) => typeof n === "string" && n.trim().length >= 1 && n.trim().length <= 40;
  const goodPw = (p) => typeof p === "string" && p.length >= 8;
  let settingUp = false;

  // On a brand-new server the first person to sign up becomes the owner. To keep anyone else on the network from
  // doing that first, set CALENDAR_SETUP_CODE: the first account then needs that code.
  const codeFile = file("setup-code.txt");
  try { fs.rmSync(codeFile, { force: true }); } catch {} // left by older versions, which always made a code
  let code = !off && !users.length ? String(setupCode ?? "").trim() || null : null;
  if (!off && !users.length && !damaged()) say(code ? "Calendar: no account yet. The first account needs the setup code from CALENDAR_SETUP_CODE." : "Calendar: no account yet. Open Calendar to make yours.");
  // Dashes, spaces and small letters don't matter when it's typed.
  const norm = (c) => Buffer.from(String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const codeOk = (c) => { if (!code) return true; const a = norm(c), b = norm(code); return a.length === b.length && crypto.timingSafeEqual(a, b); };

  // Attempts in progress, per address and per name: a flood sent all at once is turned away, not raced past the count.
  const busy = new Map();
  const take = (keys) => { if (keys.some((k) => (busy.get(k) ?? 0) >= 2)) return false; for (const k of keys) busy.set(k, (busy.get(k) ?? 0) + 1); return true; };
  const give = (keys) => { for (const k of keys) { const n = (busy.get(k) ?? 1) - 1; if (n > 0) busy.set(k, n); else busy.delete(k); } };
  // An attempt is counted before the password is checked; a right one gives back only its own count.
  const unfail = (k) => { const t = tries.get(k); if (t && t.n > 1) t.n--; else tries.delete(k); };
  // What a wrong sign-in logs as the name: an account's own name, or what was typed, shortened. Nothing when it
  // looks like a password typed into the wrong box (spaces, or long).
  const shownName = (typed) => {
    const t = String(typed ?? "").trim();
    const u = users.find((x) => same(x.name, t));
    if (u) return u.name;
    return /\s/.test(t) || t.length > 40 ? "(not shown)" : t.slice(0, 20);
  };

  const routes = {
    // What the sign-in screen needs to know. Open to everyone.
    "GET /api/auth/status": (req, res, url, send) => {
      const user = who(req, url);
      send(res, 200, { mode: off ? "off" : "on", setup: !off && !users.length && !damaged(), code: !off && !users.length && !!code, user: user && { ...pub(user), via: user.via }, via: user?.via ?? null });
    },
    // The very first account (only while there is none). Two people trying at once: only the first one wins.
    "POST /api/auth/setup": async (req, res, url, send) => {
      if (damaged()) return send(res, 503, { error: "accounts-damaged" });
      if (off || users.length || settingUp) return send(res, 409, { error: "already-set-up" });
      const ip = ipOf(req);
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      // read first: a request that is never finished must not keep others out
      const b = await body(req);
      if (users.length || settingUp) return send(res, 409, { error: "already-set-up" });
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      if (!codeOk(b.code)) {
        failed("ip:" + ip, 8, 60_000);
        log({ kind: "signin", user: shownName(b.name), what: "Wrong setup code", ip, device: deviceOf(req), level: "warn" });
        return send(res, 403, { error: "setup-code" });
      }
      if (!goodName(b.name) || !goodPw(b.password)) return send(res, 400, { error: "weak" });
      settingUp = true;
      try {
        const salt = crypto.randomBytes(16).toString("hex");
        const u = { id: "me", name: b.name.trim(), salt, hash: await hashOf(b.password, salt), admin: true };
        if (users.length) return send(res, 409, { error: "already-set-up" }); // a login-service account came first
        accounts.write([...users, u]); users.push(u);
        code = null; fs.rmSync(codeFile, { force: true });
        log({ user: u.name, what: "Created the first account" });
        send(res, 200, { token: newSession(u, req), user: pub(u) });
      } finally { settingUp = false; }
    },
    "POST /api/auth/login": async (req, res, url, send) => {
      const ip = ipOf(req);
      if (blocked("ip:" + ip)) return send(res, 429, { error: "wait" });
      const b = await body(req);
      const name = String(b.name ?? "").trim().toLowerCase().slice(0, 40);
      const keys = ["ip:" + ip, "name:" + name];
      if (keys.some(blocked) || !take(keys)) return send(res, 429, { error: "wait" });
      try {
        failed(keys[0], 8, 60_000);
        failed(keys[1], 20, 15 * 60_000);
        const o = owner(), u = o?.hash && same(o.name, name) ? o : null;
        if (!(await okPassword(u, b.password ?? ""))) { // unknown names take as long as known ones
          log({ user: shownName(b.name), what: "Wrong name or password", ip, device: deviceOf(req), level: "warn" });
          return send(res, 401, { error: "wrong" });
        }
        // the address's earlier wrong tries still count: one good account doesn't reset them for everyone there
        unfail(keys[0]); tries.delete(keys[1]);
        log({ user: u.name, what: "Signed in", ip, device: deviceOf(req) });
        send(res, 200, { token: newSession(u, req), user: pub(u) });
      } finally { give(keys); }
    },
    "POST /api/auth/logout": async (req, res, url, send) => {
      const b = await body(req);
      const me = who(req, url), t = tokenOf(req, url), mine = t && sha(t);
      if (me) end(me.id, (key) => b.everywhere || key === mine, { dev: devOf(req), all: !!b.everywhere });
      else if (sessions[mine]) end(sessions[mine].user, (key) => key === mine);
      if (me) log({ user: me.name, what: b.everywhere ? "Signed out on every device" : "Signed out" });
      send(res, 200, { ok: true });
    },
    // A new password signs out every other device (someone who knew the old one may be signed in there).
    "POST /api/auth/password": async (req, res, url, send) => {
      const asker = who(req, url), me = users.find((x) => x.id === asker?.id);
      if (!me?.hash) return send(res, 401, { error: "wrong" });
      // counted for this sign-in alone: strangers' tries at the sign-in page don't stop someone already signed in
      const key = "session:" + (asker.session ?? "none");
      if (blocked(key) || !take([key])) return send(res, 429, { error: "wait" });
      try {
        const b = await body(req);
        failed(key, 20, 15 * 60_000);
        if (!(await okPassword(me, b.old ?? ""))) return send(res, 401, { error: "wrong" });
        unfail(key);
        if (!goodPw(b.password)) return send(res, 400, { error: "weak" });
        const salt = crypto.randomBytes(16).toString("hex");
        const next = { ...me, salt, hash: await hashOf(b.password, salt) };
        accounts.write(users.map((x) => (x === me ? next : x)));
        Object.assign(me, next);
        const mine = sha(tokenOf(req, url));
        end(me.id, (key) => key !== mine);
        log({ user: me.name, what: "Changed their password" });
        send(res, 200, { ok: true });
      } finally { give([key]); }
    },
  };
  return {
    routes, who, off, ipOf, setupCode: () => code, devOf, signedIn, refusedHost, fromProxy,
    // The accounts file is damaged and has no good copy: nobody can be let in (index.js says so).
    damaged,
    // fn(person, { keys (the ended sign-ins), dev, all }), each time sign-ins end.
    onEnd: (fn) => { enders.push(fn); },
    // A person's sign-ins, for Settings > Devices: { key (the token's fingerprint, never the token), made, at, ua, dev }.
    sessionsOf: (uid) => Object.entries(sessions).filter(([, s]) => s.user === uid).map(([key, s]) => ({ key, made: s.made, at: s.at, ua: s.device, dev: s.dev ?? null })),
    // Sign out the sign-ins a test picks (a device's, or one by its key): they stop working at once.
    endSessions(uid, pick) {
      const n = end(uid, (key, s) => pick({ key, dev: s.dev ?? null }));
      if (n) log({ what: `Signed out ${n === 1 ? "a device" : n + " sign-ins"} from Settings` });
      return n;
    },
    list: () => (off ? [pub(ME)] : owner() ? [pub(owner())] : []),
  };
}
