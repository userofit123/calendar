// Several accounts side by side (src/core/accounts.js): each keeps its own key and things, and only the open one's are in use.
import { test } from "node:test";
import assert from "node:assert/strict";

const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
let store = {}, reloads = 0, answer;
def("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] });
def("window", globalThis);
def("document", { hidden: false, addEventListener() {}, createElement: () => ({}) });
def("addEventListener", () => {});
def("location", { href: "http://home.example/", protocol: "http:", reload: () => reloads++ });
const asked = [];
def("fetch", async (url, o) => { asked.push([url, o]); return answer(); });
// The page opened (again): the accounts as they are then.
const open = () => import(`../src/core/accounts.js?${Math.random()}`);
const inUse = () => [store["calendar:server"] || null, store["calendar:token"] ?? null];
const isServer = () => new Response('{"mode":"password","user":null}');

test("another server is added, opened and left again: each keeps its own key", async () => {
  store = { "calendar:token": "home-key" }; answer = isServer; reloads = 0;
  let a = await open();
  assert.equal(a.accounts.list.length, 1);
  const home = a.accounts.active;
  await a.addServer("http://other.example:8080");
  assert.equal(reloads, 1);
  assert.equal(asked.at(-1)[0], "http://other.example:8080/api/auth/status");
  assert.doesNotMatch(JSON.stringify(asked.at(-1)[1]), /home-key/);
  a = await open();
  assert.equal(a.activeAccount().url, "http://other.example:8080");
  assert.deepEqual(inUse(), ["http://other.example:8080", null], "not signed in there yet, and never with the other key");
  store["calendar:token"] = "other-key";
  const other = a.accounts.active;
  a.switchTo(home);
  a = await open();
  assert.deepEqual([a.accounts.active, ...inUse()], [home, null, "home-key"]);
  a.switchTo(other);
  a = await open();
  assert.deepEqual(inUse(), ["http://other.example:8080", "other-key"]);
  // taken off this device while it is open: back to the first, and its key is gone
  a.removeAccount(other);
  a = await open();
  assert.deepEqual([a.accounts.list.map((x) => x.id), ...inUse()], [[home], null, "home-key"]);
  assert.doesNotMatch(JSON.stringify(store), /other-key/);
});

test("an account taken off while another is open leaves nothing behind", async () => {
  store = { "calendar:token": "home-key" }; answer = isServer;
  let a = await open();
  const home = a.accounts.active;
  await a.addServer("http://other.example");
  a = await open();
  const other = a.accounts.active;
  store["calendar:token"] = "other-key";
  a.switchTo(home);
  a = await open();
  assert.match(JSON.stringify(store), /other-key/);
  reloads = 0;
  a.removeAccount(other);
  assert.equal(reloads, 0);
  assert.doesNotMatch(JSON.stringify(store), /other/);
  assert.deepEqual(inUse(), [null, "home-key"]);
});

test("an address without a Calendar server isn't added, and it says why", async () => {
  store = { "calendar:token": "home-key" }; reloads = 0;
  const a = await open();
  for (const [how, why] of [[() => { throw new Error("no network"); }, /Nothing answered at http:\/\/other\.example/], [() => new Response('{"hello":1}'), /isn't a Calendar server/],
    [() => new Response('{"error":"host-not-allowed","host":"other.example"}', { status: 403 }), /doesn't know this address/]]) {
    answer = how;
    await assert.rejects(a.addServer("http://other.example"), { message: why });
  }
  assert.deepEqual([a.accounts.list.length, reloads, ...inUse()], [1, 0, null, "home-key"]);
});

test("a name given to an account stays, and an empty one isn't taken", async () => {
  store = {};
  let a = await open();
  a.renameAccount(a.accounts.active, "  Attic ");
  a.renameAccount(a.accounts.active, "  ");
  a = await open();
  assert.equal(a.activeAccount().name, "Attic");
});

test("the desktop app: this computer's own account follows its server to a new address, and is dropped from use when it didn't start", async (t) => {
  t.after(() => delete globalThis.calendarApp);
  store = {};
  def("calendarApp", { desktop: true, local: { url: "http://127.0.0.1:1111", token: "k1" } });
  let a = await open();
  assert.equal(a.choosing(), true, "it asks where Calendar should run first");
  a.chooseHere();
  def("calendarApp", { desktop: true, local: { url: "http://127.0.0.1:2222", token: "k1" } });
  a = await open();
  assert.deepEqual([a.isLocalApp(), a.choosing(), ...inUse()], [true, false, "http://127.0.0.1:2222", "k1"]);
  def("calendarApp", { desktop: true, local: null });
  a = await open();
  assert.deepEqual([a.isLocalApp(), ...inUse()], [true, null, null]);
});
