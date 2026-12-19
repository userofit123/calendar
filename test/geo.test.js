import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGeo, parsePlace, placeKey } from "../server/geo.js";

const answer = (list, status = 200) => async () => ({ status, body: Buffer.from(JSON.stringify(list)) });

test("a place's first match is its point; nothing usable is no point", () => {
  assert.deepEqual(parsePlace([{ lat: "32.08", lon: "34.78", display_name: "Somewhere" }]), { lat: 32.08, lon: 34.78, label: "Somewhere" });
  assert.equal(parsePlace([]), null);
  assert.equal(parsePlace([{ lat: "x", lon: "1" }]), null);
  assert.equal(placeKey("  Main   St 5 "), "main st 5");
});

test("each place is asked once, then kept (also across restarts)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
  let asked = 0;
  const fetcher = async (u, o) => { asked++; assert.match(o.headers["user-agent"], /Calendar/); assert.doesNotMatch(u, /[A-Z]/); return answer([{ lat: "1", lon: "2", display_name: "P" }])(); };
  const g = createGeo(dir, { fetcher, wait: async () => {} });
  assert.deepEqual(await g.find("Some Place"), { lat: 1, lon: 2, label: "P" });
  assert.deepEqual(await g.find("some  place"), { lat: 1, lon: 2, label: "P" });
  assert.equal(asked, 1);
  const again = createGeo(dir, { fetcher, wait: async () => {} });
  await again.find("some place");
  assert.equal(asked, 1);
});

test("questions go a second apart at most", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
  let t = 0; const waits = [];
  const g = createGeo(dir, { fetcher: answer([]), now: () => t, wait: async (ms) => { waits.push(ms); t += ms; } });
  await Promise.all([g.find("a"), g.find("b"), g.find("c")]);
  assert.deepEqual(waits, [1100, 1100]);
});

test("the route says when the map service can't be asked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
  const g = createGeo(dir, { fetcher: answer({}, 503), wait: async () => {} });
  let out;
  await g["GET /api/geo"]({}, {}, new URL("http://x/api/geo?q=nowhere"), (r, s, d) => (out = d));
  assert.deepEqual(out, { found: null, error: "unreachable" });
});

import { placeTries } from "../server/geo.js";
test("a long address is tried shorter: without the floor, then street and town, then each part", () => {
  const t = placeTries("Herzl 10, Sample Town Mall, Big City floor 2");
  assert.deepEqual(t.slice(0, 3), ["Herzl 10, Sample Town Mall, Big City floor 2", "Herzl 10, Sample Town Mall, Big City", "Herzl 10, Sample Town Mall"]);
  assert.ok(t.includes("Big City"));
  const he = placeTries("הרצל 10, עיר לדוגמה, קניון קומה ג");
  assert.equal(he[1], "הרצל 10, עיר לדוגמה, קניון");
  assert.ok(he.includes("הרצל 10, עיר לדוגמה"));
});
test("when only a shorter form is found, the point says it's near", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
  const fetcher = async (u) => answer(decodeURIComponent(u).endsWith("q=sample town") ? [{ lat: "1", lon: "2", display_name: "P" }] : [])();
  const g = createGeo(dir, { fetcher, wait: async () => {} });
  assert.deepEqual(await g.find("Herzl 10, Sample Town, Mall floor 3"), { lat: 1, lon: 2, label: "P", approx: true });
});

test("near: the closest of several answers, and the area searched first", async () => {
  const { parsePlace, nearOf, createGeo } = await import("../server/geo.js");
  const list = [{ lat: "51.5", lon: "-0.12", display_name: "London mall" }, { lat: "32.08", lon: "34.78", display_name: "Near mall" }];
  assert.equal(parsePlace(list).label, "London mall");
  assert.equal(parsePlace(list, { lat: 32.1, lon: 34.8 }).label, "Near mall");
  assert.deepEqual(nearOf("32.0853,34.7818"), { lat: 32.1, lon: 34.8 });
  assert.equal(nearOf("x"), null);
  const asked = [];
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
  const g = createGeo(dir, { wait: async () => {}, fetcher: async (u) => { asked.push(u); return { status: 200, body: Buffer.from(JSON.stringify(/bounded=1/.test(u) ? [list[1]] : list)) }; } });
  const r = await g.find("the mall", { lat: 32.1, lon: 34.8 });
  assert.equal(r.label, "Near mall");
  assert.match(asked[0], /viewbox=34\.2,32\.7,35\.4,31\.5/);
});
