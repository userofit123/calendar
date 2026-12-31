import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { swaps } from "./standIns.js";
import { problemText } from "../src/lib/calendar.js";

// The Android app's own account (src/phone/): the server's calendar code, built the way the Android build builds it
// (vite.config.js, mode "android"), answering the page's requests with the network through a stand-in for the app's
// CalendarHttp plugin.
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
async function phoneServer() {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "phone-")), "server.mjs");
  await build({
    stdin: { contents: 'export * from "./phone/server.js"; export { onTrouble } from "./phone/fs.js";', resolveDir: SRC }, bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "silent",
    define: { "import.meta.env.VITE_APP_VERSION": '"1.0.0"' },
    plugins: [await swaps("android")],
  });
  return import(pathToFileURL(out).href);
}

test("the phone's own account adds a link calendar and shows its events, following a redirect", async () => {
  const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a1\r\nDTSTART:20300110T100000Z\r\nDTEND:20300110T110000Z\r\nSUMMARY:Phone event\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
  const srv = http.createServer((q, r) => {
    if (q.url === "/old") { r.writeHead(302, { location: "/cal.ics" }); return r.end(); }
    r.writeHead(200, { "content-type": "text/calendar" }); r.end(ics);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  globalThis.window = globalThis;
  globalThis.indexedDB = storage(new Map());
  globalThis.Capacitor = { Plugins: { CalendarHttp: { request: async (o) => {
    const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body ?? undefined, redirect: "manual" });
    const headers = {}; r.headers.forEach((v, k) => (headers[k] = v));
    return { status: r.status, url: o.url, headers, body: await r.text() };
  } } } };
  try {
    const { answer } = await phoneServer();
    const ask = async (p, s = "", init) => { const r = await answer(p, s, init); return { status: r.status, body: await r.json() }; };
    assert.equal((await ask("/api/auth/status")).body.user.id, "me");
    const added = await ask("/api/calendar/sources", "", { method: "POST", body: JSON.stringify({ kind: "ics", url: base + "/old", name: "Link" }) });
    assert.equal(added.status, 200);
    const ev = await ask("/api/calendar/events", `?from=${Date.UTC(2030, 0, 1)}&to=${Date.UTC(2030, 1, 1)}&now=1`);
    assert.deepEqual(ev.body.events.filter((e) => e.src === added.body.source.id).map((e) => e.title), ["Phone event"]);
    assert.equal((await ask("/api/nothing/here")).status, 404);
  } finally { srv.close(); cleanUp(); }
});

