import "./inContainer.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { spawnSync } from "node:child_process";
import { parseMultistatus, calendarsIn, listCalendars, calendarText, calendarObjects, probe } from "../server/caldav.js";
import { findServices, matchService } from "../server/services.js";
import { suggestCountry, COUNTRIES, OTHER } from "../server/holidays.js";
import { guard } from "../server/net.js";
import { createCalendar } from "../server/calendar.js";
import { Readable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseIcs } from "../server/ics.js";
import { cpuTime } from "./cpuTime.js";

// ---- Reading the answers ----
const NEXTCLOUD = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:x1="http://apple.com/ns/ical/">
 <d:response><d:href>/remote.php/dav/calendars/demo/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  <d:propstat><d:prop><d:displayname/><x1:calendar-color/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
 </d:response>
 <d:response><d:href>/remote.php/dav/calendars/demo/personal/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Personal &amp; work</d:displayname>
   <x1:calendar-color>#0082C9FF</x1:calendar-color>
   <cal:supported-calendar-component-set><cal:comp name="VEVENT"/><cal:comp name="VTODO"/></cal:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response><d:href>/remote.php/dav/calendars/demo/tasks/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Tasks</d:displayname>
   <cal:supported-calendar-component-set><cal:comp name="VTODO"/></cal:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response><d:href>/remote.php/dav/calendars/demo/inbox/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/><cal:schedule-inbox/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>`;

test("reads a calendar home's listing whatever the prefixes", () => {
  const r = parseMultistatus(NEXTCLOUD);
  assert.equal(r.length, 4);
  assert.deepEqual(r[1], { href: "/remote.php/dav/calendars/demo/personal/", displayname: "Personal & work", color: "#0082C9", calendar: true,
    components: ["VEVENT", "VTODO"], principal: null, home: null, data: null, etag: null });
  assert.equal(r[0].displayname, null, "a 404 propstat doesn't count");
  assert.deepEqual(calendarsIn(r, "http://nc:80/remote.php/dav/calendars/demo/"), [
    { url: "http://nc/remote.php/dav/calendars/demo/personal/", name: "Personal & work", color: "#0082C9" },
  ]);
});

test("reads Radicale-style answers (no prefix, default namespace) and a calendar without a name", () => {
  const xml = `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/</href><propstat><prop>
    <current-user-principal><href>/demo/</href></current-user-principal><C:calendar-home-set><href>/demo/</href></C:calendar-home-set>
    </prop><status>HTTP/1.1 200 OK</status></propstat></response>
    <response><href>/demo/f3a1%20b/</href><propstat><prop><resourcetype><C:calendar /><collection /></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
  const r = parseMultistatus(xml);
  assert.equal(r[0].principal, "/demo/");
  assert.equal(r[0].home, "/demo/");
  assert.deepEqual(calendarsIn(r, "http://radicale:5232/demo/"), [{ url: "http://radicale:5232/demo/f3a1%20b/", name: "f3a1 b", color: null }]);
});

