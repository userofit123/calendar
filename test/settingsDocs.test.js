import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
test("every setting the server reads is in the server guide's table", () => {
  const guide = read("docs/server.md"), table = guide.slice(guide.indexOf("\n## Settings"), guide.indexOf("\n## Sign in through"));
  const named = new Set([...table.matchAll(/^\|([^|]+)\|/gm)].flatMap((m) => [...m[1].matchAll(/`([A-Z_]+)`/g)].map((x) => x[1])));
  const used = new Set(fs.readdirSync(new URL("../server/", import.meta.url)).flatMap((f) => [...read("server/" + f).matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1])));
  assert.ok(used.size > 10);
  assert.deepEqual([...used].filter((x) => !named.has(x)), []);
  assert.deepEqual([...named].filter((x) => !used.has(x)), [], "in the guide, but nothing reads it");
});
