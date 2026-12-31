// The calendar servers (CalDAV) themselves: which ones run here (found among Docker's containers, services.js), how one is
// asked safely (its certificate, and where a password may go), and slowing down guesses at its sign-ins. The addresses of
// those found here come only from Docker, never from a request, so what a browser sends can't choose where a password goes.
import { findServices } from "./services.js";
import { probe } from "./caldav.js";
import { complain } from "./log.js";

// Why a server didn't answer, as the network said it (shown to the person, who chose the address)
export const netWhy = (e) => String(e?.cause?.code ?? e?.code ?? e?.message ?? "").slice(0, 200);
const LOCAL = { insecure: true };
const LOOPBACK = /^(localhost|127\.[\d.]+|::1)$/i; // (reached only from this machine itself)
// Why a server's calendars couldn't be listed. 422, not 401: a 401 would read as this person being signed out of Calendar.
// It answered, but not as a calendar server does (a 405 or 502 from a proxy in front of it): its answer, not
// "isn't answering"; it didn't answer: why not (refused, timed out, name not found, certificate)
export function notListed(res, send, e) {
  const error = e.login ? "login" : e.blocked ? "blocked" : e.status === 404 || e.elsewhere ? "not-caldav" : e.status ? "answered" : "unreachable";
  send(res, e.login ? 422 : 502, { error, ...(error === "answered" ? { status: e.status } : error === "unreachable" ? { detail: netWhy(e) } : {}) });
}
// A calendar on another host of the provider than the address typed (caldav.js, sameProvider) is never one at home.
// Nobody gave the password for that host but the server that named it, so only a valid certificate will do there.
export const elsewhere = ({ dav, url }) => !dav?.server && !!dav?.address && new URL(url).origin !== new URL(dav.address).origin;
// How a calendar's server is asked: one found here as before; one by address with the certificate trusted for it.
// A server found in Docker over https (pin): with a certificate of its own, that certificate, trusted the first time it
// was used (and kept), is the only one accepted from then on. With one that is valid as it is, only a valid one. Either
// way it must be for the same name as then (certName), whatever address Docker gives the server. No password is ever
// sent without that check.
export const tls = ({ dav, url }) => (elsewhere({ dav, url }) ? { publicOnly: true } : !dav?.server ? (dav?.ca ? { ca: dav.ca } : {}) : dav.ca ? { ca: dav.ca, anyName: dav.certName || true }
  : dav.certName && /^https:/i.test(url ?? "") ? { anyName: dav.certName } : {});
// The certificate a server found in Docker had, kept the first time it is used. (certName "": it names nothing usable)
// Asked with no password. Calendars added before this was kept get it on their next read.
export const certKept = (cert, address) => (cert.trusted ? { certName: new URL(address).hostname.replace(/^\[|\]$/g, "") } : { ca: cert.pem, fingerprint: cert.fingerprint, certName: cert.host ?? "" });
// A kept name that no check may ever accept (one with a space, a number address) is looked at once more: it was
// kept by an earlier version, from a certificate that names nothing usable.
const doubtful = (d) => !!d.ca && /^[\d.]+$|:|[^\x21-\x7f]/.test(d.certName ?? "");
// A CalDAV calendar that couldn't be read because of its server's certificate: not the one trusted for it (or no
// longer a valid one), or one past its date. (Node's codes, and the phone's words)
export const certTrouble = (src, e) => {
  if (src.kind !== "dav" || e?.status || e?.reason) return null;
  const said = `${e?.code ?? ""} ${e?.message ?? ""}`;
  const why = /CERT_HAS_EXPIRED|certificate (has )?expired|CertificateExpired/i.test(said) ? "cert-expired"
    : /SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)|CERT_(SIGNATURE|UNTRUSTED|REJECTED)|INVALID_(CA|PURPOSE)|ALTNAME|trust anchor|CertPath|not verified/i.test(said) ? "cert-changed" : null;
  return why && elsewhere(src) ? "cert-invalid" : why; // (that one can't be trusted by hand)
};