test("the phone's own account signs in to a CalDAV server by its address, and says why one doesn't answer", async () => {
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.headers.authorization !== "Basic " + Buffer.from("demo:pw").toString("base64")) { res.writeHead(401, { "www-authenticate": "Basic" }); return res.end(); }
      res.writeHead(207, { "content-type": "application/xml" });
      if (/current-user-principal/.test(body)) return res.end(`<multistatus xmlns="DAV:"><response><href>/</href><propstat><prop><current-user-principal><href>/demo/</href></current-user-principal></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
      if (/calendar-home-set/.test(body)) return res.end(`<multistatus xmlns="DAV:"><response><href>/demo/</href><propstat><prop><calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href>/demo/</href></calendar-home-set></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
      res.end(`<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const address = `http://127.0.0.1:${srv.address().port}/`;
  globalThis.window = globalThis;
  globalThis.indexedDB = storage(new Map());
  globalThis.Capacitor = { Plugins: { CalendarHttp: { request: async (o) => {
    const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body ?? undefined, redirect: "manual" });
    const headers = {}; r.headers.forEach((v, k) => (headers[k] = v));
    return { status: r.status, url: o.url, headers, body: await r.text() };
  } } } };
  try {
    const { answer } = await phoneServer();
    const browse = async (b) => { const r = await answer("/api/calendar/browse", "", { method: "POST", body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
    assert.equal((await browse({ address })).body.error, "login");
    const ok = await browse({ address, user: "demo", pass: "pw" });
    assert.deepEqual(ok.body.calendars.map((c) => c.name), ["Home"]);
    // nothing listens on that port: the network's reason comes back, not just "isn't answering"
    const closed = await browse({ address: "http://127.0.0.1:9/" });
    assert.equal(closed.body.error, "unreachable");
    assert.ok(closed.body.detail, "a reason is given");
  } finally { srv.close(); cleanUp(); }
});

// The app's storage: as much of IndexedDB as src/phone/fs.js uses, over a Map that outlives a restart. A write takes a
// moment, and reaches the Map whole or not at all.
// disk.fail: the error a write ends with; disk.shut: it can't be opened; disk.slow: how long a write takes.
function storage(kept, disk = {}) {
  const later = (r, result) => { r.result = result; queueMicrotask(() => r.onsuccess?.()); return r; };
  const db = { createObjectStore() {}, close() {}, transaction() {
    const todo = [];
    const tx = { objectStore: () => ({ getAllKeys: () => later({}, [...kept.keys()]), getAll: () => later({}, [...kept.values()]),
      put: (v, k) => todo.push(() => kept.set(k, v)), delete: (k) => todo.push(() => kept.delete(k)) }) };
    const fail = disk.fail;
    setTimeout(() => {
      if (!todo.length) return;
      disk.tries = (disk.tries ?? 0) + 1;
      if (fail) { tx.error = Object.assign(new Error(fail), { name: fail }); return tx.onabort?.(); }
      todo.forEach((f) => f());
      tx.oncomplete?.();
    }, disk.slow ?? 1);
    return tx;
  } };
  return { open: () => { if (disk.shut) { const r = { error: new Error("shut") }; queueMicrotask(() => r.onerror?.()); return r; } return later({}, db); } };
}
// A stand-in for CalendarSecretsPlugin.java: seals reversibly, and can be made to fail.
const flip = (s) => Buffer.from(s).reverse();
const keystore = (state) => ({
  seal: async ({ values }) => { if (state.broken) throw new Error("keystore"); return { values: values.map((v) => flip(v).toString("base64")) }; },
  open: async ({ values }) => { if (state.broken) throw new Error("keystore"); return { values: values.map((v) => flip(Buffer.from(v, "base64")).toString()) }; },
});
const CAL = "/data/calendar.json", KEYS = "/data/priore-keys.json", PASS = "pa\"ss wörd", KEY = "priore-key-1";
const before = () => new Map([
  [CAL, JSON.stringify({ sources: [{ id: "d1", kind: "dav", name: "Home", color: 1, hidden: false, url: "http://dav.test/home/", dav: { address: "http://dav.test/", user: "demo", pass: PASS } },
    { id: "p1", kind: "focus", name: "Tasks", color: 2, hidden: false, url: "https://tasks.test", key: KEY }], holidaysChosen: true })],
  [KEYS, JSON.stringify({ keys: [{ id: "k1", url: "https://tasks.test", key: KEY, at: 1 }], seeded: true })],
]);
// Starts the phone's server on this storage; seen: the sign-ins its requests carried.
async function start(kept, state, disk) {
  const seen = new Set();
  globalThis.window = globalThis;
  globalThis.indexedDB = storage(kept, disk);
  globalThis.Capacitor = { Plugins: { CalendarSecrets: keystore(state), CalendarHttp: { request: async (o) => { if (o.headers.authorization) seen.add(o.headers.authorization); return { status: 500, url: o.url, headers: {}, body: "" }; } } } };
  const { answer, onTrouble } = await phoneServer();
  const told = [];
  onTrouble((what) => told.push(what));
  return {
    seen, told, answer,
    look: () => answer("/api/calendar/events", `?from=${Date.UTC(2030, 0, 1)}&to=${Date.UTC(2030, 1, 1)}&now=1&wait=2000`),
    rename: async (name) => assert.equal((await answer("/api/calendar/sources", "?id=d1", { method: "PATCH", body: JSON.stringify({ id: "d1", name }) })).status, 200),
    written: () => new Promise((ok) => setTimeout(ok, 450)), // (what is written outside a request)
  };
}
const LOGIN = "Basic " + Buffer.from(`demo:${PASS}`).toString("base64"), BEARER = `Bearer ${KEY}`;
const plainIn = (kept) => [...kept.values()].some((t) => t.includes(JSON.stringify(PASS).slice(1, -1)) || t.includes(KEY));
const signsIn = async (app) => { await app.look(); assert.ok(app.seen.has(LOGIN), "the calendar's password is used"); assert.ok(app.seen.has(BEARER), "the Priore key is used"); };
const cleanUp = () => { delete globalThis.Capacitor; delete globalThis.indexedDB; };

test("passwords an earlier version stored are encrypted at the first start, and go on working after the next", async () => {
  const kept = before();
  try {
    const first = await start(kept, {});
    await signsIn(first);
    await first.written();
    assert.equal(plainIn(kept), false, "no plain password or key in the storage");
    assert.equal([...kept.values()].join().includes("held-"), false, "nor a stand-in");
    const next = await start(kept, {});
    await signsIn(next);
    await next.rename("Renamed");
    await next.written();
    assert.equal(JSON.parse(kept.get(CAL)).sources[0].name, "Renamed");
    assert.equal(plainIn(kept), false);
    await signsIn(await start(kept, {}));
  } finally { cleanUp(); }
});

test("a keystore that fails loses no password: kept as it was stored, and encrypted or opened once it works", async () => {
  try {
    const kept = before(), state = { broken: true };
    // can't encrypt: stored as before, still working
    const first = await start(kept, state);
    await signsIn(first);
    await first.rename("One");
    await first.written();
    assert.equal(JSON.parse(kept.get(CAL)).sources[0].dav.pass, PASS);
    // works at the next start: encrypted then
    state.broken = false;
    await (await start(kept, state)).written();
    assert.equal(plainIn(kept), false);
    const sealed = JSON.parse(kept.get(CAL)).sources[0].dav.pass;
    assert.match(sealed, /^ks1:/);
    // can't open: a change made meanwhile keeps the encrypted password as it is
    state.broken = true;
    const shut = await start(kept, state);
    await shut.rename("Two");
    await shut.written();
    assert.equal(JSON.parse(kept.get(CAL)).sources[0].name, "Two");
    assert.equal(JSON.parse(kept.get(CAL)).sources[0].dav.pass, sealed);
    state.broken = false;
    await signsIn(await start(kept, state));
  } finally { cleanUp(); }
});

test("a password typed again while the keystore failed is encrypted at the next start, though it was stored encrypted too", async () => {
  try {
    const kept = before(), state = {};
    await (await start(kept, state)).written();
    const sealed = JSON.parse(kept.get(CAL)).sources[1].key;
    assert.match(sealed, /^ks1:/);
    // the keystore can't open it for one run, and the person types the same key again
    state.broken = true;
    const shut = await start(kept, state);
    assert.equal((await shut.answer("/api/calendar/sources", "?id=p1", { method: "PATCH", body: JSON.stringify({ id: "p1", key: KEY }) })).status, 200);
    assert.ok(plainIn(kept));
    // both forms are there, whichever file has which
    kept.set(KEYS, JSON.stringify({ keys: [{ id: "k1", url: "https://tasks.test", key: sealed, at: 1 }], seeded: true }));
    kept.set(KEYS + ".copy", JSON.stringify({ keys: [{ id: "k1", url: "https://tasks.test", key: KEY, at: 1 }], seeded: true }));
    state.broken = false;
    const next = await start(kept, state);
    await next.look();
    await next.written();
    assert.equal(plainIn(kept), false, "no plain password or key in the storage, copies included");
    assert.ok(next.seen.has(BEARER));
  } finally { cleanUp(); }
});

test("a password that can't be opened is never sent, and the person is asked to type it again", async () => {
  try {
    const kept = before(), state = {};
    await (await start(kept, state)).written();
    // the storage arrived on another phone, without the key
    const moved = await start(kept, { broken: true });
    const { failed } = await (await moved.look()).json();
    for (const [path, search, init] of [["/api/calendar/priore-task", "?src=p1&id=t1"], ["/api/calendar/priore-statuses", "?src=p1&list=l1"],
      ["/api/calendar/priore-task", "", { method: "PATCH", body: JSON.stringify({ src: "p1", id: "t1", title: "New" }) }],
      ["/api/calendar/event", "", { method: "POST", body: JSON.stringify({ src: "d1", title: "New", at: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2) }) }]]) {
      const r = await moved.answer(path, search, init);
      assert.deepEqual([r.status, (await r.json()).error], [422, "locked"], path);
    }
    assert.deepEqual([...moved.seen], [], "no request carries it");
    assert.deepEqual(failed.map((f) => [f.id, f.error]).sort(), [["d1", "locked"], ["p1", "locked"]]);
    assert.match(problemText("locked", { kind: "dav" }).title, /password/);
    assert.match(problemText("locked", { kind: "focus" }).title, /key/);
  } finally { cleanUp(); }
});

const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };
const nameIn = (kept) => JSON.parse(kept.get(CAL)).sources[0].name;

