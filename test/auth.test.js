import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createAuth, hostList, proxyList } from "../server/auth.js";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "hd-auth-"));
function caller(auth) {
  return (key, { body, token, query = "" } = {}) => new Promise((resolve) => {
    // a setup code, when the test set one
    if (key === "POST /api/auth/setup" && body && auth.setupCode()) body = { code: auth.setupCode(), ...body };
    const req = Readable.from(body ? [JSON.stringify(body)] : []);
    req.headers = token ? { authorization: "Bearer " + token } : {};
    req.socket = { remoteAddress: "10.0.0.9" };
    auth.routes[key](req, {}, new URL("http://x/" + query), (_, code, data) => resolve({ code, data }));
  });
}

test("the one account: set up, sign in, wrong password, sign out everywhere", async () => {
  const log = [];
  const auth = createAuth(dir(), { mode: "on", log: (e) => log.push(e.what) });
  const call = caller(auth);
  assert.equal((await call("GET /api/auth/status")).data.setup, true);
  assert.equal((await call("POST /api/auth/setup", { body: { name: "Casey", password: "short" } })).code, 400);
  const first = await call("POST /api/auth/setup", { body: { name: "Casey", password: "a long secret" } });
  assert.equal(first.data.user.id, "me");
  assert.equal(first.data.user.admin, true);
  assert.equal((await call("POST /api/auth/setup", { body: { name: "Eve", password: "another one" } })).code, 409, "only once");
  assert.equal((await call("POST /api/auth/login", { body: { name: "casey", password: "nope nope" } })).code, 401);
  const again = await call("POST /api/auth/login", { body: { name: "casey", password: "a long secret" } });
  assert.equal(again.code, 200);
  const who = (token) => auth.who({ headers: { authorization: "Bearer " + token } }, new URL("http://x/"));
  assert.equal(who(again.data.token).name, "Casey");
  assert.equal(who("made-up"), null);
  assert.equal(auth.routes["POST /api/auth/users"], undefined, "nobody else can be added");
  await call("POST /api/auth/logout", { token: first.data.token, body: { everywhere: true } });
  assert.equal(who(again.data.token), null, "signed out on every device");
  assert.ok(log.includes("Wrong name or password"));
});

test("too many wrong passwords: wait", async () => {
  const auth = createAuth(dir(), { mode: "on" });
  const call = caller(auth);
  await call("POST /api/auth/setup", { body: { name: "Casey", password: "a long secret" } });
  for (let i = 0; i < 8; i++) await call("POST /api/auth/login", { body: { name: "Casey", password: "wrong guess" } });
  assert.equal((await call("POST /api/auth/login", { body: { name: "Casey", password: "a long secret" } })).code, 429);
});

test("sign-in off, and the name from a login service", () => {
  assert.equal(createAuth(dir(), { mode: "off" }).who({ headers: {} }, new URL("http://x/")).id, "me");
  const auth = createAuth(dir(), { mode: "on", header: "Remote-User", trustedProxies: "10.0.0.1" });
  const viaProxy = (name) => auth.who({ headers: { "remote-user": name }, socket: { remoteAddress: "10.0.0.1" } }, new URL("http://x/"));
  assert.equal(viaProxy("kim").admin, true, "the first one is the owner");
  assert.equal(viaProxy("kim").id, "me");
  assert.equal(viaProxy("lee"), null, "nobody else, even through the login service");
});

test("a data folder with more than one account: only the owner signs in", async () => {
  const d = dir();
  const auth0 = createAuth(d, { mode: "on" });
  const call0 = caller(auth0);
  await call0("POST /api/auth/setup", { body: { name: "Casey", password: "a long secret" } });
  const users = JSON.parse(fs.readFileSync(path.join(d, "users.json"), "utf8"));
  users.push({ ...users[0], id: "someone", name: "Sam", admin: false }); // the same password, from an older version
  fs.writeFileSync(path.join(d, "users.json"), JSON.stringify(users));
  const warned = [];
  const auth = createAuth(d, { mode: "on", warn: (m) => warned.push(m) });
  const call = caller(auth);
  assert.equal((await call("POST /api/auth/login", { body: { name: "Sam", password: "a long secret" } })).code, 401);
  assert.equal((await call("POST /api/auth/login", { body: { name: "Casey", password: "a long secret" } })).code, 200);
  assert.deepEqual(auth.list().map((u) => u.id), ["me"]);
  assert.ok(warned.some((m) => m.includes("for one person")));
});


