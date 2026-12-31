// How a calendar file (.ics) writes things down: text, long lines, moments and days. The one place for it: whatever
// writes a calendar file, or a part of one, does it with these.

// Text as a calendar file holds it. Every kind of line break becomes the written "\n", so text can never start a line
// (a property) of its own; other control characters aren't allowed in a file, so they go.
export const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|[\n\v\f\r\x85\u2028\u2029]/g, "\\n").replace(/(?!\t)\p{Cc}/gu, "");
// Lines longer than 75 bytes are folded (a space at the start of the next line), without splitting a character.
export function fold(line) {
  if (Buffer.byteLength(line) <= 75) return line;
  const out = [];
  let cur = "", len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}
// a moment (ms) as "20270102T090000Z"
export const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
// a day, "2027-01-02", as "20270102"
export const ymd = (s) => s.replace(/-/g, "");
