import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// What a release is built and tested with has a fixed version, so the same commit always builds the same way.
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the workflows install packages from the lock files only, and every action is a fixed commit", () => {
  for (const f of fs.readdirSync(new URL("../.github/workflows/", import.meta.url))) {
    const text = read(`.github/workflows/${f}`);
    assert.doesNotMatch(text, /\bnpm (i|install|add)\b/, f);
    for (const [, used] of text.matchAll(/uses: (\S+)/g)) assert.match(used, /@[0-9a-f]{40}$/, `${f}: ${used}`);
  }
  assert.match(JSON.parse(read("package.json")).devDependencies.playwright, /^\d+\.\d+\.\d+$/);
});

test("the example's optional Docker helper has a fixed version", () => {
  assert.match(read("docker-compose.yml"), /image: tecnativa\/docker-socket-proxy:v[\d.]+@sha256:[0-9a-f]{64}\n/);
});

test("the Android app's Capacitor is one that keeps its internal addresses from being opened as a page", () => {
  const at = (n) => JSON.parse(read("android/package-lock.json")).packages[`node_modules/@capacitor/${n}`].version.split(".").map(Number);
  for (const n of ["android", "core", "cli"]) { const [a, b, c] = at(n); assert.ok(a > 6 || (a === 6 && (b > 2 || (b === 2 && c >= 2))), n); }
});
