// The few pieces of node:crypto the calendar code uses (the demo and the Android app's own account). The hash only has
// to match itself here: ids and keys made and checked on this device.
const c = globalThis.crypto;
const hex = (a) => [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (a) => btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = (a) => { a.toString = (to) => (to === "hex" ? hex(a) : to === "base64url" ? b64url(a) : btoa(String.fromCharCode(...a))); return a; };

export function randomBytes(n) { const a = new Uint8Array(n); c.getRandomValues(a); return bytes(a); }
export function randomUUID() {
  if (c.randomUUID) return c.randomUUID();
  const h = hex(randomBytes(16));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export function createHash() {
  let text = "";
  return {
    update(s) { text += String(s); return this; },
    digest(enc) {
      const out = new Uint8Array(32);
      let h = 0x811c9dc5;
      for (let i = 0; i < 32; i++) { for (const ch of text + i) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193); out[i] = h & 255; }
      return enc ? bytes(out).toString(enc) : bytes(out);
    },
  };
}
export function timingSafeEqual(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }
export default { randomBytes, randomUUID, createHash, timingSafeEqual };
