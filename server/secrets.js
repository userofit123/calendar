// Passwords and keys that Calendar keeps for other servers (CalDAV passwords, Priore keys) are written encrypted
// (AES-256-GCM), so a copy of the settings files alone (a backup, a synced folder) doesn't give them away.
// The key is CALENDAR_SECRET_KEY (64 hex characters, so it can be kept apart from the data), or else secret.key,
// made once in the data folder (mode 600). Values written before this was added are read as they are and
// encrypted the next time their file is written.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const MARK = "enc1:";
const cache = new Map();

export function secretBox(dir) {
  const k = keyOf(dir);
  return {
    seal(v) {
      if (typeof v !== "string" || !v || v.startsWith(MARK)) return v;
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv);
      const data = Buffer.concat([c.update(v, "utf8"), c.final()]);
      return MARK + Buffer.concat([iv, c.getAuthTag(), data]).toString("base64url");
    },
    open(v) {
      if (typeof v !== "string" || !v.startsWith(MARK)) return v;
      try {
        const b = Buffer.from(v.slice(MARK.length), "base64url");
        const d = crypto.createDecipheriv("aes-256-gcm", k, b.subarray(0, 12));
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
      } catch { return null; } // another key: as if it was never saved (the person types it again)
    },
  };
}

function keyOf(dir) {
  const env = process.env.CALENDAR_SECRET_KEY;
  if (env && /^[0-9a-f]{64}$/i.test(env)) return Buffer.from(env, "hex");
  const file = path.join(dir, "secret.key");
  if (cache.has(file)) return cache.get(file);
  let k;
  try { k = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex"); } catch {}
  if (k?.length !== 32) {
    k = crypto.randomBytes(32);
    fs.mkdirSync(dir, { recursive: true });
    try { fs.writeFileSync(file, k.toString("hex"), { mode: 0o600, flag: "wx" }); }
    catch (e) { if (e.code !== "EEXIST") throw e; k = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex"); }
  }
  cache.set(file, k);
  return k;
}