test("calendar data comes out as plain text, from CDATA or escaped", () => {
  const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Tom & Jerry <3\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const esc = ics.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const xml = (d) => `<D:multistatus xmlns:D="DAV:"><D:response><D:href>/a.ics</D:href><D:propstat><D:prop><C:calendar-data xmlns:C="urn:ietf:params:xml:ns:caldav">${d}</C:calendar-data></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
  assert.equal(parseMultistatus(xml(esc))[0].data, ics);
  assert.equal(parseMultistatus(xml(`<![CDATA[${ics}]]>`))[0].data, ics);
});

// ---- Finding them among the containers ----
const box = (name, image, extra = {}) => ({ Names: [`/${name}`], Image: image, State: "running", Labels: {}, Ports: [], ...extra });

test("finds calendar servers by image or name, and leaves out their helpers", () => {
  const list = findServices([
    box("radicale", "tomsquest/docker-radicale:latest", { Ports: [{ PrivatePort: 5232, PublicPort: 5232, Type: "tcp" }],
      NetworkSettings: { Networks: { bridge: { IPAddress: "172.17.0.5" } } } }),
    box("nextcloud-app-1", "nextcloud:29-apache", { Labels: { "com.docker.compose.project": "nextcloud", "com.docker.compose.service": "app" } }),
    box("nextcloud-db-1", "mariadb:11"),
    box("nextcloud-cron-1", "nextcloud:29-apache"),
    box("nextcloud-aio-mastercontainer", "nextcloud/all-in-one:latest"),
    box("dav", "ckulka/baikal:nginx", { State: "exited" }),
    box("jellyfin", "jellyfin/jellyfin"),
    box("mycal", "someone/calendar-thing", { Labels: { "calendar.caldav": "https://cal.home/dav/" } }),
  ], "caldav", "server.local");
  assert.deepEqual(list.map((s) => [s.id, s.product]), [["mycal", "CalDAV"], ["nextcloud-app-1", "Nextcloud"], ["radicale", "Radicale"]]);
  const r = list.find((s) => s.id === "radicale");
  assert.deepEqual(r.addresses, ["http://radicale:5232/", "http://172.17.0.5:5232/", "http://server.local:5232/"]);
  assert.deepEqual(list.find((s) => s.id === "nextcloud-app-1").addresses, ["http://nextcloud-app-1:80/remote.php/dav/"]);
  // Its label points somewhere that isn't this container, so it is left out (see the label test below).
  assert.deepEqual(list.find((s) => s.id === "mycal").addresses, ["http://mycal:80/"]);
});

test("published ports are tried on Docker's gateway and HOST_NAME, never on localhost", () => {
  const c = box("radicale", "radicale", { Ports: [{ PrivatePort: 5232, PublicPort: 5555, Type: "tcp" }],
    NetworkSettings: { Networks: { home: { IPAddress: "172.20.0.4", Gateway: "172.20.0.1" } } } });
  assert.deepEqual(findServices([c], "caldav", "nas.lan")[0].addresses,
    ["http://radicale:5232/", "http://172.20.0.4:5232/", "http://172.20.0.1:5555/", "http://nas.lan:5555/"]);
  assert.deepEqual(findServices([c], "caldav", "localhost")[0].addresses, ["http://radicale:5232/", "http://172.20.0.4:5232/", "http://172.20.0.1:5555/"]);
});

test("calendar.caldav=false or calendar.hide keeps a container out", () => {
  assert.equal(matchService(box("radicale", "radicale", { Labels: { "calendar.caldav": "false" } }), "caldav"), null);
  assert.equal(matchService(box("radicale", "radicale", { Labels: { "calendar.hide": "true" } }), "caldav"), null);
  assert.equal(matchService(box("radicale", "radicale"), "nothing"), null);
});

// ---- Holidays ----
test("suggests a holiday calendar from the time zone, then the language", () => {
  assert.equal(suggestCountry("Asia/Tokyo", "en-US"), "jp");
  assert.equal(suggestCountry("America/Chicago"), "us");
  assert.equal(suggestCountry("Europe/London"), "gb");
  assert.equal(suggestCountry("Etc/UTC", "de-DE"), "de");
  assert.equal(suggestCountry("Etc/UTC", "en-GB"), "gb");
  assert.equal(suggestCountry("Etc/UTC", "en"), null);
  for (const h of [...COUNTRIES, ...OTHER]) assert.match(h.url, /^https:\/\/[^\s]+(\.ics|[?&]cfg=ics&[^\s]*)$/);
});

// ---- Talking to a (pretend) CalDAV server ----
test("lists a person's calendars and reads events (the password check across servers is below)", async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push([req.method, req.url, req.headers.depth, req.headers.authorization ?? null]);
      if (req.headers.authorization !== "Basic " + Buffer.from("demo:pw").toString("base64")) { res.writeHead(401); return res.end(); }
      res.writeHead(207, { "content-type": "application/xml" });
      if (req.method === "REPORT") {
        assert.match(body, /<c:time-range start="\d{8}T\d{6}Z" end="\d{8}T\d{6}Z"\/>/);
        return res.end(`<multistatus xmlns="DAV:"><response><href>/demo/home/1.ics</href><propstat><prop><calendar-data xmlns="urn:ietf:params:xml:ns:caldav">BEGIN:VCALENDAR
BEGIN:VEVENT
UID:1
SUMMARY:Dentist
DTSTART:20261210T090000Z
DTEND:20261210T100000Z
END:VEVENT
END:VCALENDAR</calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
      }
      if (/current-user-principal/.test(body)) return res.end(`<multistatus xmlns="DAV:"><response><href>/</href><propstat><prop><current-user-principal><href>/demo/</href></current-user-principal></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
      if (/calendar-home-set/.test(body)) return res.end(`<multistatus xmlns="DAV:"><response><href>/demo/</href><propstat><prop><calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href>/demo/</href></calendar-home-set></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
      res.end(`<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
        <response><href>/demo/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const { request } = guard({ dockerHost: "" });
  try {
    assert.equal(await probe(request, base), "login");
    await assert.rejects(listCalendars(request, base, null), (e) => e.login);
    const cals = await listCalendars(request, base, { user: "demo", pass: "pw" });
    assert.deepEqual(cals, [{ url: base + "demo/home/", name: "Home", color: null }]);
    assert.deepEqual(seen.slice(-3).map((s) => [s[0], s[1], s[2]]), [["PROPFIND", "/", "0"], ["PROPFIND", "/demo/", "0"], ["PROPFIND", "/demo/", "1"]]);
    const text = await calendarText(request, cals[0].url, { user: "demo", pass: "pw" }, Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 20));
    assert.equal(parseIcs(text).events[0].title, "Dentist");
  } finally { srv.close(); }
});

// A pretend CalDAV server that writes down every request (and the Authorization it came with).
const PW = "Basic " + Buffer.from("demo:pw").toString("base64");
async function davServer(answer) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => { seen.push({ method: req.method, url: req.url, auth: req.headers.authorization ?? null }); answer(req, res, body); });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, seen, base: `http://127.0.0.1:${srv.address().port}/` };
}
const multi = (props) => `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/</href><propstat><prop>${props}</prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
const ok = (res, xml) => { res.writeHead(207, { "content-type": "application/xml" }); res.end(xml); };

test("the password is never sent to another server: not to a principal, a calendar home or a redirect elsewhere", async () => {
  const other = await davServer((req, res) => ok(res, multi(`<resourcetype><collection/><C:calendar/></resourcetype>`)));
  const { request } = guard({ dockerHost: "" });
  const cases = {
    principal: (req, res, body) => ok(res, multi(`<current-user-principal><href>${other.base}demo/</href></current-user-principal>`)),
    home: (req, res, body) => /current-user-principal/.test(body) ? ok(res, multi(`<current-user-principal><href>/demo/</href></current-user-principal>`))
      : ok(res, multi(`<C:calendar-home-set><href>${other.base}demo/</href></C:calendar-home-set>`)),
    redirect: (req, res) => { res.writeHead(301, { location: other.base + "dav/" }); res.end(); },
  };
  try {
    for (const [name, answer] of Object.entries(cases)) {
      const mine = await davServer(answer);
      try {
        await assert.rejects(listCalendars(request, mine.base, { user: "demo", pass: "pw" }, {}), (e) => e.elsewhere, name);
        assert.ok(mine.seen.length && mine.seen.every((s) => s.auth === PW), `${name}: the server itself is asked with the password`);
        assert.ok(other.seen.every((s) => s.auth === null), `${name}: the other server never gets it`);
      } finally { mine.srv.close(); }
    }
    assert.equal(other.seen.filter((s) => s.auth).length, 0);
  } finally { other.srv.close(); }
});

// ---- The routes: what a browser sends can't choose where passwords go ----
const asked = (body, headers = {}) => Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers, user: { id: "me", admin: true } });
async function call(routes, key, req, query = "") {
  let out;
  await routes[key](req, {}, new URL("http://x/" + query), (res, status, body) => (out = { status, body }));
  return out;
}

test("a forged Host header doesn't change where calendar servers are looked for, and sign-ins are slowed after 5 misses", async () => {
  const evil = await davServer((req, res) => { res.writeHead(401); res.end(); });
  const real = await davServer((req, res, body) => {
    if (req.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    if (/current-user-principal/.test(body)) return ok(res, multi(`<current-user-principal><href>/demo/</href></current-user-principal>`));
    if (/calendar-home-set/.test(body)) return ok(res, multi(`<C:calendar-home-set><href>/demo/</href></C:calendar-home-set>`));
    ok(res, `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
  });
  const looked = [];
  const lookup = (host, o, cb) => { looked.push(host); cb(Object.assign(new Error("not found"), { code: "ENOTFOUND" })); };
  // Published on the evil server's port: the old code tried http://<Host>:<published port>/ first.
  const containers = async () => [box("radicale", "radicale", { Ports: [{ PrivatePort: real.srv.address().port, PublicPort: evil.srv.address().port, Type: "tcp" }],
    NetworkSettings: { Networks: { bridge: { IPAddress: "127.0.0.1" } } } })];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup, containers, hostName: "" });
  try {
    const src = await call(routes, "GET /api/calendar/servers", asked(null, { host: "127.0.0.1:8080" }));
    assert.deepEqual(src.body.servers.map((s) => [s.id, s.state]), [["radicale", "login"]]);
    const r = await call(routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: "pw" }, { host: "evil.example" }));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.calendars.map((c) => c.name), ["Home"]);
    assert.equal(evil.seen.length, 0, "nothing went to the address from the Host header");
    assert.ok(!looked.includes("evil.example"));
    for (let i = 0; i < 5; i++) assert.equal((await call(routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: "nope" }))).status, 422);
    const slow = await call(routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: "pw" }));
    assert.equal(slow.status, 429);
    assert.equal(slow.body.error, "too-many");
  } finally { evil.srv.close(); real.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a good sign-in with other credentials doesn't give back guesses made at someone else's account", async () => {
  const BOB = "Basic " + Buffer.from("bob:pw2").toString("base64");
  const dav = await davServer((req, res, body) => {
    if (req.headers.authorization !== BOB) { res.writeHead(401); return res.end(); }
    if (/current-user-principal/.test(body)) return ok(res, multi(`<current-user-principal><href>/bob/</href></current-user-principal>`));
    if (/calendar-home-set/.test(body)) return ok(res, multi(`<C:calendar-home-set><href>/bob/</href></C:calendar-home-set>`));
    ok(res, `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/bob/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
  });
  const containers = async () => [box("radicale", "radicale", { Ports: [{ PrivatePort: dav.srv.address().port, Type: "tcp" }],
    NetworkSettings: { Networks: { bridge: { IPAddress: "127.0.0.1" } } } })];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers, hostName: "" });
  const browse = (user, pass) => call(routes, "POST /api/calendar/browse", asked({ server: "radicale", user, pass }));
  try {
    await call(routes, "GET /api/calendar/servers", asked(null));
    for (let i = 0; i < 5; i++) assert.equal((await browse("demo", `nope${i}`)).status, 422);
    assert.equal((await browse("bob", "pw2")).status, 200);
    assert.equal((await browse("demo", "nope5")).status, 429);
  } finally { dav.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("sign-in guesses sent all at once are still held to 5 a minute", async () => {
  const dav = await davServer((req, res) => { res.writeHead(401); res.end(); });
  const containers = async () => [box("radicale", "radicale", { Ports: [{ PrivatePort: dav.srv.address().port, Type: "tcp" }],
    NetworkSettings: { Networks: { bridge: { IPAddress: "127.0.0.1" } } } })];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers, hostName: "" });
  try {
    await call(routes, "GET /api/calendar/servers", asked(null));
    const before = dav.seen.filter((x) => x.auth).length;
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => call(routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: `guess${i}` }))));
    assert.deepEqual(all.map((r) => r.status).sort(), [422, 422, 422, 422, 422, 429, 429, 429, 429, 429]);
    assert.ok(dav.seen.filter((x) => x.auth).length - before <= 5, "at most 5 guesses reached the calendar server");
  } finally { dav.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a calendar.caldav label is only used when its address is the container itself", () => {
  const net = { NetworkSettings: { Networks: { app: { IPAddress: "172.18.0.4", Gateway: "172.18.0.1" } } }, Ports: [{ PrivatePort: 5232, PublicPort: 15232, Type: "tcp" }] };
  const first = (label, hostName = "") => findServices([box("cal", "some/dav", { ...net, Labels: { "calendar.caldav": label } })], "caldav", hostName)[0].addresses[0];
  assert.equal(first("http://evil.example:5232/"), "http://cal:5232/");
  assert.equal(first("http://169.254.169.254/latest/"), "http://cal:5232/");
  assert.equal(first("http://172.18.0.1:5232/"), "http://cal:5232/", "the gateway, but not on a published port");
  assert.equal(first("http://CAL:5233/dav/"), "http://cal:5233/dav/");
  assert.equal(first("http://172.18.0.4:8080/"), "http://172.18.0.4:8080/");
  assert.equal(first("http://172.18.0.1:15232/"), "http://172.18.0.1:15232/");
  assert.equal(first("https://myhost:15232/", "myhost"), "https://myhost:15232/");
});

// Settings lists where other devices reach the calendar servers here. The list was empty for a while with nothing said, as an
// error in working it out was taken for "none": so an error in it is looked for in the log here.
async function deviceList(t, containers, hostName = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-")), said = [], real = console.error;
  console.error = (...a) => said.push(a.join(" "));
  t.after(() => { console.error = real; fs.rmSync(dir, { recursive: true, force: true }); });
  const routes = createCalendar(dir, { dockerHost: "", containers, hostName });
  const r = await call(routes, "GET /api/calendar/sources", asked(null));
  assert.equal(r.status, 200);
  return { list: r.body.devices, said, text: JSON.stringify(r.body.devices) };
}
const net = { Networks: { n: { IPAddress: "172.18.0.4", Gateway: "172.18.0.1" } } };

test("the addresses for other devices: each server's published port, path and scheme", async (t) => {
  const port = (PrivatePort, PublicPort, IP = "0.0.0.0") => ({ PrivatePort, PublicPort, IP, Type: "tcp" });
  const all = [
    box("radicale", "tomsquest/docker-radicale", { Ports: [port(5232, 15232), port(5232, 15232, "::")], NetworkSettings: net }),
    box("nextcloud", "nextcloud", { Ports: [port(9000, 9001), port(80, 8081)] }),
    box("own-cert", "mine/dav", { Ports: [port(8443, 18443)], Labels: { "calendar.caldav": "https://name:secret@own-cert:8443/dav/?key=secret" } }),
    box("baikal", "baikal", { Ports: [port(80, 8082, "192.168.1.5")] }),
  ];
  const { list, said, text } = await deviceList(t, async () => all);
  assert.deepEqual(said, []);
  assert.deepEqual(list.map((d) => [d.product, d.https, d.host, d.port, d.path]), [
    ["Radicale", false, null, 15232, "/"], ["Nextcloud", false, null, 8081, "/remote.php/dav/"],
    ["CalDAV", true, null, 18443, "/dav/"], ["Baïkal", false, "192.168.1.5", 8082, "/dav.php/"]]);
  assert.doesNotMatch(text, /secret|172\.18/);
  const named = await deviceList(t, async () => all.slice(0, 1), "myhost");
  assert.equal(named.list[0].host, "myhost");
  assert.equal((await deviceList(t, async () => all.slice(0, 1), "localhost")).list[0].host, null, "localhost is another machine there");
});

test("a calendar server other devices can't reach has no address for them", async (t) => {
  const only = (...Ports) => [box("radicale", "radicale", { Ports, NetworkSettings: net })];
  for (const [why, c] of [["not published", only({ PrivatePort: 5232, Type: "tcp" })], ["only another port is", only({ PrivatePort: 5232, Type: "tcp" }, { PrivatePort: 9, PublicPort: 9009, Type: "tcp" })],
    ["only on this machine", only({ PrivatePort: 5232, PublicPort: 5232, IP: "127.0.0.1", Type: "tcp" })], ["only inside Docker", only({ PrivatePort: 5232, PublicPort: 5232, IP: "172.18.0.1", Type: "tcp" })],
    ["no calendar server", [box("db", "postgres", { Ports: [{ PrivatePort: 5432, PublicPort: 5432 }] })]], ["no containers", []], ["no Docker", undefined]]) {
    const { list, said } = await deviceList(t, async () => c);
    assert.deepEqual([list, said], [[], []], why);
  }
});

test("when the containers can't be looked at, the calendars still show and the log says why", async (t) => {
  const { list, said } = await deviceList(t, async () => { throw new Error("no list"); });
  assert.deepEqual(list, []);
  assert.match(said.join(), /other devices.*no list/);
});

// The container's name answers on one server, its published port on HOST_NAME on another.
async function twoWays(slowAnswer) {
  const slow = await davServer(slowAnswer);
  const fast = await davServer((req, res) => { res.writeHead(401); res.end(); });
  const lookup = (host, o, cb) => ["radicale", "myhost"].includes(host) ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));
  const containers = async () => [box("radicale", "radicale", { Ports: [{ PrivatePort: slow.srv.address().port, PublicPort: fast.srv.address().port, Type: "tcp" }] })];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup, containers, hostName: "myhost" });
  return { slow, fast, routes, done: () => { slow.srv.close(); fast.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("a better address that is slow gets 800ms, then the answer so far wins and the slow ask is stopped", async () => {
  let stopped = false;
  const t = await twoWays((req, res) => res.on("close", () => (stopped = true)));
  try {
    const at = Date.now();
    const src = await call(t.routes, "GET /api/calendar/servers", asked(null));
    const took = Date.now() - at;
    assert.deepEqual(src.body.servers.map((s) => s.state), ["login"]);
    assert.ok(took >= 750 && took < 2500, `waited ${took}ms`);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(stopped, "the slow ask was stopped");
    await call(t.routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: "pw" }));
    assert.ok(t.fast.seen.some((x) => x.auth), "signing in went to the address that answered");
  } finally { t.done(); }
});

test("a better address that answers within the grace wins over a quicker one", async () => {
  const t = await twoWays((req, res) => setTimeout(() => { res.writeHead(401); res.end(); }, 300));
  try {
    await call(t.routes, "GET /api/calendar/servers", asked(null));
    await call(t.routes, "POST /api/calendar/browse", asked({ server: "radicale", user: "demo", pass: "pw" }));
    assert.ok(t.slow.seen.some((x) => x.auth));
    assert.ok(!t.fast.seen.some((x) => x.auth));
  } finally { t.done(); }
});

test("a recreated container's new address is saved, and only for calendars on that container", async () => {
  const day = new Date(Date.now() + 86400_000).toISOString().slice(0, 10).replace(/-/g, "");
  const dav = await davServer((req, res) => {
    if (req.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    ok(res, multi(`<C:calendar-data>BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTART;VALUE=DATE:${day}\nSUMMARY:Dentist\nEND:VEVENT\nEND:VCALENDAR</C:calendar-data>`));
  });
  const gone = await new Promise((r) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const old = `http://127.0.0.1:${gone}/demo/home/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [
    { id: "a", kind: "dav", name: "Home", color: 0, url: old, dav: { server: "radicale", user: "demo", pass: "pw" } },
    { id: "b", kind: "dav", name: "Other", color: 1, url: old, dav: { server: "elsewhere", user: "demo", pass: "pw" } },
  ] }));
  const containers = async () => [box("radicale", "radicale", { Ports: [{ PrivatePort: dav.srv.address().port, Type: "tcp" }], NetworkSettings: { Networks: { bridge: { IPAddress: "127.0.0.1" } } } })];
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers, hostName: "" });
  try {
    const r = await call(routes, "GET /api/calendar/events", asked(null), `?from=${Date.now() - 86400_000}&to=${Date.now() + 14 * 86400_000}`);
    assert.deepEqual(r.body.events.map((e) => e.title), ["Dentist"]);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "calendar.json"), "utf8")).sources;
    assert.equal(saved[0].url, `http://127.0.0.1:${dav.srv.address().port}/demo/home/`);
    assert.equal(saved[1].url, old, "a calendar on another container keeps its address");
  } finally { dav.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Calendar on the host also tries the published port on loopback (one bound to 127.0.0.1 too)", () => {
  const c = { Names: ["/radicale"], Image: "tomsquest/docker-radicale", State: "running",
    Ports: [{ IP: "127.0.0.1", PrivatePort: 5232, PublicPort: 5232, Type: "tcp" }],
    NetworkSettings: { Networks: { bridge: { IPAddress: "172.17.0.3", Gateway: "172.17.0.1" } } } };
  const on = findServices([c], "caldav", "", true)[0].addresses;
  assert.ok(on.includes("http://127.0.0.1:5232/"));
  assert.ok(!findServices([c], "caldav", "", false)[0].addresses.some((a) => a.includes("127.0.0.1")));
});

