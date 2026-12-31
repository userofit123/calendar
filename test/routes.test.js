// What the server does for the page that no other test asks of it: a new password, the calendars' order, and Priore tasks.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { start, tmp, until } from "./server.js";

test("a new password: the old one is asked for, a weak one is refused, and only the new one works afterwards", async (t) => {
  const s = await start(t), old = "correct horse", next = "another horse";
  const { token } = (await s.ask("/api/auth/setup", { method: "POST", body: { name: "owner", password: old } })).data;
  const change = async (body, k = token) => { const r = await s.ask("/api/auth/password", { method: "POST", token: k, body }); return [r.code, r.data.error]; };
  const signsIn = async (password) => (await s.ask("/api/auth/login", { method: "POST", body: { name: "owner", password } })).code;
  assert.deepEqual(await change({ old: "not it", password: next }), [401, "wrong"]);
  assert.deepEqual(await change({ password: next }), [401, "wrong"]);
  assert.deepEqual(await change({ old, password: "a" }), [400, "weak"]);
  assert.deepEqual(await change({ old, password: next }, "made-up"), [401, "wrong"]);
  assert.equal(await signsIn(old), 200, "nothing changed yet");
  assert.deepEqual(await change({ old, password: next }), [200, undefined]);
  assert.deepEqual([await signsIn(old), await signsIn(next)], [401, 200]);
  assert.equal((await s.ask("/api/calendar/sources", { token })).code, 200, "still signed in where it was changed");
});

test("the calendars stay in the order they are put in", async (t) => {
  const dir = tmp(), sources = ["a", "b", "c"].map((id) => ({ id, kind: "ics", name: id, color: 1, hidden: false, url: "http://127.0.0.1:9/x.ics" }));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ sources, holidaysChosen: true }));
  let s = await start(t, { AUTH: "off" }, dir);
  const now = async () => (await s.ask("/api/calendar/sources")).data.sources.map((x) => x.id).join("");
  const put = (ids) => s.ask("/api/calendar/sources/order", { method: "PUT", body: { ids } });
  assert.equal(await now(), "abc");
  let heard = ""; // on another device with the calendar open
  await new Promise((ok) => { const q = http.get({ host: "127.0.0.1", port: s.port, path: "/api/events", agent: false }, (r) => r.on("data", (d) => { heard += d; ok(); }).on("error", () => {})); t.after(() => q.destroy()); });
  assert.doesNotMatch(heard, /event: calendar/);
  assert.deepEqual((await put(["c", "a", "b"])).data.sources.map((x) => x.id), ["c", "a", "b"]);
  await until(() => /event: calendar\n/.test(heard), "the other device hears of it");
  assert.equal(await now(), "cab");
  // one added on another device meanwhile isn't named: it stays, after the others
  await put(["b", "gone", "c"]);
  assert.equal(await now(), "bca");
  assert.equal((await put("b")).code, 400);
  await s.stop();
  s = await start(t, { AUTH: "off" }, dir);
  assert.equal(await now(), "bca", "after a restart");
});

test("a Priore task is read and changed with the calendar's own key, and a refusal says why", async (t) => {
  const seen = [];
  let refuse = 0;
  const priore = http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
    seen.push([q.method, q.url.split("?")[0], q.headers.authorization, b && JSON.parse(b)]);
    const list = { id: "L1", statuses: [{ id: "s1", name: "To Do", category: "not_started", sort_order: 0 }, { id: "s2", name: "Done", category: "done", is_completion_state: true, sort_order: 1 }], priorities: [] };
    const say = { "/api/v1/tasks/t1": { id: "t1", title: "Send it", status: "To Do", status_info: { id: "s1", name: "To Do" }, project_id: "L1" }, "/api/v1/projects/L1": list, "/api/v1/me": { id: "u1" } }[q.url.split("?")[0]];
    r.writeHead(refuse || (say ? 200 : 404), { "content-type": "application/json" }); r.end(JSON.stringify(refuse || !say ? {} : { data: say }));
  }); });
  await new Promise((r) => priore.listen(0, "127.0.0.1", r));
  t.after(() => priore.close());
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ sources: [{ id: "p", kind: "focus", name: "Tasks", color: 2, hidden: false, url: `http://127.0.0.1:${priore.address().port}`, key: "the-key" }], holidaysChosen: true }));
  const s = await start(t, { AUTH: "off" }, dir);
  const task = (id = "t1", src = "p") => s.ask(`/api/calendar/priore-task?src=${src}&id=${id}`);
  const change = (body) => s.ask("/api/calendar/priore-task", { method: "PATCH", body: { src: "p", id: "t1", ...body } });

  const read = await task();
  assert.deepEqual([read.code, read.data.title, read.data.status], [200, "Send it", "To Do"]);
  assert.doesNotMatch(read.text, /the-key/);
  const choices = await s.ask("/api/calendar/priore-statuses?src=p&list=L1");
  assert.deepEqual(choices.data.statuses.map((x) => [x.name, x.done]), [["To Do", false], ["Done", true]]);
  assert.equal((await change({ title: "Sent", statusId: "s2" })).code, 200);
  assert.deepEqual(seen.at(-1), ["PATCH", "/api/v1/tasks/t1", "Bearer the-key", { title: "Sent", project_status_id: "s2" }]);

  const asked = seen.length;
  assert.deepEqual([(await task("t1", "other")).code, (await change({ src: "other", title: "x" })).code, (await change({})).code, (await change({ id: "../me", title: "x" })).code], [404, 404, 400, 400]);
  assert.equal(seen.length, asked, "Priore isn't asked for any of those");
  assert.deepEqual([(await task("t9")).code, (await change({ id: "t9", title: "x" })).data.error], [404, "not-found"]);
  const why = async () => [(await task()).data.error, (await change({ title: "x" })).data.error];
  refuse = 403; assert.deepEqual(await why(), ["key", "read-only"]);
  refuse = 500; assert.deepEqual(await why(), ["unreachable", "unreachable"]);
});
