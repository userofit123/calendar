// One change right after another, with a calendar server that is slow to read: nothing is refused that nobody else changed,
// and what another device did in between is never written over. The app's own code, on the real server's routes.
process.env.TZ = "UTC";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import "vue"; // (before the stand-ins below: it looks at the page as it loads)
import { createCalendar } from "../server/calendar.js";
import { parseIcs, upcoming } from "../server/ics.js";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.addEventListener ??= () => {}; globalThis.dispatchEvent ??= () => {};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, documentElement: { classList: { toggle() {} } } };
globalThis.window ??= globalThis;
globalThis.location ??= { origin: "http://x", hash: "", pathname: "/" };
const { sendChange, sendDelete, newest } = await import("../src/lib/changeEvent.js"), { shiftEvent } = await import("../src/lib/calendarMove.js"), { toShow } = await import("../src/lib/reading.js");

const DAY = 86400_000, HOUR = 3600_000, today = Math.floor(Date.now() / DAY) * DAY, at = today + DAY + 9 * HOUR;
const st = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SRC = [{ id: "w", kind: "dav", writable: true }, { id: "p", kind: "focus" }];
let n = 0;

// names: whether the calendar server says the new version when it is written to. slow(ms): how long it takes to read.
async function world(t, { names = true, more = [] } = {}) {
  const uid = `e${++n}`, w = { late: 0, put: 0, tasks: [], file: null, seen: [] };
  let v = 1;
  w.file = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${uid}`, `DTSTART:${st(at)}`, `DTEND:${st(at + HOUR)}`, "SUMMARY:Ev", ...more, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  w.elsewhere = (from, to) => { w.file = w.file.replace(from, to); v++; };
  const srv = http.createServer((q, res) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", async () => {
    const say = (code, out = "", head = {}) => { res.writeHead(code, head); res.end(out); }, tag = { etag: `"${v}"` };
    if (q.url.startsWith("/api/v1/tasks/")) { const x = w.tasks.find((k) => q.url.endsWith(`/${k.id}`)); Object.assign(x, { due_date: JSON.parse(b).due_date }); return say(200, "{}", { "content-type": "application/json" }); }
    if (q.url.startsWith("/api/v1/")) { const done = q.url.includes("completed=true"), out = JSON.stringify({ data: done ? [] : w.tasks }); await wait(w.late); return say(200, out, { "content-type": "application/json" }); }
    if (q.method === "REPORT") { const out = w.file ? `<d:response><d:href>/w/x.ics</d:href><d:propstat><d:prop><d:getetag>"${v}"</d:getetag><c:calendar-data>${w.file}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>` : "";
      await wait(w.late); return say(207, `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${out}</d:multistatus>`); }
    if (!w.file) return say(404);
    if (q.method === "GET") return say(200, w.file, tag);
    if (q.headers["if-match"] !== tag.etag) return say(412);
    if (q.method === "DELETE") { w.file = null; return say(204); }
    await wait(w.put); w.file = b; v++; say(204, "", names ? { etag: `"${v}"` } : {});
  }); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-again-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [{ id: "w", kind: "dav", name: "w", color: 0, url: `${base}/w/`, dav: { server: null, user: "u", pass: "p" } }] }));
  const routes = createCalendar(dir, { hostName: "", containers: async () => [], changed() {} }), real = globalThis.fetch;
  const ask = async (method, url, body) => { let out;
    const u = new URL(url, "http://x/"), req = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers: {}, user: { id: "me", admin: true } });
    await routes[`${method} ${u.pathname}`](req, {}, u, (res, status, b) => (out = { status, body: JSON.parse(JSON.stringify(b)) })); return out; };
  globalThis.fetch = async (u, o = {}) => { const r = await ask(o.method ?? "GET", `/${String(u).replace(/^\//, "")}`, o.body && JSON.parse(o.body)); return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } }); };
  w.addTasks = async (tasks) => { w.tasks = tasks; return (await ask("POST", "/api/calendar/sources", { kind: "focus", url: base, key: "k" })).body.source.id; };
  // what the page shows for some days: asked for as it does, waiting ms for calendars still being read
  let shown = [], asOf = {};
  w.look = async (ms = 9000, from = at - 2 * DAY, to = at + 20 * DAY) => {
    const { body } = await ask("GET", `/api/calendar/events?from=${from}&to=${to}&tz=UTC&wait=${ms}`), r = toShow([body], [shown], asOf, { from, to });
    shown = r.events; asOf = r.asOf; w.pending = body.pending; return shown;
  };
  w.when = () => shown.map((e) => [Math.round((e.at - at) / HOUR), e.title]);
  w.held = () => (w.file ? upcoming(parseIcs(w.file).events, at - 2 * DAY, at + 20 * DAY).map((e) => [(e.at - at) / HOUR, e.title]) : []);
  const warn = console.warn; console.warn = () => {};
  t.after(() => { console.warn = warn; globalThis.fetch = real; srv.closeAllConnections(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return w;
}
const body = (e, more) => ({ src: e.src, ref: e.ref, uid: e.uid, rid: e.rid, scope: e.rep ? "one" : "all", repeat: "keep", tz: "UTC", title: e.title, where: e.where ?? "", notes: e.notes ?? "", allDay: false, at: e.at, end: e.end, ...more });
const rename = (e, title, more) => sendChange(body(e, { title, ...more }), e);

for (const names of [true, false]) {
  const how = names ? "the calendar server names the new version" : "it doesn't: read first";
  test(`a drag, another one, a save, an undo and a delete, one right after the other (${how})`, async (t) => {
    const w = await world(t, { names });
    await w.look(); w.late = names ? 3000 : 250;
    const t0 = Date.now();
    await shiftEvent((await w.look(0))[0], 1, SRC); await w.look(0);
    assert.deepEqual([w.pending, w.when()], [["w"], [[24, "Ev"]]]);
    const [e] = await w.look(0);
    await shiftEvent(e, 1, SRC);
    assert.deepEqual((await w.look(0)) && w.when(), [[48, "Ev"]]);
    await rename((await w.look(0))[0], "New");
    await shiftEvent(newest(await w.look(0), e), -1, SRC);
    await w.look(0);
    assert.deepEqual([w.held(), w.when()], [[[24, "New"]], [[24, "New"]]]);
    const last = (await w.look(0))[0];
    await sendDelete({ src: "w", ref: last.ref, uid: last.uid, rid: last.rid, scope: "all" }, last);
    await w.look(0);
    assert.deepEqual([w.held(), w.when()], [[], []]);
    if (names) assert.ok(Date.now() - t0 < 2500, "and none waited for the calendar to be read");
  });

  test(`changed on another device in between: refused, nothing written over (${how})`, async (t) => {
    const theirs = [["SUMMARY:Mine", "SUMMARY:Theirs"], ["END:VEVENT", "LOCATION:Their place\r\nEND:VEVENT"], ["END:VEVENT", "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\nEND:VEVENT"]];
    for (const change of theirs) {
      const w = await world(t, { names }), [e] = await w.look();
      w.late = 60; await rename(e, "Mine");
      const [now] = await w.look(0);
      w.elsewhere(...change); const file = w.file;
      await assert.rejects(rename(now, "Again"), (x) => x.data.error === "changed", change[1]);
      await assert.rejects(sendDelete(body(now), now), (x) => x.data.error === "changed", change[1]);
      assert.equal(w.file, file);
    }
  });
}

test("a second drag while the first is still being saved goes after it", async (t) => {
  const w = await world(t), [e] = await w.look();
  w.put = 150; w.late = 3000;
  const first = shiftEvent(e, 1, SRC), second = shiftEvent(e, 1, SRC);
  await w.look(0);
  assert.deepEqual(w.when(), [[48, "Ev"]]);
  await Promise.all([first, second]); await w.look(0);
  assert.deepEqual([w.held(), w.when()], [[[48, "Ev"]], [[48, "Ev"]]]);
});

test("a series: another time after one was changed; every time moved, then one of them; and deletes", async (t) => {
  const w = await world(t, { more: ["RRULE:FREQ=DAILY;COUNT=5"] });
  let l = await w.look(); w.late = 250;
  const del = async (e, scope) => { await sendDelete({ ...body(e), scope }, e); l = await w.look(0); };
  await rename(l[1], "Second"); l = await w.look(0);
  await rename(l[2], "Third"); l = await w.look(0);
  assert.deepEqual([w.held(), w.when()].map((x) => x.map(([, y]) => y)), Array(2).fill(["Ev", "Second", "Third", "Ev", "Ev"]));
  // every time an hour later: what each is called now isn't known until it is read
  await rename(l[0], "Ev", { scope: "all", at: l[0].at + HOUR, end: l[0].end + HOUR }); l = await w.look(0);
  assert.equal(l[0].ref.old, true);
  await rename(l[0], "First"); l = await w.look();
  assert.deepEqual(w.held()[0], [1, "First"]);
  assert.equal(w.held().length, 5);
  await del(l[1], "one"); assert.deepEqual([w.when().length, w.held().length], [4, 4]);
  await del(l[2], "following"); assert.deepEqual([w.when().length, w.held().length], [2, 2]);
  await del(l[0], "all"); assert.deepEqual([w.when(), w.held()], [[], []]);
});

test("a Priore task moved on a day two stretches share: on its new day in both, however old the other's copy is", async (t) => {
  const w = await world(t), day = (d) => today + d * DAY, id = await w.addTasks([{ id: 7, title: "Pay", due_date: day(70) / 1000, is_done: false }]);
  const src = SRC.map((s) => (s.kind === "focus" ? { ...s, id } : s)), near = [day(60), day(75)], far = [day(65), day(100)]; // (near is in what is always kept, far is a copy of its own)
  await w.look(9000, ...far);
  const [task] = (await w.look(9000, ...near)).filter((e) => e.task);
  await shiftEvent(task, 2, src);
  const days = async (ms, r) => (await w.look(ms, ...r)).filter((e) => e.task).map((e) => e.day);
  const now = new Date(day(72)).toISOString().slice(0, 10);
  assert.deepEqual([await days(9000, near), w.pending], [[now], []]);
  w.late = 400;
  assert.deepEqual([await days(0, far), w.pending], [[now], [id]], "its older copy still being read");
  assert.deepEqual([await days(9000, far), w.pending], [[now], []]);
});
