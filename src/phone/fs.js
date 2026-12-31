// The calendar's files on the phone: kept in the app's own storage (IndexedDB), read once into memory at the start
// (load) and written back at once after each change, so the server's code can read and write them as it does a disk.
// Nothing leaves the phone. Passwords are encrypted on their way to the storage (secrets.js).
// A change is answered only once it is in the storage (server.js waits for flush), so closing the app right after it
// loses nothing. Writes go one after another, each whole or not at all. One that fails stays on the list, is tried
// again, and the person is told (onTrouble).
import { adopt, reveal, sealAll, stored, unsealed } from "./secrets.js";

const DB = "calendar-phone", STORE = "files";
const TIME = 10_000, RETRY = 2000, RETRY_MAX = 60_000;
const files = new Map();
const dirty = new Set(); // changed since they were last stored
let db = null, loaded = false, saving = null, retry = null, wait = RETRY;
const missing = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
const done = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
function inTime(work) {
  let timer;
  return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error("the storage didn't answer")), TIME); })]).finally(() => clearTimeout(timer));
}

// What the person should know: "open" (what was kept can't be read), "full" or "save" (the latest changes aren't stored
// yet), null (all is well again). Said once, and again when something more is changed that can't be stored.
let tell = () => {}, trouble = null, unsaid = true;
export const onTrouble = (fn) => { tell = fn; if (trouble) fn(trouble); };
function say(what) {
  if (what ? !unsaid : !trouble) return;
  trouble = what; unsaid = !what;
  tell(what);
}

async function open() {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  const opened = await inTime(done(r));
  opened.onclose = () => { if (db === opened) db = null; };
  return opened;
}

// Read everything kept before (once, before the calendar is asked anything). Fails when the storage can't be read:
// starting empty then would show no calendars, and could later be written over the real ones.
export async function load() {
  if (loaded) return;
  try {
    db = await open();
    const store = db.transaction(STORE).objectStore(STORE);
    const [keys, values] = await inTime(Promise.all([done(store.getAllKeys()), done(store.getAll())]));
    const texts = await reveal(values);
    keys.forEach((k, i) => files.set(k, texts[i]));
  } catch (e) { db = null; say("open"); throw e; }
  loaded = true;
  say(null);
  for (const [k, text] of files) { const now = adopt(k, text); if (now) { files.set(k, now); changed(k); } }
  // asks the phone not to clear it when space runs low
  try { navigator.storage?.persist?.()?.catch?.(() => {}); } catch {}
}

// All of them or none. (strict: on the disk itself, not only handed to the system)
const put = (texts) => inTime(new Promise((ok, fail) => {
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" }), store = tx.objectStore(STORE);
  tx.oncomplete = () => ok();
  tx.onabort = () => fail(tx.error ?? new Error("the storage refused"));
  for (const [k, text] of texts) text === null ? store.delete(k) : store.put(text, k);
  tx.commit?.();
}));

async function save() {
  try {
    while (dirty.size) {
      if (!db) { // closed under the app: whatever it no longer has is written again too
        db = await open();
        const there = new Set(await inTime(done(db.transaction(STORE).objectStore(STORE).getAllKeys())));
        for (const k of files.keys()) if (!there.has(k)) dirty.add(k);
      }
      // new passwords are encrypted first (asked again if one was added meanwhile)
      for (let ids; (ids = unsealed([...dirty].map((k) => files.get(k) ?? ""))).length; ) await sealAll(ids);
      const texts = new Map([...dirty].map((k) => [k, files.has(k) ? stored(files.get(k)) : null]));
      dirty.clear();
      try { await put(texts); } catch (e) { for (const k of texts.keys()) dirty.add(k); throw e; }
    }
    wait = RETRY;
    say(null);
  } catch (e) {
    const full = e?.name === "QuotaExceededError";
    if (!full) { try { db?.close?.(); } catch {} db = null; } // opened afresh for the next try
    retry = setTimeout(flush, wait);
    retry.unref?.();
    wait = Math.min(wait * 2, RETRY_MAX);
    say(full ? "full" : "save");
  }
  saving = null; // (with nothing awaited since the last look at the list, so no change falls in between)
}
// Resolves once every change so far is stored, or the try failed (it is said then, and tried again).
export function flush() {
  if (saving) return saving;
  clearTimeout(retry);
  if (!loaded || !dirty.size) return Promise.resolve();
  return (saving = save());
}
// (after the code that is running now, so a file written under another name first and then renamed is one write)
const changed = (p) => { dirty.add(p); unsaid = true; wait = RETRY; queueMicrotask(flush); };
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => flush());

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
