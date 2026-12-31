import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { WEB, shipped } from "../scripts/licenses.mjs";

const root = path.join(import.meta.dirname, "..");
const text = fs.readFileSync(path.join(root, "public/third-party-licenses.txt"), "utf8");

test("the licenses file names every package that goes along with Calendar", () => {
  for (const name of Object.keys(shipped())) assert.ok(text.includes(`\n- ${name}\n`), `${name} is missing: run scripts/licenses.mjs`);
  for (const credit of ["OpenStreetMap", "Hebcal", "AndroidX", "Unicode"]) assert.ok(text.includes(credit), credit);
});
test("every package the app's code uses is on the list", () => {
  const files = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => /\.(js|vue|css)$/.test(f));
  const used = new Set();
  for (const f of files) for (const m of fs.readFileSync(path.join(root, "src", f), "utf8").matchAll(/(?:^import (?:[^"'\n]* from )?|\bimport\(|@import (?:url\()?)["']((?:@[\w-]+\/)?[a-z][\w-]*)/gm)) used.add(m[1]);
  assert.ok(used.has("vue") && used.has("leaflet"));
  assert.deepEqual([...used].filter((x) => !WEB.includes(x)), []);
});
