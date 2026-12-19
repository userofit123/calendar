import { test } from "node:test";
import assert from "node:assert/strict";
import { newerVersion, updateStep } from "../src/lib/updateStep.js";

test("versions compare as numbers, not text", () => {
  assert.equal(newerVersion("0.3.10", "0.3.9"), true);
  assert.equal(newerVersion("0.3.9", "0.3.10"), false);
  assert.equal(newerVersion("v0.4.0", "0.3.9"), true);
  assert.equal(newerVersion("0.3.9", "0.3.9"), false);
});

test("a check on the newest version finds nothing to download (R's report: it said Downloading on 0.3.9)", () => {
  assert.equal(updateStep("0.3.9", "0.3.9"), "current");
  assert.equal(updateStep("0.3.8", "0.3.9"), "current");
});

test("a newer release is worth downloading", () => {
  assert.equal(updateStep("0.3.10", "0.3.9"), "newer");
});

test("a release that couldn't be read leaves it to the app's own updater", () => {
  assert.equal(updateStep("", "0.3.9"), "unknown");
  assert.equal(updateStep(null, "0.3.9"), "unknown");
});
