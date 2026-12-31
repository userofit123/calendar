// Priore keys kept for each person, so a key typed once for a Priore calendar can be picked
// again for another calendar. Several Priore accounts are fine; each key is one entry.
// The keys stay in priore-keys.json / priore-keys-<user>.json (mode 600); the browser only gets an id and a name:
// the account and the key's own name, as Priore's GET /me tells them.
import path from "node:path";
import crypto from "node:crypto";
import { guard } from "./net.js";
import { secretBox } from "./secrets.js";
import { savedFile } from "./saved.js";

const PRIORE = "https://app.priore.app";
export const prioreBase = (url) => (!url || /^https:\/\/(www\.)?priore\.app\/?$/i.test(url) ? PRIORE : String(url).replace(/\/+$/, ""));
const ME_MS = 10 * 60_000;

export function createPrioreKeys(dir, opts = {}) {
  const { request } = guard(opts);
  const box = secretBox(dir); // the keys are kept encrypted in the file (secrets.js)
  const time = opts.time ?? 8000;
  const files = new Map();
  const file = (u) => files.get(u) ?? files.set(u, savedFile(path.join(dir, u === "me" ? "priore-keys.json" : `priore-keys-${u}.json`), { ok: (v) => Array.isArray(v?.keys) })).get(u);
  // A key saved with a secret key that isn't here now (secrets.js): kept as it is, but it can't be used.
  const locked = (k) => !!box.locked?.(k);
  const idOf = (url, key) => crypto.createHash("sha256").update(`${prioreBase(url)}\n${key}`).digest("hex").slice(0, 16);
  // { keys: [...], seeded }: the first read also takes in the keys already in the person's calendars
  // (from before keys were kept here); a key forgotten later isn't brought back from them.
  function read(u) {
    const f = file(u).read();
    const list = (f?.keys ?? []).map((k) => ({ ...k, key: box.open(k.key) })).filter((k) => k.key);
    if (!f?.seeded && !file(u).trouble) {
      const inUse = opts.collect?.(u) ?? [];
      if (inUse.some((x) => locked(x?.key))) return list; // (taken in once they can be opened)
      for (const x of inUse) if (x?.key && !list.some((k) => k.id === idOf(x.url, x.key))) list.push(entry(x.url, x.key));
      file(u).tryWrite(sealed(list));
    }
    return list;
  }
  const sealed = (keys) => ({ keys: keys.map((k) => ({ ...k, key: box.seal(k.key) })), seeded: true });
  const write = (u, keys) => file(u).write(sealed(keys));
  const entry = (url, key) => ({ id: idOf(url, key), url: prioreBase(url), key, at: Date.now() });

  // Keep a key (when it's new). Returns its id.
  function remember(u, url, key) {
    if (!key || locked(key)) return null;
    const list = read(u), id = idOf(url, key);
    if (!list.some((k) => k.id === id && !locked(k.key))) write(u, [...list.filter((k) => k.id !== id), entry(url, key)]);
    return id;
  }
  // { url, key } of a kept key, or null.
  function resolve(u, id) { const k = read(u).find((x) => x.id === String(id ?? "") && !locked(x.key)); return k ? { url: k.url, key: k.key } : null; }

  // Who a key belongs to (GET /me), kept 10 minutes: { account, keyName, person } or { error }.
  const told = new Map();
  async function whose(url, key) {
    const k = idOf(url, key), hit = told.get(k);
    if (hit && Date.now() - hit.at < ME_MS) return hit.v;
    let v;
    try {
      const r = await request(new URL("/api/v1/me", prioreBase(url)).href, { keys: { authorization: `Bearer ${key}`, accept: "application/json" }, time });
      if (r.status === 401 || r.status === 403) v = { error: "key" };
      else if (r.status < 200 || r.status >= 300) v = { error: "unreachable" };
      else {
        const d = JSON.parse(r.body.toString("utf8"))?.data ?? {};
        const s = (x) => (x == null ? "" : String(x).slice(0, 80));
        v = { account: s(d.account_name), keyName: s(d.key?.name), person: s(d.name) };
      }
    } catch (e) { v = { error: e.blocked ? "blocked" : "unreachable" }; }
    told.set(k, { at: Date.now(), v });
    return v;
  }
  const host = (url) => { try { const h = new URL(url).host; return h === "app.priore.app" ? "" : h; } catch { return ""; } };

  const routes = {
    // The person's kept keys: [{ id, account, keyName, host, error? }]; `used` lists where each is in use.
    "GET /api/priore/keys": async (req, res, url, send) => {
      const list = read(req.user.id);
      const used = opts.usedBy?.(req.user.id) ?? new Map();
      send(res, 200, { keys: await Promise.all(list.map(async (k) => ({ id: k.id, host: host(k.url), ...(locked(k.key) ? { error: "locked" } : await whose(k.url, k.key)), used: used.get(k.id) ?? [] }))) });
    },
    // Forget a kept key. What uses it keeps working (each keeps its own copy).
    "DELETE /api/priore/keys": (req, res, url, send) => {
      const id = url.searchParams.get("id"), list = read(req.user.id);
      const left = list.filter((k) => k.id !== id);
      if (left.length !== list.length) write(req.user.id, left);
      send(res, 200, { ok: true });
    },
  };
  Object.defineProperty(routes, "remember", { value: remember });
  Object.defineProperty(routes, "resolve", { value: resolve });
  Object.defineProperty(routes, "idOf", { value: idOf });
  Object.defineProperty(routes, "whose", { value: whose });
  return routes;
}
