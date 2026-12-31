// Web Push, so a browser or an installed web app shows a reminder while Calendar isn't open (RFC 8030, 8291, 8292).
// Written with Node's own crypto, so the server keeps needing no other packages:
// - this server's own key pair (VAPID), made once and kept in the data folder; browsers tie a subscription to it;
// - each message encrypted for the one browser it goes to (aes128gcm), so the push service carrying it can't read it.
// Messages go only to the push services browsers use (a subscription names its address, and that address comes
// from the browser, so anything else is refused).
import crypto from "node:crypto";
import path from "node:path";
import { complain } from "./log.js";
import { savedFile } from "./saved.js";

const b64u = (b) => Buffer.from(b).toString("base64url");
const unb64u = (s) => Buffer.from(String(s), "base64url");

// The push services of Chrome and Edge and the other Chromium browsers (Google's), Firefox (Mozilla's), Safari
// (Apple's) and Windows (Microsoft's).
const SERVICES = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/];
export function endpointOk(endpoint) {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === "https:" && !u.username && !u.password && (u.port === "" || u.port === "443") && SERVICES.some((r) => r.test(u.hostname));
  } catch { return false; }
}

// This server's key pair, made the first time. keep(): saves a new pair that couldn't be saved yet (a full disk), or
// throws; asked before a browser is remembered, since its subscription only works with this pair.
export function loadKeys(dir) {
  const opened = (k) => ({ priv: crypto.createPrivateKey({ key: k.jwk, format: "jwk" }), pub: unb64u(k.pub) });
  const file = savedFile(path.join(dir, "push-key.json"), { ok: (k) => opened(k).pub.length === 65 });
  const kept = file.read();
  if (kept) return { ...opened(kept), keep() {} };
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = rawPublic(publicKey), made = { jwk: privateKey.export({ format: "jwk" }), pub: b64u(pub) };
  file.tryWrite(made);
  return { priv: privateKey, pub, keep() { if (file.behind) file.write(made); } };
}
// A public key as the 65 bytes browsers want (04 x y).
function rawPublic(key) {
  const j = key.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), unb64u(j.x), unb64u(j.y)]);
}

// The signed note that says the message comes from this server (RFC 8292), good for 12 hours.
export function vapidHeader(keys, endpoint, subject, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key: keys.priv, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${b64u(keys.pub)}`;
}

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
// The message, encrypted for one browser (RFC 8291 with the aes128gcm content coding of RFC 8188, one record).
export function encrypt(payload, sub, { salt = crypto.randomBytes(16), local = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }) } = {}) {
  const uaPublic = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  if (uaPublic.length !== 65 || auth.length < 16) throw new Error("bad subscription keys");
  const asPublic = rawPublic(local.publicKey);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(unb64u(local.privateKey.export({ format: "jwk" }).d));
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const text = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, text]);
}

// Send one message. fetcher: the server's network guard (net.js). Resolves to "ok", "gone" (the browser dropped the
// subscription: forget it) or "failed" (the log says why). topic: a message sent again takes the place of the first one
// at the push service, so it can't come twice.
export async function sendPush(fetcher, keys, sub, data, { subject, ttl = 3600, urgency = "high", topic } = {}) {
  if (!endpointOk(sub?.endpoint)) return "gone";
  try {
    const r = await fetcher(sub.endpoint, {
      method: "POST", hops: 0, publicOnly: true, max: 20_000, time: 15_000,
      headers: { ttl: String(ttl), urgency, ...(topic ? { topic } : {}), "content-encoding": "aes128gcm", "content-type": "application/octet-stream",
        authorization: vapidHeader(keys, sub.endpoint, subject) },
      body: encrypt(JSON.stringify(data), sub),
    });
    if (r.status === 404 || r.status === 410) return "gone";
    if (r.status >= 200 && r.status < 300) return "ok";
    throw new Error(`it answered ${r.status}`);
  } catch (e) {
    // (only the push service's name: the rest of the address is the browser's own)
    const { host } = new URL(sub.endpoint);
    complain(`push:${host}:${e.message}`, `Calendar: a notification couldn't be handed to ${host}: ${e.message}`);
    return "failed";
  }
}
