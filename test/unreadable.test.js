// What can't be read is said, never shown as "nothing there": a sent or uploaded calendar's file, and Docker's list.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { start, tmp } from "./server.js";
import { createCalendar } from "../server/calendar.js";
import { problemText } from "../src/lib/calendar.js";

const ics = (title) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${title}\r\nDTSTART:20270312T100000Z\r\nDTEND:20270312T110000Z\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const json = { "content-type": "application/json" };
const days = `from=${Date.UTC(2027, 2, 1)}&to=${Date.UTC(2027, 3, 1)}`;

async function withCalendars(t) {
  const s = await start(t, { AUTH: "off" });
  const post = (p, body, headers = json) => s.ask(p, { method: "POST", headers, body });
  const up = (await post("/api/calendar/upload", { name: "Trip.ics", ics: ics("Flight") })).data.source.id;
  await post("/api/calendar/upload", { name: "Club.ics", ics: ics("Meeting") });
  const feed = (await post("/api/calendar/sources", { kind: "feed", name: "Bills" })).data;
  const send = (title) => post("/api/calendar/feed", title === null ? "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n" : ics(title), { authorization: `Bearer ${feed.key}`, "content-type": "text/calendar" });
  const look = async () => (await s.ask(`/api/calendar/events?${days}`)).data;
  const fileOf = (id) => { const d = path.join(s.dir, "calendar-feeds"); return path.join(d, fs.readdirSync(d).find((f) => f.endsWith(`.${id}.ics`))); };
  return { ...s, up, feed: feed.source.id, send, look, fileOf };
}
const titles = (r) => r.events.map((e) => e.title).sort();
const failed = (r) => r.failed.map((f) => [f.name, f.error]).sort();
// (a folder in its place: unreadable for every account the tests may run as)
const block = (f) => { fs.renameSync(f, f + ".kept"); fs.mkdirSync(f); };
const unblock = (f) => { fs.rmdirSync(f); fs.renameSync(f + ".kept", f); };

