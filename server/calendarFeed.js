// Calendars whose events are sent here and kept as a file: the ones another app sends with the calendar's own key (feed),
// and an .ics file put in once (upload).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { body, bodyJson } from "./net.js";
import { parseIcs } from "./ics.js";
import { esc, fold, stamp, ymd } from "./icsText.js";
import { writeWhole } from "./saved.js";
import { complain } from "./log.js";
import { eventInput, str, realDay, DAY_RE, LAST } from "./eventInput.js";
import { MAX_SOURCES, nextColor, newId, hash } from "./calendarStore.js";

const eventLines = (e) => [
  e.allDay ? `DTSTART;VALUE=DATE:${ymd(e.day)}` : `DTSTART:${stamp(e.at)}`,
  e.allDay ? `DTEND;VALUE=DATE:${ymd(e.endDay)}` : `DTEND:${stamp(e.end)}`,
  `SUMMARY:${esc(e.title ?? "")}`,
  ...(e.where ? [`LOCATION:${esc(e.where)}`] : []),
  ...(e.notes ? [`DESCRIPTION:${esc(e.notes)}`] : []),
];
const wrap = (events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", ...events.flat(), "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
export const newIcs = (uid, e, now = Date.now()) => wrap([["BEGIN:VEVENT", `UID:${esc(uid)}`, `DTSTAMP:${stamp(now)}`, ...eventLines(e), "END:VEVENT"]]);

// Events another app sends as JSON, made into iCalendar so they are read like every other calendar.
// { events: [{ id, title, start: "2026-12-24" | ISO time, end?, allDay?, where?, notes? }] }
export function feedToIcs(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const y of list.slice(0, 2000)) {
    const x = { ...y, title: str(y?.title, 200), where: str(y?.where, 200) };
    const allDay = x?.allDay === true || DAY_RE.test(String(x?.start ?? ""));
    let e;
    if (allDay) {
      const day = String(x.start ?? "").slice(0, 10);
      const next = DAY_RE.test(day) && Date.parse(day) <= LAST ? new Date(Date.parse(day) + 86400_000).toISOString().slice(0, 10) : "";
      e = eventInput({ ...x, allDay: true, day, endDay: DAY_RE.test(String(x.end ?? "")) && x.end > day ? x.end : next });
    } else {
      const time = (v) => (/^\d{4}-\d{2}-\d{2}/.test(v) && !realDay(String(v).slice(0, 10)) ? NaN : Date.parse(v));
      const at = time(x?.start), end = x?.end ? time(x.end) : at;
      e = eventInput({ ...x, allDay: false, at, end });
    }
    if (!e || !e.title) continue;
    out.push(["BEGIN:VEVENT", `UID:${esc(str(x.id, 200) || newId())}`, `DTSTAMP:${stamp(Date.now())}`, ...eventLines(e), "END:VEVENT"]);
  }
  return wrap(out);
}

