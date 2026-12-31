import { test } from "node:test";
import assert from "node:assert/strict";
import { toShow, unread, whileSaving, withSaved } from "../src/lib/reading.js";

const ev = (src, uid, at, title = uid, rid) => ({ src, uid, at, end: at + 1, title, rid });
const says = (l) => l.map((e) => `${e.src} ${e.title} ${e.at}`);
const days = { from: 0, to: 100 };
// one answer: its events, and when each calendar was read (behind: still being read)
const show = (events, asOf, { shown = [], shownAsOf = {}, behind = [], range = days } = {}) => says(toShow([{ events, asOf, pending: behind }], [shown], shownAsOf, range).events);
let clock = 1000;
const changed = async (e, now, more = {}) => { const at = (clock += 10); await whileSaving({ src: e.src, names: [{ uid: e.uid, rid: e.rid }], now, whole: { ...e, ...now }, ...more }, async () => ({ at })); return at; };

test("a calendar being read, or that can't be read, is unread; one with too much to show is read", () => {
  assert.deepEqual([...unread([{ pending: ["a"], failed: [{ id: "b", error: "timeout", stale: true }] }, { failed: [{ id: "c", error: "too-big", part: true }, { id: "d", error: "key" }] }])], ["a", "b", "d"]);
});

test("a change is laid over every copy from before it, in every stretch of days, and never over one read since", async () => {
  const old = [ev("home", "dentist", 14, "Dentist", 14), ev("work", "call", 15)];
  const at = await changed(old[0], { title: "Dentist, moved", at: 16, end: 17, rid: 16 }), before = { home: at - 1, work: at - 1 }, since = { home: at, work: at };
  const held = ["work call 15", "home Dentist, moved 16"];
  for (let i = 0; i < 2; i++) assert.deepEqual(show(old, before, { behind: ["home"], shown: old, shownAsOf: before }), held);
  assert.deepEqual(says(withSaved({ events: old, asOf: before })).sort(), [...held].sort());
  // read: called by its new time, and it shows once
  const read = [ev("work", "call", 15), ev("home", "dentist", 16, "Dentist, moved", 16)];
  assert.deepEqual(show(read, since), held);
  // another stretch's older copy, after that: still laid over, with what was read of it on screen
  assert.deepEqual(show(old, before, { behind: ["home"], shown: read, shownAsOf: since }), held);
  // changed or deleted elsewhere since: what was read counts
  assert.deepEqual(show([ev("home", "dentist", 18, "Elsewhere", 18)], since), ["home Elsewhere 18"]);
  assert.deepEqual(show([], since, { shown: read, shownAsOf: since }), []);
  // an answer without the calendar (it is switched off) doesn't get it back
  assert.deepEqual(show([old[1]], { work: at + 5 }), ["work call 15"]);
});

test("nothing read yet of a stretch: what was read elsewhere stays as it was read, and the change isn't laid over it", async () => {
  const e = ev("home", "twice", 14, "Mine", 14), at = await changed(e, { at: 16, end: 17 });
  const theirs = [ev("home", "twice", 20, "Theirs", 20)];
  for (let i = 0, was = { home: at + 1 }; i < 2; i++) {
    const r = toShow([{ events: [], asOf: { home: 0 }, pending: ["home"] }], [theirs], was, days);
    assert.deepEqual(says(r.events), ["home Theirs 20"]); was = r.asOf;
  }
});

test("deleted elsewhere: not put back on days that weren't read yet", async () => {
  const e = ev("home", "went", 14), at = await changed(e, { at: 16, end: 17 });
  assert.ok(show([], { home: 0 }).includes("home went 16"));
  show([], { home: at });
  assert.ok(!show([], { home: 0 }).includes("home went 16"));
});

