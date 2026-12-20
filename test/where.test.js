import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { where, point } = createRequire(import.meta.url)("../desktop/where.js");

// The desktop app's place when Electron's own geolocation can't give one (it can't on Linux or Windows: R)
test("desktop location: the system's service first, then the connection's town, else a plain error", async () => {
  assert.deepEqual(point("52.52 13.41\n"), { lat: 52.52, lon: 13.41 });
  assert.equal(point("0 0"), null);
  assert.equal(point("nothing"), null);
  const seen = [];
  const runner = async (cmd) => { seen.push(cmd); return "40.42 3.70\n"; };
  assert.deepEqual(await where({ platform: "linux", runner, get: () => assert.fail("no lookup") }), { lat: 40.42, lon: 3.70 });
  assert.deepEqual(await where({ platform: "win32", runner, get: () => assert.fail("no lookup") }), { lat: 40.42, lon: 3.70 });
  assert.deepEqual(seen, ["python3", "powershell.exe"]);
  // the system's service gives nothing: the connection's town, approximate; the first lookup failing, the second
  const urls = [];
  const get = async (url) => { urls.push(url); if (urls.length === 1) return { ok: false }; return { ok: true, json: async () => ({ latitude: 52.5, longitude: 13.4 }) }; };
  assert.deepEqual(await where({ platform: "linux", runner: async () => null, get }), { lat: 52.5, lon: 13.4, approx: true });
  assert.equal(urls.length, 2);
  // nothing anywhere
  const r = await where({ platform: "darwin", get: async () => { throw new Error("offline"); } });
  assert.equal(r.error, "This computer didn't give its location.");
});
