import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { WEB, shipped } from "../scripts/licenses.mjs";

const root = path.join(import.meta.dirname, "..");
const text = fs.readFileSync(path.join(root, "public/third-party-licenses.txt"), "utf8");

test("the licenses file names every package that goes along with Calendar", () => {
  for (const name of Object.keys(shipped())) assert.ok(text.includes(`\n- ${name}\n`), `${name} is missing: run scripts/licenses.mjs`);
  for (const credit of ["OpenStreetMap", "Hebcal", "AndroidX", "Unicode", "Kotlin coroutines", "Public Suffix List"]) assert.ok(text.includes(credit), credit);
});
test("every package the app's code uses is on the list", () => {
  const files = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => /\.(js|vue|css)$/.test(f));
  const used = new Set();
  // from "x" (import and export, on one line or several), import "x", import("x"), @import "x"
  const imports = /(?:\bfrom\s*|\bimport\s*\(?\s*|@import\s+(?:url\(\s*)?)["']((?:@[\w-]+\/)?[a-z][\w.-]*)(?=["'\/?])/g;
  for (const f of files) for (const m of fs.readFileSync(path.join(root, "src", f), "utf8").matchAll(imports)) used.add(m[1]);
  assert.ok(used.has("vue") && used.has("leaflet"));
  assert.deepEqual([...used].filter((x) => !WEB.includes(x)), []);
});
// The Android app's own Java packages. A new one needs its license in scripts/licenses.mjs (APACHE), with those of
// what it brings along, and then its line here.
test("every Java package the Android app asks for is on the list", () => {
  const gradle = fs.readFileSync(path.join(root, "android/android/app/build.gradle"), "utf8");
  const asked = [...gradle.matchAll(/^\s*(?:implementation|api|runtimeOnly|releaseImplementation)\b\s*\(?\s*["']([^"':]+:[^"':]+)/gm)].map((m) => m[1]);
  assert.deepEqual(asked.sort(), ["androidx.appcompat:appcompat", "androidx.coordinatorlayout:coordinatorlayout",
    "androidx.core:core-splashscreen", "com.squareup.okhttp3:okhttp"]);
});