test("a calendar too big for one answer is read in batches (calendar-multiget), so it loads instead of failing", async () => {
  const N = 400, pad = "x".repeat(9000);
  const ev = (i) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:e${i}\r\nDTSTART:20261201T100000Z\r\nSUMMARY:Event ${i}\r\nDESCRIPTION:${pad}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
  const resp = (i, data) => `<d:response><d:href>/demo/big/e${i}.ics</d:href><d:propstat><d:prop><d:getetag>"${i}"</d:getetag>${data ? `<c:calendar-data>${ev(i)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const asks = [];
  const srv = http.createServer((q, s) => {
    let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
      const kind = /calendar-multiget/.test(b) ? "multiget" : /calendar-data/.test(b) ? "query" : "hrefs";
      asks.push(kind);
      const ids = kind === "multiget" ? [...b.matchAll(/e(\d+)\.ics/g)].map((m) => +m[1]) : Array.from({ length: N }, (_, i) => i);
      s.writeHead(207, { "content-type": "application/xml" });
      s.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${ids.map((i) => resp(i, kind !== "hrefs")).join("")}</d:multistatus>`);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const { request } = guard({ dockerHost: "" });
    const list = await calendarObjects(request, `http://127.0.0.1:${srv.address().port}/demo/big/`, null, Date.now() - 864e5, Date.now() + 864e5 * 60);
    assert.equal(list.length, N);
    assert.equal(asks[0], "query"); // too big
    assert.equal(asks[1], "hrefs");
    assert.ok(asks.slice(2).every((a) => a === "multiget") && asks.length === 2 + Math.ceil(N / 150));
  } finally { srv.close(); }
});


test("a calendar server by its address: listed with a login, added, read, and its login used again without sending it", async () => {
  const real = await davServer((req, res, body) => {
    if (req.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
    if (req.method === "REPORT") return ok(res, `<multistatus xmlns="DAV:"><response><href>/demo/home/1.ics</href><propstat><prop><calendar-data xmlns="urn:ietf:params:xml:ns:caldav">BEGIN:VCALENDAR
BEGIN:VEVENT
UID:1
SUMMARY:Dentist
DTSTART:20261210T090000Z
DTEND:20261210T100000Z
END:VEVENT
END:VCALENDAR</calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
    if (/current-user-principal/.test(body)) return ok(res, multi(`<current-user-principal><href>/demo/</href></current-user-principal>`));
    if (/calendar-home-set/.test(body)) return ok(res, multi(`<C:calendar-home-set><href>/demo/</href></C:calendar-home-set>`));
    ok(res, `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response>
      <response><href>/demo/work/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Work</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers: async () => [], hostName: "" });
  try {
    assert.equal((await call(routes, "POST /api/calendar/browse", asked({ address: "file:///etc/" }))).body.error, "address");
    assert.equal((await call(routes, "POST /api/calendar/browse", asked({ address: real.base }))).status, 422); // login first
    const r = await call(routes, "POST /api/calendar/browse", asked({ address: real.base, user: "demo", pass: "pw" }));
    assert.deepEqual(r.body.calendars.map((c) => c.name), ["Home", "Work"]);
    const home = r.body.calendars[0];
    // a calendar on another server than the address is refused
    assert.equal((await call(routes, "POST /api/calendar/sources", asked({ kind: "dav", name: "x", dav: { address: real.base, url: "http://127.0.0.2:1/demo/home/", user: "demo", pass: "pw" } }))).status, 400);
    const a = await call(routes, "POST /api/calendar/sources", asked({ kind: "dav", name: "Home", dav: { address: real.base, url: home.url, user: "demo", pass: "pw" } }));
    assert.equal(a.status, 200);
    assert.equal(a.body.source.server, `addr:${real.base}`);
    // the second one with no password: the kept login is used
    const b = await call(routes, "POST /api/calendar/sources", asked({ kind: "dav", name: "Work", dav: { address: real.base, url: r.body.calendars[1].url } }));
    assert.equal(b.status, 200);
    assert.equal((await call(routes, "POST /api/calendar/browse", asked({ address: real.base }))).status, 200);
    const ev = await routes.events("me", Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 20));
    assert.ok(ev.events.some((e) => e.title === "Dentist"));
  } finally { real.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// A home server's own certificate: made here with openssl (the test is skipped where there is none).
test("a server by address with its own certificate: nothing is sent until its fingerprint is trusted, then it is checked against it", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cert-"));
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem"), "-days", "2",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });
  if (made.status !== 0) { fs.rmSync(dir, { recursive: true, force: true }); return t.skip("no openssl here"); }
  const sent = [];
  const srv = https.createServer({ key: fs.readFileSync(path.join(dir, "k.pem")), cert: fs.readFileSync(path.join(dir, "c.pem")) }, (req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      sent.push(req.headers.authorization ?? null);
      if (req.headers.authorization !== PW) { res.writeHead(401); return res.end(); }
      if (/current-user-principal/.test(body)) return ok(res, multi(`<current-user-principal><href>/demo/</href></current-user-principal>`));
      if (/calendar-home-set/.test(body)) return ok(res, multi(`<C:calendar-home-set><href>/demo/</href></C:calendar-home-set>`));
      ok(res, `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><response><href>/demo/home/</href><propstat><prop><resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `https://127.0.0.1:${srv.address().port}/`;
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers: async () => [], hostName: "" });
  try {
    const first = await call(routes, "POST /api/calendar/browse", asked({ address: base, user: "demo", pass: "pw" }));
    assert.equal(first.status, 409);
    assert.equal(first.body.error, "cert");
    assert.match(first.body.fingerprint, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
    assert.equal((await call(routes, "POST /api/calendar/browse", asked({ address: base, user: "demo", pass: "pw", trust: "AA:BB" }))).status, 409);
    assert.equal(sent.filter(Boolean).length, 0, "no password before the certificate is trusted");
    const fp = first.body.fingerprint;
    const r = await call(routes, "POST /api/calendar/browse", asked({ address: base, user: "demo", pass: "pw", trust: fp }));
    assert.deepEqual(r.body.calendars.map((c) => c.name), ["Home"]);
    assert.equal((await call(routes, "POST /api/calendar/sources", asked({ kind: "dav", name: "Home", dav: { address: base, url: r.body.calendars[0].url, user: "demo", pass: "pw", trust: fp } }))).status, 200);
    // the password is kept encrypted in the file, and still works
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"), /"pass":"pw"/);
    assert.match(fs.readFileSync(path.join(dir, "calendar.json"), "utf8"), /"pass":"enc1:/);
    // kept: asked again with the login and certificate it has, nothing sent from the browser
    assert.deepEqual((await call(routes, "POST /api/calendar/browse", asked({ address: base }))).body.calendars.map((c) => c.name), ["Home"]);
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a calendar's colour: one of the palette's by number, or its own as #rrggbb; anything else is ignored", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-col-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })), containers: async () => [], hostName: "" });
  try {
    const a = await call(routes, "POST /api/calendar/sources", asked({ kind: "ics", name: "x", url: "https://example.com/a.ics", color: "#ABCDEF" }));
    assert.equal(a.body.source.color, "#abcdef");
    const id = a.body.source.id;
    await call(routes, "PATCH /api/calendar/sources", asked({ color: "red; background: url(x)" }), `?id=${id}`);
    await call(routes, "PATCH /api/calendar/sources", asked({ color: 15 }), `?id=${id}`);
    const list = await call(routes, "GET /api/calendar/sources", asked());
    assert.equal(list.body.sources.find((s) => s.id === id).color, 15);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("import puts each event of a file in the calendar (a series with its changed time together), once; export gives them back", async () => {
  const store = new Map();
  const dav = await davServer((req, res, body) => {
    const p = decodeURIComponent(req.url);
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*" && store.has(p)) { res.writeHead(412); return res.end(); }
      store.set(p, body); res.writeHead(201, { etag: `"${store.size}"` }); return res.end();
    }
    if (req.method === "REPORT") {
      const items = [...store].map(([h, d]) => `<response><href>${h}</href><propstat><prop><getetag>"1"</getetag><C:calendar-data>${d.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</C:calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>`).join("");
      return ok(res, `<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${items}</multistatus>`);
    }
    res.writeHead(405); res.end();
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-cal-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ sources: [{ id: "c1", kind: "dav", name: "Home", color: 9, hidden: false, url: dav.base + "cal/", dav: { address: dav.base, user: "demo", pass: "pw" } }], holidaysChosen: true }));
  const routes = createCalendar(dir, { dockerHost: "", containers: async () => [], hostName: "" });
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:PUBLISH",
    "BEGIN:VTIMEZONE", "TZID:Europe/Paris", "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:weekly@x", "DTSTART;TZID=Europe/Paris:20270104T090000", "DURATION:PT1H", "RRULE:FREQ=WEEKLY", "SUMMARY:Standup", "END:VEVENT",
    "BEGIN:VEVENT", "UID:weekly@x", "RECURRENCE-ID;TZID=Europe/Paris:20270111T090000", "DTSTART;TZID=Europe/Paris:20270111T100000", "DURATION:PT1H", "SUMMARY:Standup (late)", "END:VEVENT",
    "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20270120", "SUMMARY:No uid", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  try {
    const first = await call(routes, "POST /api/calendar/import", asked({ src: "c1", ics }));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.added, first.body.existed, first.body.total], [2, 0, 2]);
    const series = [...store.values()].find((d) => /weekly@x/.test(d));
    assert.equal((series.match(/BEGIN:VEVENT/g) ?? []).length, 2, "the changed time stays with its series");
    assert.match(series, /BEGIN:VTIMEZONE/);
    assert.doesNotMatch(series, /METHOD:/);
    const again = await call(routes, "POST /api/calendar/import", asked({ src: "c1", ics: ics.replace(/^BEGIN:VEVENT\r\nDTSTART;VALUE=DATE.*?END:VEVENT\r\n/ms, "") }));
    assert.deepEqual([again.body.added, again.body.existed], [0, 1], "an event already there is left as it is");
    const out = await call(routes, "GET /api/calendar/export", asked(null), "?src=c1");
    assert.equal(out.status, 200);
    assert.equal(out.body.count, 3);
    assert.equal((out.body.ics.match(/BEGIN:VTIMEZONE/g) ?? []).length, 1);
    assert.match(out.body.ics, /X-WR-CALNAME:Home/);
    assert.equal((await call(routes, "POST /api/calendar/import", asked({ src: "c1", ics: "hello" }))).status, 400);
  } finally { dav.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a server found in Docker over https: its own certificate, trusted once, is the only one taken, whatever its address says", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-pin-"));
  const mk = (n) => spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, `k${n}.pem`), "-out", path.join(dir, `c${n}.pem`), "-days", "2",
    "-subj", "/CN=radicale.internal"], { stdio: "ignore" }).status === 0;
  if (!mk(1) || !mk(2)) { fs.rmSync(dir, { recursive: true, force: true }); return t.skip("no openssl here"); }
  const serve = (n) => https.createServer({ key: fs.readFileSync(path.join(dir, `k${n}.pem`)), cert: fs.readFileSync(path.join(dir, `c${n}.pem`)) }, (req, res) => { res.writeHead(200); res.end("ok"); });
  const one = serve(1), two = serve(2);
  await Promise.all([one, two].map((s) => new Promise((r) => s.listen(0, "127.0.0.1", r))));
  const { request } = guard({ dockerHost: "" });
  const pem = fs.readFileSync(path.join(dir, "c1.pem"), "utf8");
  try {
    const good = await request(`https://127.0.0.1:${one.address().port}/`, { ca: pem, anyName: true });
    assert.equal(good.status, 200, "the trusted certificate, though it names another host");
    await assert.rejects(request(`https://127.0.0.1:${two.address().port}/`, { ca: pem, anyName: true }), "another certificate is refused");
    await assert.rejects(request(`https://127.0.0.1:${one.address().port}/`, { ca: pem }), "without anyName the name is still checked");
  } finally { one.close(); two.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("links on the home network: an admin's are read, anyone else's are refused (and never read from there)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hd-home-"));
  const routes = createCalendar(dir, { dockerHost: "", lookup: (h, o, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]), containers: async () => [], hostName: "", isAdmin: (u) => u === "me" });
  const as = (id, body) => Object.assign(asked(body), { user: { id, admin: id === "me" } });
  try {
    assert.equal((await call(routes, "POST /api/calendar/sources", as("me", { kind: "ics", name: "NAS", url: "http://10.0.0.20/cal.ics" }))).status, 200);
    const other = await call(routes, "POST /api/calendar/sources", as("kid", { kind: "ics", name: "NAS", url: "http://10.0.0.20/cal.ics" }));
    assert.deepEqual([other.status, other.body.error], [400, "home-only"]);
    assert.equal((await call(routes, "POST /api/calendar/sources", as("kid", { kind: "ics", name: "Pub", url: "https://example.com/a.ics" }))).status, 200);
    const priore = await call(routes, "POST /api/calendar/sources", as("kid", { kind: "focus", url: "http://10.0.0.5/", key: "k" }));
    assert.equal(priore.body.error, "home-only");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an answer made of unfinished pieces is read in good time, whichever piece it is", () => {
  const MB3 = 3_000_000, fill = (s) => s.repeat(Math.floor(MB3 / s.length));
  const response = (x) => `<response>${x}</response>`;
  const comps = (x) => response(`<propstat><resourcetype><calendar/></resourcetype><supported-calendar-component-set>${x}</supported-calendar-component-set></propstat>`);
  for (const [what, xml] of Object.entries({
    "open tags": fill("<response>"), "tags cut short": fill("<response "), "inside a response": response(fill("<propstat>")), "places cut short": response(fill("<href ")),
    "text blocks": response(`<href>${fill("<![CDATA[")}</href>`), "kinds": comps(fill("<comp name ")), "slashes": response(`<href>/x${"/".repeat(MB3)}y</href><propstat><resourcetype><calendar/></resourcetype></propstat>`),
  })) {
    const t0 = cpuTime();
    calendarsIn(parseMultistatus(xml), "http://x/");
    assert.ok(cpuTime() - t0 < 1000, `${what}: ${Math.round(cpuTime() - t0)} ms`);
  }
  assert.deepEqual(parseMultistatus(fill("<response>")), []);
  // what is whole before the broken part is still read
  assert.deepEqual(parseMultistatus(response("<href>/a</href>") + fill("<response>")).map((r) => r.href), ["/a"]);
});

test("one entry that can't be read doesn't take the others with it: an impossible character, a broken place or name", async () => {
  const entry = (href, data) => `<response><href>${href}</href><propstat><prop><resourcetype><calendar/></resourcetype><calendar-data>${data}</calendar-data></prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
  const xml = `<multistatus>${entry("/cal/a.ics", "BEGIN:VEVENT &#x110000; &#99999999; &#x1F389;")}${entry("http://[", "BEGIN:VEVENT")}${entry("/cal/%E0%A4%A.ics", "BEGIN:VEVENT")}</multistatus>`;
  const request = async (url) => ({ status: 207, url, body: Buffer.from(xml), headers: {} });
  const list = await calendarObjects(request, "http://x/cal/", null, 0, 1);
  assert.deepEqual(list.map((o) => o.href), ["http://x/cal/a.ics", "http://x/cal/%E0%A4%A.ics"]);
  assert.equal(list[0].data, "BEGIN:VEVENT &#x110000; &#99999999; 🎉");
  assert.deepEqual(calendarsIn(parseMultistatus(xml), "http://x/").map((c) => c.name), ["a.ics", "%E0%A4%A.ics"]);
});

test("a text block that has the start of another in its text is whole, and a calendar's kinds are read whatever their prefix", () => {
  const [r] = parseMultistatus(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>/a/</d:href><d:propstat><d:prop><d:resourcetype><C:calendar/></d:resourcetype>` +
    `<C:supported-calendar-component-set><C:comp C:name="VEVENT"/></C:supported-calendar-component-set><C:calendar-data><![CDATA[BEGIN one <![CDATA[ two]]><![CDATA[ three]]></C:calendar-data></d:prop></d:propstat></d:response></d:multistatus>`);
  assert.equal(r.data, "BEGIN one <![CDATA[ two three");
  assert.deepEqual(calendarsIn([r], "http://x/").map((c) => c.url), ["http://x/a/"]);
});
