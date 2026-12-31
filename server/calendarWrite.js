// Changing events on a CalDAV calendar, for the event form: a new one, a change, a move to another calendar, one time of a
// series or the times from one on, a delete, and a file of events put in. One file at a time is davFiles.js; here is what
// takes several, and finishing a change whose answer was lost.
import crypto from "node:crypto";
import { bodyJson } from "./net.js";
import { parseIcs, cutText, MAX_TEXT } from "./ics.js";
import { newEvent, changeEvent, removeEvent, sameText, sameWriting } from "./icsEdit.js";
import { splitForImport } from "./icsFile.js";
import { eventInput, tooLong, str, scopeOf, ridOf, repeatIn } from "./eventInput.js";
import { inside, missing, holds, sameVersion, itsOwn, newHref } from "./davFiles.js";
import { hash } from "./calendarStore.js";

// What went wrong, as it was (R: a delete said "isn't answering" though the server had answered): the server's own
// answer (its number), too slow, or truly not reached; and a line in the server's log, for when the reason matters.
const writeErr = (res, send, e) => {
  const code = e.exists ? "exists" : e.changed ? "changed" : e.twice ? "twice" : e.notFound ? "not-found" : e.bad ? e.say ?? "bad-request" : e.reason === "locked" ? "locked" : e.login ? "login"
    : /in time/.test(e?.message ?? "") ? "timeout" : e?.status ? "refused" : "unreachable";
  if (!e.changed && !e.twice && !e.bad) console.warn(`calendar: a change couldn't be saved (${code}${e?.status ? " " + e.status : ""}): ${e?.message ?? e}`);
  // at: where an event being moved is now (moveFile), or "twice": the times from the changed one on may show twice
  send(res, e.changed || e.twice ? 409 : e.notFound ? 404 : e.bad ? 400 : e.login ? 422 : 502, { error: code, ...(e?.status ? { status: e.status } : {}), ...(e.at ? { at: e.at } : {}), ...(e.tried ? { tried: true } : {}) });
};

