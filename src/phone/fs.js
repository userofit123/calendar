// The calendar's files on the phone: kept in the app's own storage (IndexedDB), read once into memory at the start
// (load) and written back a moment after each change, so the server's code can read and write them as it does a
// disk. Nothing leaves the phone. Passwords are encrypted on their way to the storage (secrets.js).
import { adopt, reveal, sealAll, stored, unsealed } from "./secrets.js";

const DB = "calendar-phone", STORE = "files";
const files = new Map();
const dirty = new Set();
let db = null, timer = null;
const missing = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
const done = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

function open() {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  return done(r);
}

// Read everything kept before (once, before the calendar is asked anything).
export async function load() {
  try {
    db = await open();
    const store = db.transaction(STORE).objectStore(STORE);
    const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    const texts = await reveal(values);
    keys.forEach((k, i) => files.set(k, texts[i]));
    for (const [k, text] of files) { const now = adopt(k, text); if (now) { files.set(k, now); changed(k); } }
  } catch { db = null; } // no storage: works for this run only
  // asks the phone not to clear it when space runs low
  try { await navigator.storage?.persist?.(); } catch {}
}

// Written back together, a moment after the last change, and at once when the app goes to the background.
export async function flush() {
  clearTimeout(timer); timer = null;
  if (!db || !dirty.size) return;
  // new passwords are encrypted first (asked again if one was added meanwhile); without any, it is written at once
  for (let ids; (ids = unsealed([...dirty].map((k) => files.get(k) ?? ""))).length; ) await sealAll(ids);
  if (!dirty.size) return; // written by another flush while this one waited
  const keys = [...dirty]; dirty.clear();
  const tx = db.transaction(STORE, "readwrite"), store = tx.objectStore(STORE);
  for (const k of keys) files.has(k) ? store.put(stored(files.get(k)), k) : store.delete(k);
  await new Promise((ok) => { tx.oncomplete = tx.onerror = tx.onabort = ok; });
}
const changed = (p) => { dirty.add(p); clearTimeout(timer); timer = setTimeout(flush, 300); };
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

export function readFileSync(p) { if (!files.has(p)) throw missing(p); return files.get(p); }
export function writeFileSync(p, data) { files.set(p, String(data)); changed(p); }
export function renameSync(a, b) { if (!files.has(a)) throw missing(a); files.set(b, files.get(a)); files.delete(a); changed(a); changed(b); }
export function rmSync(p) { if (files.delete(p)) changed(p); }
export function existsSync(p) { return files.has(p); }
export function mkdirSync() {}
export function readdirSync(dir) {
  const pre = dir.replace(/\/+$/, "") + "/";
  return [...files.keys()].filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes("/")).map((k) => k.slice(pre.length));
}
export default { readFileSync, writeFileSync, renameSync, rmSync, existsSync, mkdirSync, readdirSync };
