// Each person's list of calendars: calendar.json, or calendar-<id>.json. Everything secret in it (addresses, passwords,
// keys) stays on the server. What a list can hold, and the switches over it, are here too.
import path from "node:path";
import crypto from "node:crypto";
import { secretBox } from "./secrets.js";
import { savedFile } from "./saved.js";

const COLORS = 22; // colours are picked from the app's palette (src/lib/calendar.js), by number, or are a calendar's own
// a new calendar's colour: the next of the offered ones (8-21; 0-7 are the look's, kept only for calendars that have one)
export const nextColor = (n) => 8 + (n % (COLORS - 8));
const HEX = /^#[0-9a-f]{6}$/i;
export const colorIn = (c) => (typeof c === "string" && HEX.test(c) ? c.toLowerCase() : Number.isInteger(c) ? Math.abs(c) % COLORS : null);
export const MAX_SOURCES = 30;
export const newId = () => crypto.randomBytes(6).toString("base64url");
export const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();
export const host = (u) => { try { return new URL(u).host; } catch { return ""; } };

// Switches over the calendars (R): all of them, and each kind (calendar server, holidays, web links, Priore, other
// apps). Off hides them (and their reminders) without changing each calendar's own switch, which comes back as it was.
export const KINDS = ["dav", "holiday", "ics", "focus", "feed", "upload"];
export const offOf = (store) => ({ all: !!store.off?.all, kinds: (store.off?.kinds ?? []).filter((k) => KINDS.includes(k)) });
export const muted = (store, s) => !!store.off?.all || !!store.off?.kinds?.includes(s.kind);

export function createStore(dir) {
  const file = (u) => path.join(dir, u === "me" ? "calendar.json" : `calendar-${u}.json`);
  // CalDAV passwords and Priore keys are kept encrypted in the file (secrets.js), and plain only while in use here.
  const box = secretBox(dir);
  // The only two places a saved password or key is taken out to be sent. One that can't be opened now (secrets.js) stops here.
  const usable = (v) => { if (box.locked?.(v)) throw Object.assign(new Error("its password can't be opened without the secret key"), { reason: "locked", login: true, untouched: true }); return v; };
  const credsOf = (src) => ({ user: src.dav.user, pass: usable(src.dav.pass) });
  const keyOf = (src) => usable(src.key);
  const sealed = (v) => ({ ...v, sources: v.sources.map((x) => (x.dav?.pass ? { ...x, dav: { ...x.dav, pass: box.seal(x.dav.pass) } } : x.key ? { ...x, key: box.seal(x.key) } : x)) });
  const opened = (v) => { for (const x of v.sources) { if (x.dav?.pass) x.dav.pass = box.open(x.dav.pass); if (x.key) x.key = box.open(x.key); } return v; };
  const files = new Map();
  const saved = (u) => files.get(u) ?? files.set(u, savedFile(file(u), { ok: (v) => Array.isArray(v?.sources) })).get(u);
  const write = (u, v) => saved(u).write(sealed(v));
  // null: nothing saved yet. A file that can't be read at all (a disk error) fails the request, so nothing is written either.
  const exists = (u) => {
    const v = saved(u).read();
    if (saved(u).trouble) throw new Error(`a person's calendars: the file ${saved(u).trouble}`);
    return v ? opened(v) : null;
  };
  // A person's calendars. holidaysChosen: a person who never chose gets their country's holidays (from the device's
  // time zone) the first time they open the calendar.
  function read(u) {
    const had = exists(u);
    if (had) return had;
    const s = { sources: [], holidaysChosen: false };
    saved(u).tryWrite(sealed(s));
    return s;
  }
  const findSrc = (u, id) => { const all = read(u); return { all, src: all.sources.find((s) => s.id === id) }; };
  // Whether a saved password or key can't be opened now.
  const locked = (v) => !!box.locked?.(v);
  return { read, write, exists, findSrc, credsOf, keyOf, locked };
}
