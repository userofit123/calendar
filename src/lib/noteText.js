// An event's notes as pieces to show: plain text and links. Calendars (Google's above all) often send HTML
// in the description; it is turned into text here (never put in the page as HTML), keeping its links.
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const SAFE = /^(https?:|mailto:|tel:)/i;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)\]'}]/gi;

// The Android app opens a link to its own address inside itself, as a part of Calendar, so a link that came with an event
// may not lead there: it is shown as text. The app compares the scheme and the host only, so any port counts. Resolved
// from the page, as a tap would ("https:/x" stays on the page's own host).
export function leadsOut(href) {
  if (!globalThis.window?.calendarApp?.android) return true;
  try { const u = new URL(href, location.href); return u.protocol !== location.protocol || u.hostname !== location.hostname; } catch { return false; }
}

// A long address is shown short (host and path, no query); the whole of it is the link and its tooltip.
export function shortUrl(href) {
  try {
    const u = new URL(href);
    if (!/^https?:$/.test(u.protocol)) return href.replace(/^(mailto|tel):/i, "");
    const s = u.host.replace(/^www\./, "") + (u.pathname === "/" ? "" : decodeURI(u.pathname));
    return s.length > 48 ? s.slice(0, 47) + "…" : s;
  } catch { return href; }
}

function bare(text, out) {
  let i = 0;
  for (const m of text.matchAll(URL_RE)) {
    if (m.index > i) out.push({ text: text.slice(i, m.index) });
    const href = /^www\./i.test(m[0]) ? `https://${m[0]}` : m[0];
    out.push(leadsOut(href) ? { href, text: shortUrl(href) } : { text: m[0] });
    i = m.index + m[0].length;
  }
  if (i < text.length) out.push({ text: text.slice(i) });
}

export function noteParts(raw) {
  let t = String(raw ?? "").replace(/\r\n?/g, "\n");
  const links = [];
  if (/<\/?[a-z][^>]*>/i.test(t)) {
    t = t.replace(/\n/g, " ")
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n").replace(/<li\b[^>]*>/gi, "• ")
      .replace(/<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (m, q, href, label) => {
        links.push({ href: decode(href).trim(), label: decode(label.replace(/<[^>]+>/g, "")).trim() });
        return `\u0001${links.length - 1}\u0002`;
      })
      .replace(/<[^>]+>/g, "");
  }
  t = decode(t).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const out = [];
  for (const [i, piece] of t.split(/\u0001(\d+)\u0002/).entries()) {
    if (i % 2 === 0) { if (piece) bare(piece, out); continue; }
    const l = links[+piece];
    if (!SAFE.test(l.href) || !leadsOut(l.href)) { if (l.label) out.push({ text: l.label }); continue; }
    out.push({ href: l.href, text: !l.label || l.label === l.href || /^(?:https?:\/\/|www\.)\S+$/i.test(l.label) ? shortUrl(l.href) : l.label });
  }
  return out;
}

// A video call's address in the notes, for a Join button when the place doesn't have one.
const CALL = /(^|\.)(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|whereby\.com|meet\.jit\.si|webex\.com)$/i;
export function callLink(parts) {
  for (const p of parts) { if (!p.href) continue; try { if (CALL.test(new URL(p.href).hostname)) return p.href; } catch { /* not an address */ } }
  return null;
}
