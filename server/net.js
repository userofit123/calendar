// Talking over the network safely, in one place for every part of the server:
// - body(): what someone sends us, read with a size limit (an endless request can't fill the memory);
// - guard(): asking another address (widgets, feeds, articles, icons, frame checks, status checks). The address is
//   checked before asking and again at the moment of connecting (so a name that turns into another address at the
//   last moment is caught too), and redirects are followed by hand so each new address is checked as well.
import net from "node:net";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import zlib from "node:zlib";

// ---- What people send us ----
// The request's body as text, at most `limit` bytes. Bigger: fails with status 413 (the server answers "too big").
export function body(req, limit = 200_000) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let n = 0, over = false;
    req.on("data", (d) => {
      if (over) return;
      n += d.length;
      if (n > limit) { over = true; parts.length = 0; return reject(Object.assign(new Error("too big"), { status: 413 })); }
      parts.push(typeof d === "string" ? Buffer.from(d) : d);
    });
    req.on("end", () => { if (!over) resolve(Buffer.concat(parts).toString("utf8")); });
    req.on("error", (e) => { if (!over) reject(e); });
  });
}
// The same, as JSON: {} when it isn't JSON (each route checks what it needs).
export async function bodyJson(req, limit) {
  try { return JSON.parse((await body(req, limit)) || "{}") ?? {}; } catch (e) { if (e.status) throw e; return {}; }
}

// ---- Asking other places ----
// An IPv6 address as its eight numbers, however it was written ("::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"); null if it isn't one.
function groups(ip) {
  ip = ip.replace(/%.*$/, ""); // the network card, as in fe80::1%eth0
  if (!net.isIPv6(ip)) return null;
  const [a, b] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split("::").map((x) => (x ? x.split(":") : []));
  return (b ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a).map((x) => parseInt(x, 16));
}
// The IPv4 address inside an IPv6 one, or null: mapped (::ffff:a.b.c.d, ::ffff:0:a.b.c.d), the old "compatible" form
// (::a.b.c.d, so :: and ::1 too), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:ab:cd::).
function inner4(g) {
  const v4 = (x, y) => [x >> 8, x & 255, y >> 8, y & 255].join(".");
  const zero = (from, to) => g.slice(from, to).every((x) => !x);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  if ((zero(0, 5) && (!g[5] || g[5] === 0xffff)) || (zero(0, 4) && g[4] === 0xffff && !g[5]) || (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6))) return v4(g[6], g[7]);
  return null;
}
// Addresses on this computer or the home network (and other non-public ones).
export function privateIp(ip) {
  ip = String(ip).replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  const g = groups(ip);
  if (!g) return false;
  const in4 = inner4(g);
  if (in4) return privateIp(in4);
  // fc00::/7 home networks, fe80::/10 and fec0::/10 this network, ff00::/8 multicast, 64:ff9b:1::/48 a network's own NAT64
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff80) === 0xfe80 || (g[0] & 0xff00) === 0xff00 || (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1);
}

