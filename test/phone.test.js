import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

// The Android app's own account (src/phone/): the server's calendar code, built the way the Android build builds it
// (vite.config.js, mode "android"), answering the page's requests with the network through a stand-in for the app's
// CalendarHttp plugin.
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const NODE = { "node:fs": "phone/fs.js", "node:path": "demo/shims/path.js", "node:crypto": "demo/shims/crypto.js" };
const SERVER = { "./net.js": "phone/net.js", "./services.js": "phone/services.js", "./webpush.js": "demo/shims/webpush.js", "./secrets.js": "phone/secrets.js" };

async function phoneServer() {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "phone-")), "server.mjs");
  await build({
    entryPoints: [path.join(SRC, "phone/server.js")], bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "silent",
    define: { "import.meta.env.VITE_APP_VERSION": '"1.0.0"' },
    plugins: [{ name: "phone", setup(b) { b.onResolve({ filter: /.*/ }, (a) => {
      if (NODE[a.path]) return { path: path.join(SRC, NODE[a.path]) };
      if (SERVER[a.path] && /[\\/]server[\\/]/.test(a.importer)) return { path: path.join(SRC, SERVER[a.path]) };
    }); } }],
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
  } finally { srv.close(); delete globalThis.Capacitor; }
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
  } finally { srv.close(); delete globalThis.Capacitor; }
});

// The app's storage: as much of IndexedDB as src/phone/fs.js uses, over a Map that outlives a restart.
function storage(kept) {
  const later = (r, result) => { r.result = result; queueMicrotask(() => r.onsuccess?.()); return r; };
  const db = { createObjectStore() {}, transaction() {
    const tx = { objectStore: () => ({ getAllKeys: () => later({}, [...kept.keys()]), getAll: () => later({}, [...kept.values()]),
      put: (v, k) => kept.set(k, v), delete: (k) => kept.delete(k) }) };
    setTimeout(() => tx.oncomplete?.());
    return tx;
  } };
  return { open: () => later({}, db) };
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
async function start(kept, state) {
  const seen = new Set();
  globalThis.window = globalThis;
  globalThis.indexedDB = storage(kept);
  globalThis.Capacitor = { Plugins: { CalendarSecrets: keystore(state), CalendarHttp: { request: async (o) => { if (o.headers.authorization) seen.add(o.headers.authorization); return { status: 500, url: o.url, headers: {}, body: "" }; } } } };
  const { answer } = await phoneServer();
  return {
    seen,
    look: () => answer("/api/calendar/events", `?from=${Date.UTC(2030, 0, 1)}&to=${Date.UTC(2030, 1, 1)}&now=1&wait=2000`),
    rename: async (name) => assert.equal((await answer("/api/calendar/sources", "?id=d1", { method: "PATCH", body: JSON.stringify({ id: "d1", name }) })).status, 200),
    written: () => new Promise((ok) => setTimeout(ok, 450)), // (fs.js writes 300 ms after a change)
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