export function createDavServers({ request, check, store, sourceMs, listContainers, hostName }) {
  const { read, write } = store;
  // ---- Calendar servers here ----
  const where = new Map(); // container name → the address its CalDAV answered at
  let boxes = null; // the container list, or why there is none, kept a few seconds
  const containers = async () => {
    if (!boxes || Date.now() - boxes.at >= 10_000) {
      const got = await listContainers().then((list) => ({ list }), (error) => ({ error }));
      boxes = { at: Date.now(), ...got };
    }
    if (boxes.error) throw boxes.error;
    return boxes.list;
  };
  // Why the containers couldn't be listed the last time ("denied", "denied-host", "proxy", "away": index.js), or null when they could.
  const dockerTrouble = () => (boxes?.error ? boxes.error.docker ?? "away" : null);
  async function servers(only) {
    let list = [];
    try { list = findServices(await containers(), "caldav", hostName); }
    catch (e) { complain("servers", "Calendar: the calendar servers here couldn't be looked for:", e); }
    if (only) list = list.filter((s) => s.id === only);
    return Promise.all(list.map(async (s) => {
      // All asked at once; the best address that answers wins. A better one that is slow to fail (a container's name
      // outside Docker can take seconds to not resolve) gets a short grace, then the best answer so far wins.
      const stop = new AbortController();
      const tries = s.addresses.map((a) => probe(request, a, { ...LOCAL, signal: stop.signal }).then((state) => ({ state }), () => null));
      const got = new Array(tries.length);
      const r = await new Promise((resolve) => {
        let grace = null;
        const decide = (force) => {
          for (let i = 0; i < got.length; i++) {
            if (got[i] === undefined && !force) return;
            if (got[i]) { clearTimeout(grace); return resolve({ i, ...got[i] }); }
          }
          if (got.every((x) => x !== undefined)) resolve(null);
        };
        tries.forEach((t, i) => t.then((x) => { got[i] = x; if (x && !grace) grace = setTimeout(() => decide(true), 800); decide(false); }));
      });
      try {
        if (r) { where.set(s.id, s.addresses[r.i]); return { id: s.id, name: s.name, product: s.product, state: r.state }; }
        where.delete(s.id);
        return { id: s.id, name: s.name, product: s.product, state: "unreachable" };
      } finally { stop.abort(); }
    }));
  }
  // Where other devices reach the calendar servers here (DAVx⁵, GNOME, Thunderbird): the port each one publishes, never the
  // name or address it has only inside Docker, nor a port open only to this machine. host: null when only the page knows it.
  // The port and path are those findServices picked to ask it at; anything else in a label's address (a login) stays here.
  async function devices() {
    try {
      return (await containers() ?? []).flatMap((c) => {
        const svc = findServices([c], "caldav", hostName)[0];
        if (!svc) return [];
        const at = new URL(svc.addresses[0]), port = Number(at.port || (at.protocol === "https:" ? 443 : 80));
        const nets = Object.values(c.NetworkSettings?.Networks ?? {}), inside = [svc.id.toLowerCase(), ...nets.map((n) => n?.IPAddress)].includes(at.hostname);
        const open = (c.Ports ?? []).filter((x) => x.PublicPort && (inside ? x.PrivatePort : x.PublicPort) === port && (x.Type ?? "tcp") === "tcp"
          && !LOOPBACK.test(x.IP ?? "") && !nets.some((n) => n?.Gateway && n.Gateway === x.IP));
        const everywhere = (x) => !x.IP || x.IP === "0.0.0.0" || x.IP === "::";
        const p = open.find(everywhere) ?? open[0];
        if (!p) return [];
        return [{ name: svc.name, product: svc.product, https: at.protocol === "https:" || p.PrivatePort === 443, port: p.PublicPort, path: at.pathname,
          host: !everywhere(p) ? p.IP : hostName && !LOOPBACK.test(hostName) ? hostName : null }];
      });
    } catch (e) { complain("devices", "Calendar: the addresses for other devices couldn't be worked out:", e); return []; }
  }

  // ---- Signing in ----
  const failedLogins = new Map(); // `${user}:${server}:${calendar user}` → when sign-ins there were wrong, this last minute
  // (base: where it would go now. A password given to a server with a certificate isn't sent to one without)
  const savedLogin = (u, server, base) => read(u).sources.find((x) => (x.dav?.server === server || (x.dav?.address && `addr:${x.dav.address}` === server)) && x.dav.user && !store.locked(x.dav.pass)
    && (/^https:/i.test(base) || !/^https:/i.test(x.url ?? "")))?.dav;
  // A try at a calendar server's sign-in: { wait: seconds } when there were too many wrong ones, else { take }, which takes
  // this try back when it was a good one. It counts as a miss before it is sent, so many sent at once can't all get by.
  function tryLogin(u, server, user) {
    const k = `${u}:${server}:${String(user).slice(0, 200)}`, at = Date.now();
    const misses = (failedLogins.get(k) ?? []).filter((t) => at - t < 60_000);
    if (misses.length >= 5) return { wait: Math.ceil((misses[0] + 60_000 - at) / 1000) };
    failedLogins.set(k, [...misses, at]);
    return { take() { const now = failedLogins.get(k); if (now?.includes(at)) now.splice(now.indexOf(at), 1); } };
  }
  // A CalDAV server by its address (Radicale, Baïkal, Nextcloud somewhere else): the address the person typed, http(s),
  // and one the guard allows. "addr:<address>" names it like a server found here.
  const davAddress = (v) => {
    try {
      const u = new URL(String(v ?? "").trim());
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
      check(u);
      u.hash = ""; u.search = "";
      return u.href.replace(/\/?$/, "/");
    } catch { return null; }
  };

  // ---- Certificates ----
  // A server by address is checked like any https site. One with its own certificate (Caddy's local one, a self-made
  // one) is used only once the person has said to trust that certificate, seen by its fingerprint: it is asked first
  // with no password (to see the certificate), and from then on its certificate is the root it is checked against.
  async function certOf(address, how = LOCAL) {
    if (!address.startsWith("https:")) return null;
    const r = await request(address, { method: "PROPFIND", headers: { depth: "0" }, ...how, peer: true, noBody: true, hops: 0, time: sourceMs }); // (this server's own: not that of one it leads to)
    if (!r.cert) throw new Error("no certificate");
    return r.cert;
  }
  const looked = new Set(); // `${user}:${source}`: the ones looked at again (doubtful)
  async function pin(u, src) {
    if (!src.dav?.server || !/^https:/i.test(src.url ?? "")) return;
    const again = doubtful(src.dav) && !looked.has(`${u}:${src.id}`);
    if (src.dav.certName !== undefined && !again) return;
    const cert = await certOf(new URL(src.url).origin + "/", src.dav.ca ? { ca: src.dav.ca, anyName: true } : LOCAL);
    if (again) looked.add(`${u}:${src.id}`);
    const got = src.dav.ca ? { certName: cert.host ?? "" } : certKept(cert, src.url);
    src.dav = { ...src.dav, ...got };
    const all = read(u), saved = all.sources.find((x) => x.id === src.id);
    if (saved?.dav) { Object.assign(saved.dav, got); write(u, all); }
  }
  // where: the addresses found, for who adds or reads a calendar on one of them (servers(id) looks for it again).
  return { where, servers, dockerTrouble, devices, savedLogin, tryLogin, davAddress, certOf, pin };
}
