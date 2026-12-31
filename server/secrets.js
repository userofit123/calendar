// Passwords and keys that Calendar keeps for other servers (CalDAV passwords, Priore keys) are written encrypted
// (AES-256-GCM), so a copy of the settings files alone (a backup, a synced folder) doesn't give them away.
// The key is CALENDAR_SECRET_KEY (64 hex characters, so it can be kept apart from the data), or else secret.key,
// made in the data folder (mode 600) the first time something is encrypted. Both are tried for opening, so setting
// CALENDAR_SECRET_KEY later, or starting once without it, loses nothing. Values written before this was added are read
// as they are and encrypted the next time their file is written.
// A value that no key here opens is given back as it is, still encrypted (locked), so it is saved again unchanged and
// works once its key is back. Whoever uses a value asks locked() first.
import path from "node:path";
import crypto from "node:crypto";
import { savedFile } from "./saved.js";

const MARK = "enc1:";
const HEX = /^[0-9a-f]{64}$/i;

export function secretBox(dir) {
  const env = process.env.CALENDAR_SECRET_KEY, own = env && HEX.test(env) ? Buffer.from(env, "hex") : null;
  const file = savedFile(path.join(dir, "secret.key"), { text: true, ok: (v) => HEX.test(v) });
  let kept = null, told = false;
  const stored = () => { const v = kept ? null : file.read(); if (v) kept = Buffer.from(v, "hex"); return kept; };
  function make() {
    const k = crypto.randomBytes(32);
    file.write(k.toString("hex"));
    return (kept = k);
  }
  if (env && !own) console.warn("Calendar: CALENDAR_SECRET_KEY isn't 64 hex characters, so it isn't used.");
  function unseal(k, b) {
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    } catch { return null; }
  }
  return {
    seal(v) {
      if (typeof v !== "string" || !v || v.startsWith(MARK)) return v;
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", own ?? stored() ?? make(), iv);
      const data = Buffer.concat([c.update(v, "utf8"), c.final()]);
      return MARK + Buffer.concat([iv, c.getAuthTag(), data]).toString("base64url");
    },
    open(v) {
      if (typeof v !== "string" || !v.startsWith(MARK)) return v;
      const b = Buffer.from(v.slice(MARK.length), "base64url");
      const plain = (own && unseal(own, b)) ?? (stored() && unseal(stored(), b));
      if (plain !== null) return plain;
      if (!told) console.warn("Calendar: a saved password can't be opened, because the key it was saved with isn't here. It is kept as it is. Put the key back (CALENDAR_SECRET_KEY, or secret.key in the data folder) and start Calendar again, or type the password again.");
      told = true;
      return v;
    },
    locked: (v) => typeof v === "string" && v.startsWith(MARK),
  };
}