test("a change is in the storage by the time it is answered, in order, so closing the app right after it loses nothing", async () => {
  try {
    const kept = before(), app = await start(kept, {}, { slow: 40 });
    await app.rename("One");
    assert.equal(nameIn(kept), "One");
    // several at once: the last one wins, in the storage too
    await Promise.all(["Two", "Three", "Four"].map((n) => app.rename(n)));
    assert.equal(nameIn(kept), "Four");
    assert.deepEqual(app.told, []);
  } finally { cleanUp(); }
});

test("a write that fails is told, tried again until it works, and what was changed meanwhile is stored with it", async () => {
  try {
    const kept = before(), disk = {}, app = await start(kept, {}, disk);
    await app.written();
    disk.fail = "QuotaExceededError";
    await app.rename("Two");
    assert.equal(nameIn(kept), "Home");
    assert.deepEqual(app.told, ["full"]);
    await app.rename("Three"); // another change that isn't stored: said again
    assert.deepEqual(app.told, ["full", "full"]);
    disk.fail = "UnknownError";
    const tries = disk.tries;
    await until(() => disk.tries > tries); // by itself
    assert.deepEqual(app.told, ["full", "full"], "a new try of the same changes isn't said again");
    disk.fail = null;
    await until(() => nameIn(kept) === "Three");
    await until(() => app.told.at(-1) === null);
    assert.deepEqual(app.told, ["full", "full", null]);
  } finally { cleanUp(); }
});

