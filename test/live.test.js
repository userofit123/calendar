import { test } from "node:test";
import assert from "node:assert/strict";

// Live updates (src/core/live.js) follow the server to a new address, with a browser's parts made up.
const store = { "calendar:server": "http://127.0.0.1:1111", "calendar:token": "k" }, heard = {}, opened = [];
const def = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
def("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] });
def("window", globalThis);
def("location", { href: "http://calendar.local/" });
def("addEventListener", (what, fn) => (heard[what] = fn));
def("EventSource", class { static CLOSED = 2; readyState = 0; constructor(url) { this.url = url; opened.push(this); } addEventListener() {} close() { this.readyState = 2; } });
const { startLive, stopLive } = await import("../src/core/live.js");
const open = () => opened.filter((s) => s.readyState !== 2).map((s) => s.url);

test("the server came back at another address: the connection moves there, once", () => {
  startLive();
  heard.online();
  assert.equal(opened.length, 1, "the same address: the connection stays");
  store["calendar:server"] = "http://127.0.0.1:2222";
  heard.online();
  heard.online();
  assert.deepEqual(open(), ["http://127.0.0.1:2222/api/events?token=k"]);
  assert.equal(opened.length, 2);
  stopLive();
  heard.online();
  assert.deepEqual(open(), [], "signed out: it stays closed");
});
