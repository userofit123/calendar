import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPrioreKeys } from "../server/prioreKeys.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "hd-pkeys-"));
const lookup = (h, o, cb) => cb(Object.assign(new Error("no"), { code: "ENOTFOUND" }));

test("Priore keys: the ones already in use are taken in once, new ones are kept, a forgotten one stays forgotten", () => {
  const dir = tmp();
  let inUse = [{ url: "https://app.priore.app", key: "fcs_a" }, { url: "https://priore.app", key: "fcs_a" }];
  const k = createPrioreKeys(dir, { lookup, inUse: () => inUse });
  const a = k.idOf("https://app.priore.app", "fcs_a");
  assert.deepEqual(k.resolve("me", a), { url: "https://app.priore.app", key: "fcs_a" }); // priore.app is the same place
  const b = k.remember("me", "https://p.example.com/", "fcs_b");
  assert.deepEqual(k.resolve("me", b), { url: "https://p.example.com", key: "fcs_b" });
  assert.equal(k.remember("me", "https://p.example.com", "fcs_b"), b);
  const raw = JSON.parse(fs.readFileSync(path.join(dir, "priore-keys.json"), "utf8"));
  assert.equal(raw.keys.length, 2);
  assert.equal((fs.statSync(path.join(dir, "priore-keys.json")).mode & 0o777), 0o600);
  // forgotten, while a calendar still has it: not brought back
  const send = () => {};
  k["DELETE /api/priore/keys"]({ user: { id: "me" } }, null, new URL(`http://x/?id=${a}`), send);
  inUse = [...inUse, { url: "https://app.priore.app", key: "fcs_c" }];
  assert.equal(k.resolve("me", a), null);
  assert.equal(k.resolve("me", k.idOf("https://app.priore.app", "fcs_c")), null); // only the first read takes them in
  assert.equal(k.resolve("other", b), null); // each person their own
});

test("a kept key says which calendars use it", async () => {
  const url = "https://app.priore.app";
  const k = createPrioreKeys(tmp(), { lookup, inUse: (u) => (u === "me" ? [{ url, key: "fcs_a", name: "Work" }, { url: `${url}/`, key: "fcs_a", name: "Home" }] : []) });
  k.remember("me", url, "fcs_b");
  const asked = async (id) => { let out; await k["GET /api/priore/keys"]({ user: { id } }, null, null, (res, status, data) => (out = data.keys)); return out; };
  assert.deepEqual((await asked("me")).map((x) => x.used), [[{ calendar: "Work" }, { calendar: "Home" }], []]);
  assert.deepEqual(await asked("other"), []);
});