test("the first account needs no code, unless CALENDAR_SETUP_CODE is set", async () => {
  const open = createAuth(dir(), { mode: "on", setupCode: "", say: () => {} });
  const status = (await caller(open)("GET /api/auth/status")).data;
  assert.equal(status.setup, true);
  assert.equal(status.code, false);
  assert.equal((await caller(open)("POST /api/auth/setup", { body: { name: "Casey", password: "a long secret", code: "" } })).code, 200);

  const guarded = createAuth(dir(), { mode: "on", setupCode: "only-me", say: () => {} });
  const call = caller(guarded);
  assert.equal((await call("GET /api/auth/status")).data.code, true);
  assert.equal((await call("POST /api/auth/setup", { body: { code: "wrong", name: "Eve", password: "a long secret" } })).code, 403);
  assert.equal((await call("POST /api/auth/setup", { body: { code: "ONLY ME", name: "Casey", password: "a long secret" } })).code, 200);
  assert.equal((await call("GET /api/auth/status")).data.code, false, "no code once the account is made");
});

test("a slip in TRUSTED_PROXIES trusts nobody, and is said", () => {
  for (const bad of ["10.0.0.5/", "10.0.0.5/x", "10.0.0.5/1.5", "10.0.0.5/33", "10.0.0.5/8/9", "::ffff:10.0.0.5/", "::ffff:10.0.0.5/90", "fd00::/129", "proxy"]) {
    const said = [];
    assert.equal(proxyList(bad, (m) => said.push(m)), null, bad);
    assert.equal(said.length, 1, bad);
  }
  const ok = proxyList("10.0.0.5/, 172.18.0.0/16 ::ffff:10.1.0.0/112, fd00::/8, 10.0.0.7");
  assert.deepEqual(["203.0.113.7", "10.0.0.5", "172.18.4.4", "10.1.2.3", "fd00::1", "10.0.0.7"].map(ok), [false, false, true, true, true, true]);
});

test("sign-in off: the names that are answered", () => {
  const ok = hostList("https://Calendar.example.com/, other.example.com:8443");
  for (const h of ["192.0.2.4:8080", "[::1]:8080", "localhost:8080", "server", "x.local", "x.lan", "x.home", "x.home.arpa", "x.internal", "calendar.example.com", "CALENDAR.example.com.:443", "other.example.com"]) assert.equal(ok(h), true, h);
  for (const h of ["evil.example", "x.calendar.example.com", "local.example", "xlan.example", "1.2.3.4.example", "", "a b"]) assert.equal(ok(h), false, h);
});

test("strangers' wrong passwords don't stop someone signed in from changing theirs", async () => {
  const auth = createAuth(dir(), { mode: "on", say: () => {} });
  let from = 1;
  const ask = (key, { body, token }) => new Promise((resolve) => {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { headers: token ? { authorization: "Bearer " + token } : {}, socket: { remoteAddress: "10.0.0." + (token ? 200 : from) } });
    auth.routes[key](req, {}, new URL("http://x/"), (_, code, data) => resolve({ code, data }));
  });
  const { token } = (await ask("POST /api/auth/setup", { body: { name: "Casey", password: "a long secret" } })).data;
  for (let i = 0; i < 20; i++) { from = 1 + Math.floor(i / 5); await ask("POST /api/auth/login", { body: { name: "Casey", password: "wrong guess" } }); }
  from = 50;
  assert.equal((await ask("POST /api/auth/login", { body: { name: "Casey", password: "a long secret" } })).code, 429, "the sign-in page still waits");
  const change = (old) => ask("POST /api/auth/password", { token, body: { old, password: "a new secret" } });
  assert.equal((await change("a long secret")).code, 200);
  for (let i = 0; i < 20; i++) await change("wrong guess");
  assert.equal((await change("a new secret")).code, 429, "its own wrong tries still count");
});
