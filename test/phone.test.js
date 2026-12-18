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
const SERVER = { "./net.js": "phone/net.js", "./services.js": "phone/services.js", "./webpush.js": "demo/shims/webpush.js", "./secrets.js": "demo/shims/secrets.js" };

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