// files: davFiles.js. pin: davServers.js. sourceEntry, stale: calendarEvents.js.
export function createWrite({ store, files, pin, sourceEntry, stale, changed }) {
  const { findSrc } = store, { getFile, look, putFile, dropFile, putNew } = files;
  // A copy of an event whose texts were shown only in part: the parts give way to the whole texts, read where it is
  // (c: { src, ref?, uid, rid }). false when it isn't there any more as it was shown.
  async function wholeTexts(u, c, e) {
    const { src } = findSrc(u, String(c?.src ?? "")), href = String(c?.ref?.href ?? ""), rid = ridOf(c);
    if (!src || src.kind === "focus" || (src.kind === "dav" && !inside(src, href))) return false;
    let text;
    if (src.kind === "dav") text = (await getFile(src, href)).data;
    else { const now = Date.now(), s = sourceEntry(u, src, now, now, false, ""); if (s.value == null) await s.job; text = s.value; }
    const list = parseIcs(String(text ?? ""), Infinity).events.filter((x) => (x.uid ?? "").slice(0, 1000) === c.uid);
    const from = list.find((x) => x.recurrenceId && rid !== null && (x.recurrenceId.day ?? x.recurrenceId.at) === rid) ?? list.find((x) => !x.recurrenceId) ?? list[0];
    if (!from) return false;
    for (const k of ["title", "where", "notes"]) {
      const all = from[k] ?? "";
      if (all.length <= MAX_TEXT) continue;
      if ((e[k] ?? "").trim() !== cutText(all, MAX_TEXT).trim()) return false;
      e[k] = all;
    }
    return true;
  }
  // The moment a change is made, as it is written into the event: no two changes made here have the same second, so a
  // file that carries it holds that change (savedAs).
  let lastMoment = 0;
  const moment = () => (lastMoment = Math.max(Date.now(), lastMoment + 1000));
  // A change that failed on the way may have left something: the calendars are read again, on every screen.
  const unsure = (u, ...srcs) => { for (const s of srcs) stale(u, s.id); changed(u, "calendar"); };
  // An event to another calendar: written there and read back, and only then taken out of the old one. When that fails,
  // the new copy goes again only if the old calendar clearly refused and clearly still has the event; otherwise both
  // stay. So it is always in at least one of them, and moving it again finishes the move without a second copy.
  // `at` on the error says where it is: "old", "maybe" (the old one, and perhaps the new one too) or "both" (the new
  // one, and perhaps the old one too).
  // copy: { src, href, texts }, the new file, as it is known afterwards (tries, below). there: what an earlier try left in
  // it, which this one takes the place of (written: it is this very change, so only the old one still has to go).
  async function moveFile(u, from, href, etag, to, out, base, copy, there, written) {
    const uid = String(out.uid ?? crypto.randomUUID()), fail = (e, at) => { throw Object.assign(e, { at }); };
    if (there) {
      if (!written) await putFile(to, copy.href, out.text, there.etag, there.data, base).catch((e) => fail(e, "maybe"));
    } else {
      try { const put = await putNew(to, uid, out.text, base); copy.href = put.href; copy.etag = put.etag; }
      catch (e) { copy.href = e.href; fail(Object.assign(e, { exists: !!e.changed }), e.untouched ? "old" : "maybe"); }
    }
    const now = await look(to, copy.href);
    if (now.data == null || !holds(now.data, out.uid)) fail(now.error ?? new Error("the new calendar doesn't show it"), "maybe");
    if (!written && sameWriting(now.data, out.text)) copy.etag = now.etag;
    try { await dropFile(from, href, etag, out.uid); }
    catch (e) {
      if (!e.gone) fail(e, e.still && await dropFile(to, copy.href, null, out.uid).then(() => true, (x) => x.gone) ? "old" : "both");
    }
  }
  // The last change tried on each file, kept for a while: its answer can get lost, and the person presses Save again with
  // the event as it was before. The very same change is then only finished, and any other one is refused by the file's
  // version, as always. What a try may have left besides that file (a copy in another calendar, a series that goes on) is
  // `left`: a later change of the same event clears it away, or says that it may be there twice.
  // `[user, calendar, file]` → { wish, ref, before, want, left, answer }: the change asked for, the version and the text it
  // was made from, and the files as it leaves them: { src, href, texts (the last one, or an earlier try's), etag?, split? },
  // or no texts for one that goes.
  const tries = new Map(), turns = new Map();
  // Whether a file is exactly as a try left it: that version, or (when none is known) that text, with its moment.
  const asLeft = (f, now, texts = f.texts) => now.data != null && (f.etag && now.etag ? sameVersion(f.etag, now.etag) : texts.some((t) => sameWriting(now.data, t)));
  const lookAt = async (u, f, time) => { const { src } = findSrc(u, f.src); return !src || !f.href ? { gone: true } : look(src, f.href, time); };
  const sure = (now) => { if (now.error) throw now.error; return now; };
  // Once a change is saved: takes away what earlier tries left. `twice` in the answer: something is (or may be) there still.
  // What can't be looked at or taken away now waits for the next change; what was changed elsewhere since is theirs.
  async function clearLeft(u, t) {
    const stays = [];
    let twice = false;
    await Promise.all(t.left.map(async (f) => {
      const now = await lookAt(u, f, 4000);
      if (now.gone) return;
      if (now.error || asLeft(f, now)) {
        if (!now.error && await dropFile(findSrc(u, f.src).src, f.href, now.etag, f.uid).then(() => true, (e) => e.gone)) return;
        stays.push(f);
      }
      twice = true;
    }));
    t.left = stays;
    return twice ? { twice } : {};
  }
  // One change of a file at a time: a form that got no answer in time can ask again while the first is still at it.
  async function inTurn(k, work) {
    const mine = (turns.get(k) ?? Promise.resolve()).then(work), over = mine.catch(() => {});
    turns.set(k, over);
    try { return await mine; } finally { if (turns.get(k) === over) turns.delete(k); }
  }
  // The version a file has after a change, when the answer to it says so. (one that is as it was says nothing)
  const known = (x, was) => (x?.etag && !sameVersion(x.etag, was) ? x.etag : null);
  // (at: when it was saved. What was read before that doesn't have it)
  const done = (u, src, res, send, extra = {}) => { stale(u, src.id); changed(u, "calendar"); send(res, 200, { ok: true, ...extra }); };

  return {
    // A new event on a CalDAV calendar: { src, title, where, notes, allDay, day, endDay | at, end, repeat?, tz?, copy? }.
    // copy: { src, ref?, uid, rid }, the event it is a copy of, when that one's texts were too long to be shown whole.
    "POST /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 100_000);
      const { src } = findSrc(req.user.id, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      if (tooLong(b)) return send(res, 400, { error: "too-long" });
      const e = eventInput(b);
      if (!e) return send(res, 400, { error: "bad-request" });
      const repeat = repeatIn(b);
      if (!repeat || repeat === "keep" && b.repeat != null) return send(res, 400, { error: "bad-request" });
      // (the form's own name for it, the same each time it is sent, so it can look for it after no answer: createEvent.js)
      const uid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}@calendar-app$/.test(b.uid) ? b.uid : `${crypto.randomUUID()}@calendar-app`;
      try {
        if (b.copy && !(await wholeTexts(req.user.id, b.copy, e))) return send(res, 409, { error: "changed" });
        await pin(req.user.id, src);
        await putFile(src, newHref(src, uid), newEvent(uid, e, { repeat: repeat === "keep" ? "none" : repeat, tz: str(b.tz, 64) }), null, null, "");
        done(req.user.id, src, res, send, { uid });
      } catch (err) {
        // (it may be there all the same: told as "timeout", so the form looks for it before it adds it again)
        if (err.untouched === false && !(err.status >= 400 && err.status < 500)) { unsure(req.user.id, src); return send(res, 502, { error: "timeout" }); }
        writeErr(res, send, err);
      }
    },
    // Put the events of an .ics file into a CalDAV calendar: { src, ics }. Each event (with its changed times) becomes a
    // file of its own; one already there (the same UID) is left as it is. { added, existed, failed, total }.
    "POST /api/calendar/import": async (req, res, url, send) => {
      const b = await bodyJson(req, 6_000_000);
      const u = req.user.id, { src } = findSrc(u, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const text = typeof b?.ics === "string" ? b.ics : "";
      if (!/BEGIN:VCALENDAR/i.test(text)) return send(res, 400, { error: "not-calendar" });
      const { list, total } = splitForImport(text, 2000);
      if (!list.length) return send(res, 400, { error: "empty" });
      await pin(u, src).catch(() => {}); // (not reached: each event below says so)
      let added = 0, existed = 0, failed = 0, stop = null;
      for (let i = 0; i < list.length && !stop; i += 4) {
        await Promise.all(list.slice(i, i + 4).map(async (x) => {
          try { if ((await putNew(src, x.uid, x.text)).was) existed++; else added++; }
          catch (e) { if (e.changed) existed++; else if (e.login) stop = e; else failed++; }
        }));
      }
      if (stop && !added) return send(res, 422, { error: stop.reason === "locked" ? "locked" : "login" });
      done(u, src, res, send, { added, existed, failed, total, skipped: total - list.length });
    },
    // Change an event: { src, ref: { href, etag }, uid?, rid?, scope?, repeat?, tz?, ...what it says } (icsEdit.js changeEvent).
    // Refused (409 changed) when it changed elsewhere since. "This and following" starts a new series in a file of its own.
    // to: another of the person's calendars it moves to (any CalDAV one, on this server or another), with its changes:
    // the whole event, every time of a series.
    // The very same request again (its answer was lost): saved, when the files are still as it left them. `tried` with
    // "changed": an earlier try from the same version may be what changed it. "twice": one left the event in two places, and
    // the copy this one would write to was changed since. `twice` with "ok": saved, and an earlier try's copy may be there.
    // ref, rid: the event's file, version and time as they are now, for a next change before it is read again. Only when the
    // calendar server itself named the new version: a version looked up afterwards could be another device's.
    "PUT /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 100_000), u = req.user.id;
      const { src } = findSrc(u, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      if (tooLong(b)) return send(res, 400, { error: "too-long" });
      const e = eventInput(b), href = String(b?.ref?.href ?? "");
      if (!e || !inside(src, href)) return send(res, 400, { error: "bad-request" });
      const to = b?.to != null && String(b.to) !== src.id ? findSrc(u, String(b.to)).src : null;
      if (b?.to != null && String(b.to) !== src.id && to?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const repeat = repeatIn(b);
      if (!repeat) return send(res, 400, { error: "bad-request" });
      try {
        const k = JSON.stringify([u, src.id, href]);
        await inTurn(k, async () => {
          const t = tries.get(k), wish = hash(JSON.stringify(b)).toString("hex"), ref = b.ref.etag || null, tried = !!t && t.ref === ref;
          const answer = (c, x) => {
            const f = c.want.at(-1), ref = c.rid !== undefined && f.etag && itsOwn(f.etag) ? { ref: { href: f.href, etag: f.etag }, rid: c.rid } : {};
            stale(u, src.id); done(u, to ?? src, res, send, { at: (c.at ??= Date.now()), ...c.answer, ...ref, ...x });
          };
          if (t?.wish === wish) {
            let all = true;
            for (const f of t.want) { const there = sure(await lookAt(u, f)); all &&= f.texts ? asLeft(f, there, f.texts.slice(-1)) : !!there.gone; }
            if (all) { t.left = t.left.filter((f) => !t.want.includes(f)); return answer(t, await clearLeft(u, t)); }
          }
          const now = await getFile(src, href).catch((err) => { throw missing(err) ? Object.assign(err, { tried }) : err; });
          if (ref && now.etag && !sameVersion(now.etag, ref)) throw Object.assign(new Error("it changed"), { changed: true, tried });
          const etag = ref || now.etag || null;
          const out = changeEvent(now.data, { uid: b.uid ? str(b.uid, 1000) : undefined, rid: ridOf(b), scope: to ? "all" : scopeOf(b), e, repeat, tz: str(b.tz, 64), now: moment() });
          const next = out.next ? newHref(src, out.next.uid) : null, there = to?.id ?? src.id;
          // What an earlier try left goes only once this one is written, so a calendar that doesn't answer now is in nobody's
          // way. (a series that goes on from a time: only while this file is still whole, or it has the only copy of its times)
          const left = (t?.left ?? []).filter((f) => !f.split || sameText(now.data, t.before));
          const to1 = left.findIndex((f) => f.src === there && (to ? !f.split : f.href === next));
          let mine = null; // (the one this change writes to itself)
          if (to1 >= 0) {
            const [f] = left.splice(to1, 1), at = await lookAt(u, f);
            if (at.error) throw Object.assign(at.error, { at: to ? "maybe" : "twice" });
            if (!at.gone && !asLeft(f, at)) { t.left = t.left.filter((x) => x !== f); throw Object.assign(new Error("an earlier try left it twice"), { twice: true }); }
            if (!at.gone) mine = { f, at };
          }
          const same = !!mine && t.wish === wish && asLeft(mine.f, mine.at, mine.f.texts.slice(-1));
          const text = out.next?.text ?? out.text;
          const own = { src: src.id, href, texts: to ? null : [out.text] };
          const copy = to || next ? { src: there, href: next ?? mine?.f.href, uid: out.next?.uid ?? out.uid, split: !!next, texts: same ? mine.f.texts : [...(mine?.f.texts ?? []), text].slice(-5), etag: same ? mine.f.etag : null } : null;
          const change = { wish, ref, rid: out.rid, before: now.data, want: [own, copy].filter(Boolean), left: [...left, copy].filter(Boolean), answer: to ? { moved: to.id } : next ? { uid: out.next.uid } : {} }; // (uid: the new series, which has the time that was changed)
          tries.delete(k);
          if (now.data.length < 500_000) tries.set(k, change);
          if (tries.size > 50) tries.delete(tries.keys().next().value);
          try {
            if (to) {
              await pin(u, to).catch(() => {});
              try { await moveFile(u, src, href, etag, to, out, now.data, copy, mine?.at, same); }
              finally { copy.etag = known(copy, etag); }
            } else {
              // The new series first: if that fails, the old one is still whole. It goes again only when the old one clearly
              // wasn't shortened: else the times from here on would be in neither. When both may be there, that is said.
              // (one that is there already and isn't an earlier try's as it was left: someone changed it, and it stays)
              if (next && !same) {
                try { copy.etag = known(await putFile(src, next, text, mine?.at.etag ?? null, mine?.at.data ?? null, now.data), etag); }
                catch (err) { throw err.untouched && !mine && !(err.changed && err.there) ? err : Object.assign(err, { at: "twice" }); }
              }
              try { own.etag = known(await putFile(src, href, out.text, etag, now.data), etag); }
              catch (err) {
                const undone = !next || (err.untouched && await dropFile(src, next, null, out.next.uid).then(() => true, (x) => x.gone));
                throw undone ? err : Object.assign(err, { at: "twice" });
              }
            }
          } catch (err) {
            if (!err.at || err.at === "old") change.left = left; // (nothing of this one stayed)
            unsure(u, src, ...(to ? [to] : []));
            throw err;
          }
          change.left = left;
          change.at = Date.now();
          answer(change, await clearLeft(u, change));
        });
      } catch (err) { writeErr(res, send, err); }
    },
    // Delete an event: { src, ref, uid?, rid?, scope? } (icsEdit.js removeEvent).
    "DELETE /api/calendar/event": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const { src } = findSrc(req.user.id, String(b?.src ?? ""));
      if (src?.kind !== "dav") return send(res, 400, { error: "read-only" });
      const href = String(b?.ref?.href ?? ""), etag = String(b?.ref?.etag ?? "");
      if (!inside(src, href) || !etag) return send(res, 400, { error: "bad-request" });
      try {
        // A whole event's file goes; one time of a series (or the times from one on) is taken out of the file.
        const now = await getFile(src, href);
        if (now.etag && !sameVersion(now.etag, etag)) return send(res, 409, { error: "changed" });
        const out = removeEvent(now.data, { uid: b.uid ? str(b.uid, 1000) : undefined, rid: ridOf(b), scope: scopeOf(b), now: moment() });
        // (ref: for the other times of the series, as a change's)
        let next = null;
        if (out.gone) await dropFile(src, href, etag);
        else next = known(await putFile(src, href, out.text, etag, now.data), etag);
        done(req.user.id, src, res, send, { at: Date.now(), ...(next && itsOwn(next) ? { ref: { href, etag: next } } : {}) });
      } catch (err) { writeErr(res, send, err); }
    },
  };
}