export function createFeeds(dir, store) {
  const { exists } = store;
  // What was sent is kept apart, in calendar-feeds/<user>.<id>.ics, so calendar.json stays small: it is read on every request.
  const feedDir = path.join(dir, "calendar-feeds");
  const feedFile = (u, id) => path.join(feedDir, `${u}.${id}.ics`);
  // What was sent, or "" when nothing was yet. A file that can't be read, or is gone, is an error, never an empty calendar.
  // (feed.ics: where an earlier version kept it)
  function feedText(u, src) {
    let text;
    try { text = fs.readFileSync(feedFile(u, src.id), "utf8"); }
    catch (e) {
      const gone = e.code === "ENOENT";
      if (gone && (src.feed?.ics != null || (src.kind === "feed" && !src.feed?.at))) return src.feed?.ics ?? "";
      throw noFile(u, src.id, gone ? "is gone" : `can't be read (${e.code ?? e.message})`, gone ? "file-gone" : "file-unreadable");
    }
    if (!text.trim()) throw noFile(u, src.id, "is empty", "file-empty"); // (never saved so: a calendar with no events has its first and last line)
    return text;
  }
  function noFile(u, id, wrong, reason) {
    const why = `calendar-feeds/${u}.${id}.ics ${wrong}`;
    complain("feed:" + feedFile(u, id), `Calendar: ${why}, so its calendar can't be shown.${reason === "file-unreadable" ? " Nothing is saved over it." : ""}`);
    return Object.assign(new Error(why), { reason });
  }
  function put(u, id, text) {
    fs.mkdirSync(feedDir, { recursive: true, mode: 0o700 });
    // never over one that can't be read: what is in it would be lost (as in saved.js)
    try { fs.readFileSync(feedFile(u, id), "utf8"); }
    catch (e) { if (e.code !== "ENOENT") throw Object.assign(noFile(u, id, `can't be read (${e.code ?? e.message})`, "file-unreadable"), { notSaved: true }); }
    writeWhole(feedFile(u, id), text);
  }
  const remove = (u, id) => { if (/^[\w-]+$/.test(id)) fs.rmSync(feedFile(u, id), { force: true }); };
  const newKey = (u, id) => { const secret = crypto.randomBytes(24).toString("base64url"); return { key: `calfeed.${u}.${id}.${secret}`, hash: hash(secret).toString("hex") }; };
  // The calendar a request's key fills ({ u, id, secret }), or null when the key isn't one of a calendar's own.
  function feedKey(req) {
    const m = /^Bearer\s+calfeed\.([\w-]{1,64})\.([\w-]{1,32})\.([\w-]{20,64})$/.exec(req.headers.authorization ?? "");
    if (!m) return null;
    const [, u, id, secret] = m;
    const src = exists(u)?.sources.find((s) => s.id === id && s.kind === "feed");
    return keyFits(src, secret) ? { u, id, secret } : null;
  }
  // Whether a secret is a feed calendar's key. A stored hash that isn't one (a hand-edited or damaged file) fits nothing,
  // rather than throwing where nobody catches it (the sign-in-off check in index.js).
  function keyFits(src, secret) {
    const want = Buffer.from(String(src?.feed?.hash ?? ""), "hex"), got = hash(secret);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  return { feedText, put, remove, newKey, feedKey, keyFits };
}

export function feedRoutes({ feeds, store, shown, stale, changed }) {
  const { read, write, exists, findSrc } = store;
  return {
    // An .ics file's events as a calendar of their own (R), named after the file: { name, ics } → { source, count }.
    "POST /api/calendar/upload": async (req, res, url, send) => {
      const b = await bodyJson(req, 6_000_000);
      const text = typeof b?.ics === "string" ? b.ics : "";
      if (!/BEGIN:VCALENDAR/.test(text)) return send(res, 400, { error: "not-calendar" });
      let count;
      try { count = parseIcs(text).events.length; } catch { return send(res, 400, { error: "not-calendar" }); }
      if (!count) return send(res, 400, { error: "empty" });
      const u = req.user.id, now = read(u);
      if (now.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      const name = (str(b?.name ?? "", 60).replace(/\.(ics|ical|ifb|icalendar)$/i, "").trim() || "Uploaded events");
      const s = { id: newId(), kind: "upload", name, color: nextColor(now.sources.length), hidden: false, at: Date.now() };
      feeds.put(u, s.id, text);
      now.sources.push(s); write(u, now);
      changed(u, "calendar");
      send(res, 200, { source: shown(s, u), count });
    },
    // A new key for a feed (the old one stops working).
    "POST /api/calendar/sources/key": (req, res, url, send) => {
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (src?.kind !== "feed") return send(res, 404, { error: "not-found" });
      const k = feeds.newKey(req.user.id, src.id);
      src.feed.hash = k.hash;
      write(req.user.id, all);
      send(res, 200, { key: k.key });
    },
    // Another app sends its events: Authorization: Bearer <the calendar's key>, and either
    // JSON { events: [...] } (see feedToIcs) or an iCalendar file (content-type text/calendar). It replaces what it sent before.
    // Needs no sign-in: the key is the sign-in, and it can only fill this one calendar.
    "POST /api/calendar/feed": async (req, res, url, send) => {
      const nope = () => send(res, 401, { error: "key" });
      const k = feeds.feedKey(req);
      if (!k) return nope();
      const { u, id, secret } = k;
      const text = await body(req, 1_000_000);
      let ics;
      let sent = null;
      if (/text\/calendar/i.test(req.headers["content-type"] ?? "")) ics = /BEGIN:VCALENDAR/.test(text) ? text : null;
      else { try { const list = JSON.parse(text)?.events; ics = feedToIcs(list); sent = list?.length; } catch { ics = null; } }
      if (ics == null) return send(res, 400, { error: "bad-request" });
      // Read again now the body is in: the person may have changed their calendars meanwhile (or removed this one,
      // or made a new key). Only this calendar's "last sent" changes; its events go in their own file.
      const now = exists(u), mine = now?.sources.find((s) => s.id === id && s.kind === "feed");
      if (!mine || !feeds.keyFits(mine, secret)) return nope();
      feeds.put(u, id, ics);
      delete mine.feed.ics;
      mine.feed.at = Date.now();
      write(u, now);
      stale(u, id);
      changed(u, "calendar");
      const events = parseIcs(ics).events.length;
      send(res, 200, { ok: true, events, ...(sent > events ? { skipped: sent - events } : {}) }); // (skipped: no name, a day or time there isn't, or past the 2000th)
    },
  };
}
