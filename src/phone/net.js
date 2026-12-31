// The network for the calendars kept on the phone: the same requests the server makes (server/net.js), sent by the
// app itself (CalendarHttpPlugin.java), since a page can't ask other sites, or send CalDAV's PROPFIND and REPORT.
// Redirects are followed here, one hop at a time, and a key (a password or a Priore key) only goes to the address it
// was meant for, never on to where that redirects. As on the server, a redirect from a public address never leads into
// the home network: the app says whether a redirecting address was at home, and refuses one that is with publicOnly.
const plugin = () => window.Capacitor?.Plugins?.CalendarHttp ?? null;
const LIMIT = 10_000_000, HOPS = 5, TIME = 20_000;
const blocked = () => Object.assign(new Error("blocked"), { blocked: true });
const text = (s) => ({ toString: () => s, length: s.length });

// What the page sent (src/phone/server.js hands it over as text).
export async function body(req) { return req.bodyText ?? ""; }
export async function bodyJson(req) { try { return JSON.parse(req.bodyText || "{}") ?? {}; } catch { return {}; } }

export function guard() {
  function check(u) { if (!/^https?:$/.test(u.protocol)) throw blocked(); }
  async function request(url, { method = "GET", headers = {}, keys = {}, max = LIMIT, hops = HOPS, insecure = false, ca = null, anyName = false,
    peer = false, noBody = false, time = TIME, body: sent, publicOnly = false } = {}) {
    const p = plugin();
    if (!p) throw new Error("no network");
    const deadline = Date.now() + time;
    let u = new URL(url);
    const origin = u.origin;
    let outside = publicOnly;
    for (let hop = 0; ; hop++) {
      check(u);
      const r = await p.request({ url: u.href, method, headers: { "user-agent": "Calendar", ...headers, ...(u.origin === origin ? keys : {}) },
        body: sent ?? null, timeout: Math.max(1000, deadline - Date.now()), insecure, ca, anyName, peer, noBody: noBody || method === "HEAD", max, publicOnly: outside })
        .catch((e) => { throw e?.message === "blocked" ? blocked() : e; });
      const out = { status: r.status, url: r.url ?? u.href, headers: r.headers ?? {}, body: text(r.body ?? ""), ...(peer ? { cert: r.cert ?? null } : {}) };
      if (out.status >= 300 && out.status < 400 && out.headers.location && hops > 0) {
        if (hop >= hops) throw new Error("too many redirects");
        outside ||= r.home !== true;
        u = new URL(out.headers.location, u);
        continue;
      }
      return out;
    }
  }
  async function get(url, keys = {}) {
    const r = await request(url, { keys });
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
    return r.body.toString("utf8");
  }
  return { check, get, request };
}
let shared;
export const safeFetch = (url, opts) => (shared ??= guard()).request(url, opts);
export const headersOf = (h) => new Headers(Object.entries(h ?? {}).map(([k, v]) => [k, String(v)]));
