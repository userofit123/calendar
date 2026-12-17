// The accounts' plain logic (core/accounts.js does the storage and the page): no storage, no page, so the tests can
// run it. An account: { id, kind, name, url? }. kind:
//  - here: a browser's own server, the one that served the page (its address is the page's; API on the same site)
//  - local: the apps' "this computer / this phone"
//  - server: another Calendar server, by its address (http or https only, no user or password in it)
export const MAX = 20;
const NAME_MAX = 60;
export const HERE_NAME = "This server";

// "192.168.1.5:8080", "home.example" or "https://home.example/dash/" → a full address. No scheme: http for a
// local address (an IP, localhost, a .local or .lan name, or one with a port), https otherwise.
export function serverAddress(input) {
  let s = String(input ?? "").trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null; // some other kind of address (javascript:, file:, ftp:…)
    const plain = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\]|[^/:]+\.(local|lan|home|internal))(:\d+)?(\/|$)/i.test(s) || /^[^/]+:\d+(\/|$)/.test(s);
    s = (plain ? "http://" : "https://") + s;
  }
  return safeAddress(s);
}

// Only a web address of a server: http or https, with a host, without a user or password, a query or a fragment.
export function safeAddress(s) {
  let u;
  try { u = new URL(String(s ?? "")); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) return null;
  return (u.origin + u.pathname).replace(/\/+$/, "");
}

export const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url ?? ""); } };
export const cleanName = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
// The own name an account last heard from its server (ownName), kept as read back.
const ownOf = (a) => (cleanName(a.own) ? { own: cleanName(a.own) } : {});

// A page on https can't ask an http server anything (the browser blocks it as mixed content), except one on this
// computer itself. pageProtocol: "https:", "http:", "file:"… (the apps' pages: their own rules, never blocked here).
export function blockedMixed(pageProtocol, url, inApp = false) {
  if (inApp || pageProtocol !== "https:") return false;
  try { const u = new URL(url); return u.protocol === "http:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname); } catch { return false; }
}

// Whatever was read back from storage: only good accounts, each id and each server address once.
export function cleanList(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a.id !== "string" || !a.id || out.some((x) => x.id === a.id)) continue;
    if (a.kind === "server") {
      const url = safeAddress(a.url);
      if (!url || out.some((x) => x.url === url)) continue;
      out.push({ id: a.id, kind: "server", name: cleanName(a.name) || hostOf(url), url, ...ownOf(a) });
    } else if (a.kind === "local" || a.kind === "here") {
      if (out.some((x) => x.kind === a.kind)) continue;
      out.push({ id: a.id, kind: a.kind, name: cleanName(a.name) || (a.kind === "here" ? HERE_NAME : "This device"), ...ownOf(a) });
    }
    if (out.length >= MAX) break;
  }
  return out;
}

// The accounts at the start. saved: what storage had ({ list, active, chosen }); before: an address typed in before
// there were accounts (the apps only); inApp: the apps (else a browser, whose first account is its own server).
export function startState({ saved, before, inApp, newId, deviceName = "This device" }) {
  const list = cleanList(saved?.list);
  if (!inApp && !list.some((a) => a.kind === "here")) list.unshift({ id: newId(), kind: "here", name: HERE_NAME });
  if (inApp && list.some((a) => a.kind === "here")) list.splice(list.findIndex((a) => a.kind === "here"), 1); // never in the apps
  if (list.length) {
    const chosen = !inApp || (saved?.chosen ?? list.some((a) => a.kind === "server"));
    return { list, active: list.some((a) => a.id === saved?.active) ? saved.active : list[0].id, chosen: !!chosen };
  }
  const url = before && safeAddress(before);
  const first = url ? { id: newId(), kind: "server", name: hostOf(url), url } : { id: newId(), kind: "local", name: deviceName };
  return { list: [first], active: first.id, chosen: first.kind === "server" };
}

// Where the open account's server is (calendar:server): a server's own address; "keep" for a browser's own server
// (whatever this account kept: usually nothing, the page's own site); the apps' local account is handled apart.
export const baseFor = (acc) => (acc?.kind === "server" ? acc.url : "keep");

// Adds a server. Throws a plain reason.
export function addServerTo(list, input, newId) {
  const url = serverAddress(input);
  if (!url) throw new Error("That isn't a web address. Try something like 192.168.1.10:8080.");
  if (list.some((a) => a.url === url)) throw new Error("That server is already in your list.");
  if (list.length >= MAX) throw new Error(`That's ${MAX} already. Remove one first.`);
  return { list: [...list, { id: newId(), kind: "server", name: hostOf(url), url }], url };
}

// A browser's own server is never removed (the page is on it). Gives the list left and the account to open
// (null: stay on the one open).
export function removeFrom(list, id, active) {
  const a = list.find((x) => x.id === id);
  if (!a || a.kind === "here" || list.length < 2) return { list, open: null };
  const left = list.filter((x) => x.id !== id);
  return { list: left, open: id === active ? (left.find((x) => x.kind === "here") ?? left[0]).id : null };
}

// The server's own name (own: the last one heard), once known, replaces one nobody chose here:
// the address, "This server", or an own name heard before, so a name given on the server later still comes through
//. host: the server's host name, the own name it had before it was given one (accounts from before `own`).
export function ownName(list, id, name, host = "") {
  const n = cleanName(name);
  const a = list.find((x) => x.id === id);
  if (!n || !a || a.kind === "local" || (a.name === n && a.own === n)) return list;
  const untouched = a.name === a.own || (!!host && a.name === cleanName(host)) || (a.kind === "here" ? a.name === HERE_NAME : a.name === hostOf(a.url));
  return list.map((x) => (x.id === id ? { ...x, own: n, ...(untouched && { name: n }) } : x));
}

// What the switcher's button calls a server: its name; "This server" (nobody named it, and its own name isn't known
// yet) tells nobody which one is open, so where it is (its host) instead.
export const shortName = (name, url) => (name === HERE_NAME && url ? hostOf(url) : String(name ?? ""));
