// The passwords and keys of the calendars kept on the phone, encrypted in the app's storage with a key that Android's
// keystore holds (CalendarSecretsPlugin.java). The server's code seals and opens them at once (server/secrets.js), but
// the keystore answers a moment later, so its work is done where the files are read and written (fs.js): in memory a
// file holds a stand-in for each password, and storage only ever gets the encrypted one.
// If the keystore can't encrypt, the password is stored as it is, as before this was added, and tried again at the
// next start. One that can't be opened (another phone's, say) is kept as it was stored, never dropped, and counts as locked:
// it is never sent as a password, and the person is asked to type it again.
import { randomBytes } from "../demo/shims/crypto.js";

const MARK = "ks1:", SEALED = /"ks1:([\w+/=]+)"/g;
const RUN = `held-${randomBytes(12).toString("hex")}-`; // new each run, so no text in a file can pass for a stand-in
const STAND_IN = new RegExp(`"(${RUN}\\d+)"`, "g");
const held = new Map(); // stand-in → { plain, sealed: undefined (not asked yet) | null (the keystore couldn't) | text }
const byPlain = new Map(); // plain → stand-in
const TIME = 10_000;

function hold(plain, sealed) {
  if (!byPlain.has(plain)) { const id = RUN + held.size; byPlain.set(plain, id); held.set(id, { plain, sealed }); }
  return byPlain.get(plain);
}

export const secretBox = () => ({
  seal: (v) => (typeof v !== "string" || !v || v.startsWith(MARK) || held.has(v) ? v : hold(v)),
  open: (v) => held.get(v)?.plain ?? v,
  locked: (v) => typeof v === "string" && v.startsWith(MARK),
});

// Many values in one call; null for each when the keystore doesn't answer.
async function keystore(what, values) {
  let timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("no answer")), TIME); });
    const r = await Promise.race([window.Capacitor.Plugins.CalendarSecrets[what]({ values }), late]);
    return values.map((_, i) => (typeof r.values[i] === "string" ? r.values[i] : null));
  } catch { return values.map(() => null); }
  finally { clearTimeout(timer); }
}

// The files as they were stored → as they are in memory: every encrypted password opened, behind its stand-in.
export async function reveal(texts) {
  const all = [...new Set(texts.flatMap((t) => [...t.matchAll(SEALED)].map((m) => m[1])))];
  if (!all.length) return texts;
  const plain = await keystore("open", all), ids = new Map();
  all.forEach((s, i) => { if (plain[i] !== null) ids.set(s, hold(plain[i], MARK + s)); });
  return texts.map((t) => t.replace(SEALED, (m, s) => (ids.has(s) ? `"${ids.get(s)}"` : m)));
}

// The stand-ins in these files that the keystore hasn't been asked about yet; and asking it.
export const unsealed = (texts) => [...new Set(texts.flatMap((t) => [...t.matchAll(STAND_IN)].map((m) => m[1])))].filter((id) => held.get(id)?.sealed === undefined);
export async function sealAll(ids) {
  const got = await keystore("seal", ids.map((id) => held.get(id).plain));
  ids.forEach((id, i) => { held.get(id).sealed = got[i] === null ? null : MARK + got[i]; });
}
// A file as it is in memory → as it is stored.
export const stored = (text) => text.replace(STAND_IN, (m, id) => (held.has(id) ? JSON.stringify(held.get(id).sealed ?? held.get(id).plain) : m));

// Files saved before passwords were encrypted (or when the keystore couldn't): the same file with a stand-in for each,
// or null when there is nothing to change.
export function adopt(file, text) {
  if (!/\/(calendar|priore-keys)\.json(\.copy)?$/.test(file)) return null;
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  const was = JSON.stringify(v), { seal } = secretBox();
  for (const x of Array.isArray(v?.sources) ? v.sources : []) { if (x?.dav?.pass) x.dav.pass = seal(x.dav.pass); if (x?.key) x.key = seal(x.key); }
  for (const k of Array.isArray(v?.keys) ? v.keys : []) if (k?.key) k.key = seal(k.key);
  const now = JSON.stringify(v);
  return now === was ? null : now; // (also when it was sealed before: this file still has it as it was typed)
}
