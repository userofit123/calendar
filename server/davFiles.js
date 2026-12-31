// Changing a file on a calendar server without losing an event: each event (a series with its changed times) is one .ics
// file, written or taken away only as the version it was, and looked at again whenever the answer doesn't prove it.
import { parseIcs } from "./ics.js";
import { sameText, savedAs, showsChange } from "./icsEdit.js";
import { getObject, putObject, deleteObject } from "./caldav.js";
import { tls } from "./davServers.js";
import { hash } from "./calendarStore.js";

// The event's place on its server must be one .ics file right inside the calendar's own folder: not the folder itself,
// no encoded slashes, no ".." (also once decoded), nothing after it.
export const inside = (src, href) => {
  if (/%2f|%5c|\\/i.test(href)) return false;
  try {
    const h = new URL(href), c = new URL(src.url), folder = c.pathname.replace(/\/?$/, "/");
    if (h.origin !== c.origin || h.search || h.hash || !h.pathname.startsWith(folder)) return false;
    const name = decodeURIComponent(h.pathname.slice(folder.length));
    return /^[^/\\]+\.ics$/i.test(name) && !name.split(/[/\\]/).includes(".."); // one name, no folder above it
  } catch { return false; }
};
// A request whose answer never came (or came from a proxy that got none) may have been done all the same.
const unclear = (e) => !e.blocked && (!e.status || e.status === 502 || e.status === 504);
// Nothing can have been done: refused here before anything was sent, no connection, or the password turned away.
const unsent = (e) => !!e.blocked || e.reason === "locked" || !!e.unread || /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/.test(e.code ?? "");
export const missing = (e) => !!e.notFound || e.status === 404 || e.status === 410;
// A server, or something in front of it (a sign-in page, a proxy), can also answer "200" with a page and have done
// nothing. So what a file holds is only believed from a calendar, and `odd` is told apart from "not there".
const odd = () => new Error("it answered with something that isn't a calendar");
export const holds = (data, uid) => parseIcs(data).events.some((x) => x.uid?.trim() === uid?.trim());
// The answer to a change that says by itself that it was done: "created", "no content", or the new version and no page.
// Any other 2xx is looked after.
const proves = (r) => r.status === 201 || r.status === 204 || (!!r.etag && !r.body?.length);
// Versions (ETags). A proxy that compresses an answer marks its version as weak (W/"5") or adds how it was packed
// ("5-gzip"): still the same version. The one from the calendar's list is the server's own, so that one is sent back.
const bare = (t) => String(t ?? "").trim().replace(/^W\//i, "").replace(/[-;]{1,2}(?:gzip|br|deflate|zstd|df)(?="?$)/i, "");
// (as the server itself writes it: one marked on the way isn't sent back)
export const itsOwn = (t) => bare(t) === String(t ?? "");
export const sameVersion = (a, b) => bare(a) === bare(b);
export const newHref = (src, uid) => new URL(`${uid.replace(/@/, "-")}.ics`, src.url.replace(/\/?$/, "/")).href;

export function createDavFiles({ request, credsOf }) {
  async function getFile(src, href, time) {
    const now = await getObject(request, href, credsOf(src), { ...tls(src), ...time });
    if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(now.data)) throw odd();
    return now;
  }
  // What a file holds now: { etag, data }, { gone: true }, or { error } when that can't be told.
  const look = async (src, href, time = 10_000) => {
    try { return await getFile(src, href, { time }); }
    catch (e) { return missing(e) ? { gone: true } : { error: e }; }
  };
  // Writes a file (etag: the version it must still be, old: what that holds; null: a new one). With no clear answer it is
  // asked once more. A server can also do it and still answer with an error, or not do it and answer with a page, so after
  // any answer that doesn't prove it the file is read back: if it holds what was sent, it was done (was: before this).
  // On the error: `there`, what the file holds instead, and `untouched`: this clearly didn't change it, and can't any more.
  // base: the text this change was made from, when `old` isn't it ("": a wholly new event; null: nothing in it is new).
  async function putFile(src, href, text, etag, old = null, base = old) {
    const creds = credsOf(src), ask = () => putObject(request, href, text, etag, creds, tls(src));
    let lost = false, empty = false, e;
    try {
      const r = await ask().catch((x) => { if (!unclear(x)) throw x; lost = !unsent(x); return ask(); });
      if (proves(r)) return { was: false, etag: r.etag };
      empty = !r.body?.length;
      e = odd();
    } catch (x) { e = x; }
    const never = !lost && unsent(e), now = never ? {} : await look(src, href), has = now.data != null;
    if (has && sameText(now.data, text)) return { was: !lost && !!e.status };
    const asItWas = etag === null ? now.gone : has && old !== null && sameText(now.data, old);
    // (a bare "OK", and all that this changed is there, though the server left out other lines, or put its own moment in)
    if (empty && has && !asItWas && showsChange(now.data, text, base || text)) return { was: false };
    // (or it wrote the event down with other words: its times are those sent, and it carries this change's own moment)
    if (has && base !== null && (lost || !e.changed) && savedAs(now.data, text, base)) return { was: false };
    throw Object.assign(e, { there: has ? now : null, untouched: never || (!lost && !!(asItWas || (e.changed && has))) });
  }
  // Takes a file away, asked and looked after in the same way. On the error: `gone`, it wasn't there to begin with;
  // `still`: the server clearly didn't do it, and has the event (uid).
  async function dropFile(src, href, etag, uid) {
    const creds = credsOf(src), ask = () => deleteObject(request, href, etag, creds, tls(src));
    let lost = false, e;
    try {
      if (proves(await ask().catch((x) => { if (!unclear(x)) throw x; lost = !unsent(x); return ask(); }))) return;
      e = odd();
    } catch (x) { e = x; }
    const now = !lost && unsent(e) ? {} : await look(src, href);
    if (now.gone && (lost || !missing(e))) return;
    throw Object.assign(e, { gone: !!now.gone, still: !lost && now.data != null && holds(now.data, uid) });
  }
  // A new file for an event that has its own UID: named after it, as far as a file's name can hold it. Two UIDs can come
  // out the same ("a/1" and "a:1"), so when that file is there and holds another event, this one's is named by the
  // UID's hash. Gives its place (was: the same event was there already); `changed` when it is there and says something else.
  async function putNew(src, uid, text, base = null) {
    const names = [uid.replace(/[^\w.@-]/g, "_"), hash(uid).toString("hex").slice(0, 40)];
    for (const name of names) {
      const href = newHref(src, name);
      try { const r = await putFile(src, href, text, null, null, base); return { href, was: !!r.was, etag: r.etag }; }
      catch (e) {
        e.href = href;
        if (!e.changed || e.uid || name === names[1]) throw e;
        // (it can't be read, though the server answers: taken for the event itself, as nothing says otherwise)
        const there = e.there ?? await getFile(src, href).catch((x) => { if (unclear(x)) throw Object.assign(x, { href }); return null; });
        if (!there || holds(there.data, uid)) throw e;
      }
    }
  }
  return { getFile, look, putFile, dropFile, putNew };
}