test("a sent or uploaded calendar whose file can't be read is a failed one, the others still show, and nothing is saved over it", async (t) => {
  const s = await withCalendars(t);
  assert.deepEqual(failed(await s.look()), [], "nothing sent yet is no failure");
  assert.equal((await s.send("Rent")).code, 200);
  assert.deepEqual(titles(await s.look()), ["Flight", "Meeting", "Rent"]);

  const files = [s.fileOf(s.up), s.fileOf(s.feed)];
  files.forEach(block);
  const r = await s.look();
  assert.deepEqual(titles(r), ["Meeting"]);
  assert.deepEqual(failed(r), [["Bills", "file-unreadable"], ["Trip", "file-unreadable"]]);
  for (const id of [s.up, s.feed]) {
    const x = await s.ask(`/api/calendar/export?src=${id}`);
    assert.deepEqual([x.code, x.data], [502, { error: "file-unreadable" }], "a backup hears it is missing");
  }
  await s.logged(/calendar-feeds\/.*\.ics can't be read \(EISDIR\)/);

  const refused = await s.send("Water");
  assert.deepEqual([refused.code, refused.data.error], [503, "not-saved"]);
  files.forEach(unblock);
  assert.deepEqual(titles(await s.look()), ["Flight", "Meeting", "Rent"], "what was in them is still there");
  assert.deepEqual(failed(await s.look()), []);
  assert.equal((await s.send("Water")).code, 200);
  assert.deepEqual(titles(await s.look()), ["Flight", "Meeting", "Water"]);
});

test("a file that is gone is a failure too, until the app sends its events again", async (t) => {
  const s = await withCalendars(t);
  await s.send("Rent");
  for (const id of [s.up, s.feed]) fs.rmSync(s.fileOf(id));
  assert.deepEqual(failed(await s.look()), [["Bills", "file-gone"], ["Trip", "file-gone"]]);
  assert.equal((await s.send("Rent")).code, 200);
  assert.deepEqual(failed(await s.look()), [["Trip", "file-gone"]]);
});

test("a file that is empty is a failure, not a calendar without events; one with none in it is fine", async (t) => {
  const s = await withCalendars(t);
  await s.send("Rent");
  for (const id of [s.up, s.feed]) fs.writeFileSync(s.fileOf(id), "");
  assert.deepEqual(failed(await s.look()), [["Bills", "file-empty"], ["Trip", "file-empty"]]);
  assert.deepEqual((await s.ask(`/api/calendar/export?src=${s.up}`)).data, { error: "file-empty" });
  assert.equal((await s.send("Rent")).code, 200, "nothing is lost by saving over it");
  assert.deepEqual(failed(await s.look()), [["Trip", "file-empty"]]);
  assert.equal((await s.send(null)).code, 200);
  assert.deepEqual([failed(await s.look()), titles(await s.look())], [[["Trip", "file-empty"]], ["Meeting"]]);
});

test("each of these reasons has words of its own", () => {
  const other = problemText("unreachable", {}).title;
  for (const code of ["file-unreadable", "file-empty", "file-gone"]) for (const kind of ["feed", "upload"]) assert.notEqual(problemText(code, { kind }).title, other);
});

// → what GET /api/calendar/servers says with Docker answering so
async function docker(t, DOCKER_HOST, env = { AUTH: "off" }) {
  const s = await start(t, { ...env, DOCKER_HOST });
  return { ...s, servers: async (o) => (await s.ask("/api/calendar/servers", o)).data };
}
async function fake(t, answer) {
  const srv = http.createServer(answer);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return `http://127.0.0.1:${srv.address().port}`;
}

test("no Docker is quiet; one that refuses, fails or doesn't answer is told", async (t) => {
  const none = await docker(t, "/nowhere/docker.sock");
  assert.deepEqual(await none.servers(), { servers: [] });
  assert.doesNotMatch(none.log(), /couldn't be looked for/);
  const says = (code, text) => fake(t, (q, r) => { r.writeHead(code); r.end(text); });
  for (const [host, want] of [[await says(200, "[]"), undefined], [await says(403, "Forbidden"), "proxy"], [await says(500, "{}"), "away"], [await says(200, "<html>"), "away"], ["http://127.0.0.1:1", "away"]]) {
    const s = await docker(t, host);
    assert.deepEqual(await s.servers(), { servers: [], ...(want ? { docker: want } : {}) }, `${host} ${want}`);
    if (want) await s.logged(/calendar servers here couldn't be looked for/);
    assert.equal((await s.ask("/api/calendar/sources")).code, 200, "the calendars show all the same");
  }
});

test("a Docker socket this account may not use is told as refused", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async (t) => {
  const srv = http.createServer((q, r) => r.end("[]")), s0 = await start(t), sock = path.join(s0.dir, "d.sock");
  await new Promise((r) => srv.listen(sock, r));
  t.after(() => srv.close());
  fs.chmodSync(sock, 0);
  for (const [CALENDAR_IN_CONTAINER, said] of [["1", "denied"], ["0", "denied-host"]]) // (the way to put it right is another one)
    assert.deepEqual(await (await docker(t, sock, { AUTH: "off", CALENDAR_IN_CONTAINER })).servers(), { servers: [], docker: said });
});

test("what is wrong with Docker is told to an admin; anyone else hears to ask one", async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cal = createCalendar(dir, { dockerHost: "", hostName: "", isAdmin: (u) => u === "boss", containers: async () => { throw Object.assign(new Error("no"), { docker: "denied" }); } });
  const as = async (id) => { let said; await cal["GET /api/calendar/servers"]({ user: { id }, headers: {} }, {}, new URL("http://x/"), (res, status, body) => (said = body)); return said; };
  assert.deepEqual(await as("boss"), { servers: [], docker: "denied" });
  assert.deepEqual(await as("guest"), { servers: [], docker: "ask-admin" });
});
