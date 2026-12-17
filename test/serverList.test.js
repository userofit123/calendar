import { test } from "node:test";
import assert from "node:assert/strict";
import { serverAddress, safeAddress, blockedMixed, cleanList, startState, baseFor, addServerTo, removeFrom, ownName, HERE_NAME, MAX } from "../src/core/serverList.js";

let n = 0;
const newId = () => "id" + ++n;

test("addresses: typed forms become full http(s) addresses, anything else is refused", () => {
  assert.equal(serverAddress("192.168.1.5:8080"), "http://192.168.1.5:8080");
  assert.equal(serverAddress("home.lan"), "http://home.lan");
  assert.equal(serverAddress("localhost:3000/"), "http://localhost:3000");
  assert.equal(serverAddress("home.example"), "https://home.example");
  assert.equal(serverAddress("https://home.example/dash/?x=1#y"), "https://home.example/dash");
  for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "ftp://x.example", "data:text/html,hi", "https://user:pw@home.example", "http://"])
    assert.equal(serverAddress(bad), null, bad);
  assert.equal(safeAddress("javascript://home.example/%0aalert(1)"), null);
});

test("mixed content: an https page can't use an http server (except on this computer); the apps aren't limited", () => {
  assert.equal(blockedMixed("https:", "http://192.168.1.5:8080"), true);
  assert.equal(blockedMixed("https:", "https://home.example"), false);
  assert.equal(blockedMixed("https:", "http://localhost:8080"), false);
  assert.equal(blockedMixed("http:", "http://192.168.1.5:8080"), false);
  assert.equal(blockedMixed("https:", "http://192.168.1.5:8080", true), false);
});

test("a browser starts with its own server as the open account; the apps never have one", () => {
  const b = startState({ saved: null, inApp: false, newId });
  assert.equal(b.list.length, 1);
  assert.deepEqual(b.list[0], { id: b.active, kind: "here", name: HERE_NAME });
  assert.equal(b.chosen, true);
  // kept accounts come back, the open one stays open, and the page's own server is put back if it went missing
  const saved = { list: [{ id: "s1", kind: "server", name: "Garage", url: "http://b.lan/" }], active: "s1" };
  const again = startState({ saved, inApp: false, newId });
  assert.deepEqual(again.list.map((a) => a.kind), ["here", "server"]);
  assert.equal(again.active, "s1");
  assert.equal(again.list[1].url, "http://b.lan");
  // the apps: an address typed in before becomes the first account; a "here" from somewhere is dropped
  const app = startState({ saved: null, before: "http://home.lan:8080/", inApp: true, newId });
  assert.equal(app.list[0].kind, "server");
  assert.equal(app.list[0].url, "http://home.lan:8080");
  const app2 = startState({ saved: { list: [{ id: "h", kind: "here" }, { id: "l", kind: "local" }], active: "h", chosen: true }, inApp: true, newId });
  assert.deepEqual(app2.list.map((a) => a.id), ["l"]);
  assert.equal(app2.active, "l");
});

test("stored accounts are cleaned: bad addresses, repeats and odd kinds go", () => {
  const out = cleanList([
    { id: "a", kind: "server", url: "javascript:alert(1)" }, { id: "b", kind: "server", url: "http://x.lan", name: "x".repeat(200) },
    { id: "c", kind: "server", url: "http://x.lan/" }, { id: "b", kind: "local" }, { id: "d", kind: "here" }, { id: "e", kind: "here" },
    { id: "f", kind: "evil", url: "http://y.lan" }, null, "nonsense",
  ]);
  assert.deepEqual(out.map((a) => a.id), ["b", "d"]);
  assert.equal(out[0].name.length, 60);
  assert.equal(cleanList(Array.from({ length: 50 }, (_, i) => ({ id: "s" + i, kind: "server", url: `http://h${i}.lan` }))).length, MAX);
});

test("the API base: a server account's own address; a browser's own server keeps the page's site", () => {
  assert.equal(baseFor({ kind: "server", url: "https://b.example/dash" }), "https://b.example/dash");
  assert.equal(baseFor({ kind: "here" }), "keep");
});

test("add and remove: no repeats; a browser's own server stays; removing the open one opens its own server", () => {
  let { list, url } = addServerTo([{ id: "h", kind: "here", name: HERE_NAME }], "b.lan:8080", newId);
  assert.equal(url, "http://b.lan:8080");
  assert.throws(() => addServerTo(list, "http://b.lan:8080/", newId), /already/);
  assert.throws(() => addServerTo(list, "javascript:alert(1)", newId), /web address/);
  const id = list[1].id;
  assert.equal(removeFrom(list, "h", "h").list, list, "the page's own server can't be removed");
  assert.deepEqual(removeFrom(list, id, id), { list: [list[0]], open: "h" });
  assert.deepEqual(removeFrom(list, id, "h"), { list: [list[0]], open: null });
});

test("the server's own name replaces one nobody chose, never the person's", () => {
  const list = [{ id: "h", kind: "here", name: HERE_NAME }, { id: "s", kind: "server", name: "b.lan", url: "http://b.lan" }, { id: "m", kind: "server", name: "Mine", url: "http://c.lan" }];
  assert.equal(ownName(list, "h", "Home server")[0].name, "Home server");
  assert.equal(ownName(list, "s", "  Backup   box ")[1].name, "Backup box");
  assert.equal(ownName(list, "m", "Theirs")[2].name, "Mine");
  assert.equal(ownName(list, "s", ""), list);
});

test("a name given on the server later still reaches the account", async () => {
  const { ownName, cleanList } = await import("../src/core/serverList.js");
  // first heard: only its host name; then an admin names it "Server", then "Attic"
  let list = ownName([{ id: "h", kind: "here", name: HERE_NAME }], "h", "laptop", "laptop");
  assert.deepEqual(list[0], { id: "h", kind: "here", name: "laptop", own: "laptop" });
  list = ownName(list, "h", "Server", "laptop");
  assert.equal(list[0].name, "Server");
  list = ownName(list, "h", "Attic", "laptop");
  assert.equal(list[0].name, "Attic");
  // kept when read back
  assert.equal(cleanList(list)[0].own, "Attic");
  // an account from before `own` that holds the host name
  assert.equal(ownName([{ id: "s", kind: "server", name: "laptop", url: "http://a.lan" }], "s", "Server", "laptop")[0].name, "Server");
  // a name chosen on this device stays
  const mine = [{ id: "s", kind: "server", name: "Mine", url: "http://a.lan", own: "laptop" }];
  assert.equal(ownName(mine, "s", "Server", "laptop")[0].name, "Mine");
});

test("the switcher's short name", async () => {
  const { shortName } = await import("../src/core/serverList.js");
  assert.equal(shortName("Server", "http://192.168.1.5:8080"), "Server");
  assert.equal(shortName("Calendar", "https://calendar.example"), "Calendar");
  assert.equal(shortName(HERE_NAME, "https://home.example"), "home.example");
  assert.equal(shortName(HERE_NAME, null), HERE_NAME);
  assert.equal(shortName("Home server", "http://a.lan"), "Home server");
});