// Never reached, whatever asks: Docker's control port (it hands out every container's settings, passwords included)
// and the cloud "metadata" addresses (they hand out the machine's keys). The home network is fine unless publicOnly.
const LIMIT = 3_000_000; // bytes, after unpacking
const TIME = 12_000; // ms for the whole ask, redirects included
const HOPS = 3;
const DOCKER_PORTS = new Set([2375, 2376]);
const BAD_NAMES = new Set(["metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);
const badIps = new net.BlockList();
badIps.addSubnet("169.254.0.0", 16, "ipv4"); // link-local, where cloud metadata lives (169.254.169.254)
badIps.addAddress("100.100.100.200", "ipv4"); // Alibaba Cloud metadata
badIps.addSubnet("fe80::", 10, "ipv6");
badIps.addAddress("fd00:ec2::254", "ipv6"); // AWS metadata over IPv6

const blocked = () => Object.assign(new Error("That address isn't allowed."), { blocked: true });
const notPublic = () => Object.assign(new Error("that address is on a private network"), { blocked: true });
const portOf = (u) => Number(u.port) || (u.protocol === "https:" ? 443 : 80);
const bare = (h) => h.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
const badIp = (ip) => { const g = groups(ip), in4 = g && inner4(g); return (!!in4 && badIps.check(in4, "ipv4")) || badIps.check(ip.replace(/%.*$/, ""), g ? "ipv6" : "ipv4"); };

// Where Docker's API is, if it is reached over the network (DOCKER_HOST=tcp://socket-proxy:2375).
function dockerTarget(v) {
  if (!v || !/^(tcp|https?):\/\//i.test(v)) return null;
  try {
    const u = new URL(v.replace(/^tcp:/i, "http:"));
    return { host: bare(u.hostname), port: Number(u.port) || (/^https/i.test(v) ? 2376 : 2375) };
  } catch { return null; }
}

export function guard({ dockerHost = process.env.DOCKER_HOST, lookup = dns.lookup, timeout = TIME } = {}) {
  const docker = dockerTarget(dockerHost);
  const dockerIps = () => new Promise((resolve) => {
    if (!docker) return resolve([]);
    if (net.isIP(docker.host)) return resolve([docker.host]);
    lookup(docker.host, { all: true }, (err, a) => resolve(err ? [] : a.map((x) => x.address)));
  });
  // What can be told from the address alone. pub: only public addresses (allow: hosts that may be on the home network).
  function check(u, pub = false, allow = []) {
    if (!/^https?:$/.test(u.protocol)) throw blocked();
    const host = bare(u.hostname), port = portOf(u);
    if (DOCKER_PORTS.has(port) || BAD_NAMES.has(host)) throw blocked();
    // Docker's host by name (socket-proxy) is off limits on every port; by address, only its own port (with
    // DOCKER_HOST=http://127.0.0.1:2375, apps on this computer's other ports are still fine)
    if (docker && host === docker.host && (!net.isIP(host) || port === docker.port)) throw blocked();
    if (net.isIP(host) && badIp(host)) throw blocked();
    if (pub && !allow.includes(host) && (net.isIP(host) ? privateIp(host) : host === "localhost" || host.endsWith(".localhost"))) throw notPublic();
  }
  // The address the name turned into.
  async function checkIp(ip, port, pub) {
    if (badIp(ip)) throw blocked();
    if (pub && privateIp(ip)) throw notPublic();
    if (docker && port === docker.port && (await dockerIps()).includes(ip)) throw blocked();
  }
  // For http.request: resolve, then refuse if any answer is off limits; the connection goes to the address checked.
  const safeLookup = (port, pub) => (host, opts, cb) => {
    lookup(host, { ...opts, all: true }, async (err, addrs) => {
      if (err) return cb(err);
      if (!addrs?.length) return cb(new Error("no address"));
      try { for (const a of addrs) await checkIp(a.address, port, pub); } catch (e) { return cb(e); }
      if (opts?.all) cb(null, addrs);
      else cb(null, addrs[0].address, addrs[0].family);
    });
  };

  // Whether a certificate is for this name: nothing when it is, else what is wrong with it. What a server sends can't
  // make it throw: it runs inside the connection, where nothing would catch it.
  const identity = (name, cert) => { try { return tls.checkServerIdentity(name, cert); } catch (e) { return e instanceof Error ? e : new Error("its certificate can't be read"); } };
  // The certificate an https server showed: whether it is trusted as it is, and the top of the chain it sent (what
  // a person can choose to trust: a home server's own root or intermediate lasts, its leaf is renewed often).
  function peerCert(sock) {
    if (!sock?.getPeerCertificate) return null;
    let c = sock.getPeerCertificate(true);
    if (!c?.raw) return null;
    // the name it is for: the first of its names (or the old kind, CN) that a check accepts; "" when it has none
    const leaf = c, listed = [...String(c.subjectaltname ?? "").matchAll(/(?:DNS|IP Address):([^,\s"]+)/g)].map((m) => m[1]);
    const host = [...listed, ...[].concat(c.subject?.CN ?? [])].map((n) => n.replace(/^\*\./, "any.")).find((n) => n && !identity(n, leaf)) ?? "";
    for (let i = 0; i < 8 && c.issuerCertificate && c.issuerCertificate !== c && c.issuerCertificate.raw; i++) c = c.issuerCertificate;
    const pem = `-----BEGIN CERTIFICATE-----\n${c.raw.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
    return { trusted: !!sock.authorized, why: sock.authorizationError ? String(sock.authorizationError) : null, pem,
      fingerprint: c.fingerprint256, host, name: String([].concat(c.subject?.CN ?? c.subject?.O ?? "")[0]) };
  }
  // One request: { status, url, headers, body (a Buffer) }; a redirect comes back as it is (with headers.location).
  function once(u, o, deadline, pub) {
    return new Promise((resolve, reject) => {
      const port = portOf(u);
      const lib = u.protocol === "https:" ? https : http;
      let done = false;
      const fail = (e) => { if (!done) { done = true; clearTimeout(timer); req.destroy(); reject(e); } };
      const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
      const timer = setTimeout(() => fail(new Error("didn't answer in time")), Math.max(1, deadline - Date.now()));
      const req = lib.request(u, { method: o.method, headers: { "user-agent": "Calendar", "accept-encoding": "gzip, deflate, br", ...o.headers },
        lookup: safeLookup(port, pub), ...(o.insecure ? { rejectUnauthorized: false } : {}),
        // a certificate the person said to trust (a home server's own): checked like any other, with it as the root
        ...(o.ca && !o.insecure ? { ca: o.ca, allowPartialTrustChain: true } : {}),
        // anyName: a server found in Docker is reached by an address Docker gave (an IP, a container name) that its
        // certificate doesn't name; the certificate itself is still checked, and that it is for the name given here
        // (true, only with ca: whatever name)
        checkServerIdentity: (h, cert) => (o.anyName && !o.insecure && typeof o.anyName !== "string" && o.ca ? undefined : identity(typeof o.anyName === "string" && !o.insecure ? o.anyName : h, cert)),
        // reading the certificate needs a connection of its own (a reused or resumed one may not show it)
        ...(o.peer ? { agent: false } : {}) }, (res) => {
        const status = res.statusCode;
        let cert = null;
        if (o.peer) { try { cert = peerCert(res.socket); } catch { return fail(new Error("its certificate can't be read")); } }
        const out = { status, url: u.href, headers: res.headers, ...(o.peer ? { cert } : {}) };
        if ((status >= 300 && status < 400 && res.headers.location) || o.noBody || o.method === "HEAD") {
          res.resume(); req.destroy();
          return finish({ ...out, body: Buffer.alloc(0) });
        }
        const len = Number(res.headers["content-length"]);
        if (!o.cut && len > o.max) return fail(new Error("it's too big"));
        const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
        const unpack = enc === "gzip" || enc === "x-gzip" ? zlib.createGunzip() : enc === "deflate" ? zlib.createInflate() : enc === "br" ? zlib.createBrotliDecompress() : null;
        const stream = unpack ? res.pipe(unpack) : res;
        const parts = [];
        let size = 0;
        // Counted as it arrives (and after unpacking), so a huge or endless answer is cut off early.
        stream.on("data", (d) => {
          if (done) return;
          if (size + d.length > o.max) {
            if (!o.cut) return fail(new Error("it's too big"));
            parts.push(d.subarray(0, o.max - size));
            req.destroy();
            return finish({ ...out, body: Buffer.concat(parts) });
          }
          size += d.length; parts.push(d);
        });
        stream.on("error", fail);
        res.on("error", fail);
        stream.on("end", () => finish({ ...out, body: Buffer.concat(parts) }));
      });
      req.on("error", fail);
      if (o.signal?.aborted) return fail(new Error("no longer needed"));
      o.signal?.addEventListener("abort", () => fail(new Error("no longer needed")), { once: true });
      req.end(o.body);
    });
  }

  // Whether an address is on the home network: it is one, or its name leads to one.
  const atHome = (u) => new Promise((resolve) => {
    const host = bare(u.hostname);
    if (net.isIP(host)) return resolve(privateIp(host));
    lookup(host, { all: true }, (err, a) => resolve(!err && a.some((x) => privateIp(x.address))));
  });

  // Ask an address. A redirect from a public address is followed only to another public one: a link's owner can't use
  // Calendar to reach into the home network. Options: method, headers (always sent), keys (sent only to the address's own origin, not on to
  // wherever it redirects), max bytes (refused when bigger, or cut there with cut: true), hops (redirects followed;
  // 0: the redirect itself is the answer), publicOnly with allowHosts, insecure (home servers' own certificates),
// ca (a certificate to trust as the root, checked as usual otherwise), peer (the answer says which certificate it had),
  // noBody (only the status and headers are wanted), body (what is sent, for PROPFIND and REPORT), signal (an
// AbortSignal: the request stops when it fires).
  async function request(url, { method = "GET", headers = {}, keys = {}, max = LIMIT, cut = false, hops = HOPS, publicOnly = false, allowHosts = [],
    insecure = false, ca = null, anyName = false, peer = false, noBody = false, time = timeout, body: sent, signal } = {}) {
    const deadline = Date.now() + time;
    const allow = allowHosts.map((h) => bare(String(h)));
    let u = new URL(url);
    const origin = u.origin;
    let outside = publicOnly;
    for (let hop = 0; ; hop++) {
      check(u, outside, allow);
      const host = bare(u.hostname);
      const pub = outside && !allow.includes(host);
      if (net.isIP(host)) await checkIp(host, portOf(u), pub); // no name to resolve, so the connect-time check won't run
      const r = await once(u, { method, headers: { ...headers, ...(u.origin === origin ? keys : {}) }, max, cut, insecure, ca, anyName, peer, noBody, body: sent, signal }, deadline, pub);
      if (r.status >= 300 && r.status < 400 && r.headers.location && hops > 0) {
        if (hop >= hops) throw new Error("too many redirects");
        outside ||= !(await atHome(u));
        u = new URL(r.headers.location, u);
        continue;
      }
      return r;
    }
  }

  // GET an address's text; anything but a 2xx answer is an error.
  async function get(url, keys = {}) {
    const r = await request(url, { keys });
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
    return r.body.toString("utf8");
  }
  return { check, get, request };
}

// The guard most of the server uses (DOCKER_HOST from the environment).
let shared;
export const safeFetch = (url, opts) => (shared ??= guard()).request(url, opts);
// A Headers object from a Node answer's headers (so callers can use .get()).
export const headersOf = (h) => new Headers(Object.entries(h ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]));