test("files are written again when the storage was emptied under the app", async () => {
  try {
    const kept = before(), disk = {}, app = await start(kept, {}, disk);
    await app.written();
    const had = [...kept.keys()].sort();
    kept.clear(); disk.fail = "InvalidStateError";
    await app.answer("/api/calendar/sources/off", "", { method: "PUT", body: "{}" });
    disk.fail = null;
    await until(() => app.told.at(-1) === null);
    assert.ok(had.every((k) => kept.has(k)), [...kept.keys()].join());
  } finally { cleanUp(); }
});

test("storage that can't be opened is told, never taken for empty, and used as soon as it opens", async () => {
  try {
    const kept = before(), disk = { shut: true }, app = await start(kept, {}, disk);
    assert.equal((await app.look()).status, 503);
    assert.deepEqual(app.told, ["open"]);
    assert.equal((await app.answer("/api/auth/status", "")).status, 200);
    assert.equal(JSON.parse(kept.get(CAL)).sources.length, 2);
    disk.shut = false;
    assert.equal((await app.look()).status, 200);
    await app.rename("One");
    assert.equal(nameIn(kept), "One");
    assert.deepEqual(app.told, ["open", null]);
  } finally { cleanUp(); }
});

test("Android leaves everything of the app out of backups and moves to another phone", () => {
  const res = fileURLToPath(new URL("../android/android/app/src/main/", import.meta.url));
  assert.match(fs.readFileSync(res + "AndroidManifest.xml", "utf8"), /android:allowBackup="false"\s+android:dataExtractionRules="@xml\/data_extraction_rules"/);
  const rules = fs.readFileSync(res + "res/xml/data_extraction_rules.xml", "utf8");
  for (const part of ["cloud-backup", "device-transfer"]) {
    const inside = new RegExp(`<${part}>([^]*?)</${part}>`).exec(rules)[1];
    assert.deepEqual([...inside.matchAll(/<exclude domain="(\w+)" \/>/g)].map((m) => m[1]).sort(),
      ["database", "device_database", "device_file", "device_root", "device_sharedpref", "external", "file", "root", "sharedpref"]);
    assert.ok(!inside.includes("<include"));
  }
});