test("on its way: a dragged event stays where it was let go, a saved form shows once it is saved, a refused change goes", async () => {
  const e = ev("home", "way", 14), asOf = { home: 5000 }, look = () => show([e], asOf);
  let end, seen = [];
  const send = (dragged, ok) => { const p = whileSaving({ src: "home", names: [{ uid: "way" }], now: { at: 16, end: 17 } }, () => new Promise((a, b) => (end = () => (ok ? a({ at: 4000 }) : b(new Error("no"))))), dragged); seen.push(look()); end(); return p; };
  await send(true, true); await send(false, true); await assert.rejects(send(true, false)); seen.push(look());
  assert.deepEqual(seen, [["home way 16"], ["home way 14"], ["home way 16"], ["home way 14"]]);
});

test("the last of two changes counts, only that time of a repeating event moves, and one moved to other days goes, or comes", async () => {
  const got = [1, 2, 3].map((d) => ({ ...ev("home", "run", d, "run", `r${d}`), rep: true })), asOf = { home: clock };
  await changed(got[1], { at: 5, end: 6 }, { rep: true }); await changed(got[1], { at: 7, end: 8 }, { rep: true });
  assert.deepEqual(show(got, asOf), ["home run 1", "home run 3", "home run 7"]);
  await changed(got[1], { at: 200, end: 201 }, { rep: true });
  assert.deepEqual(show(got, asOf), ["home run 1", "home run 3"]);
  assert.deepEqual(show([], asOf, { range: { from: 150, to: 250 } }), ["home run 200"]);
});

test("deleted: this time, this and the ones after, or all; not brought back by what is on screen", async () => {
  for (const [gone, left] of [["one", [1, 3, 4]], ["following", [1]], ["all", []]]) {
    const uid = `del-${gone}`, got = [1, 2, 3, 4].map((d) => ({ ...ev("home", uid, d, "x", d), rep: true })), before = { home: clock };
    await whileSaving({ src: "home", names: [{ uid, rid: 2 }], rep: true, gone }, async () => ({ at: (clock += 10) }));
    for (const events of [got, []]) assert.deepEqual(show(events, events.length ? before : { home: 0 }, { behind: ["home"], shown: got, shownAsOf: before }), left.map((d) => `home x ${d}`), gone);
  }
});

test("the file's new version goes to its other times; not known, they are to be read first, also after a later change", async () => {
  const file = (d) => ({ ...ev("home", "f", d, "f", d), rep: true, ref: { href: "/f", etag: "1" } }), got = [1, 2].map(file), before = { home: clock };
  const refs = () => toShow([{ events: got, asOf: before }], [], {}, days).events.map((e) => e.ref);
  const one = { rep: true, href: "/f" };
  await changed(got[0], { ref: { href: "/f", etag: "2" } }, { ...one, ref: { href: "/f", etag: "2" } });
  assert.deepEqual(refs(), [{ href: "/f", etag: "2" }, { href: "/f", etag: "2" }]);
  await changed(got[0], { ref: { href: "/f", etag: "2", old: true } }, { ...one, ref: null });
  await changed(got[0], { ref: { href: "/f", etag: "4" } }, { ...one, ref: { href: "/f", etag: "4" } });
  assert.deepEqual(refs(), [{ href: "/f", etag: "4" }, { href: "/f", etag: "2", old: true }]);
});

test("events of a calendar not in the answer yet stay, each once, also two with the same name and start", () => {
  const twins = [ev("link", "x", 1, "A", 1), ev("link", "x", 1, "B", 1)];
  const both = (events, lists) => says(toShow([{ events, pending: ["link"], asOf: { link: 0 } }], lists, {}, days).events);
  assert.deepEqual(both([], [twins, twins.map((e) => ({ ...e }))]), ["link A 1", "link B 1"]);
  assert.deepEqual(both(twins, [twins, twins]), ["link A 1", "link B 1"]);
  assert.deepEqual(both([ev("work", "call", 0)], [twins, []]), ["work call 0", "link A 1", "link B 1"]);
  const a = ev("link", undefined, 1, "A"), b = ev("link", undefined, 2, "A");
  assert.equal(both([a, b], [[{ ...a }], []]).length, 2);
});
