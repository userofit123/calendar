import { test } from "node:test";
import assert from "node:assert/strict";
import { ESLint } from "eslint";

const found = async (code, filePath) => (await new ESLint().lintText(code, { filePath }))[0].messages.map((m) => `${m.line} ${m.ruleId}`);

test("the linter says when a name hides the function that is called, and leaves other names used twice alone", async () => {
  const code = (call) => `<script setup>\nfunction place(ev) { return ev; }\nconst put = (ev, place) => ${call};\ndefineExpose({ put, place });\n</script>\n<template><i /></template>\n`;
  assert.deepEqual(await found(code("place(ev)"), "src/components/Made.vue"), ["3 calendar/hidden-function"]);
  assert.deepEqual(await found(code("[ev, place]"), "src/components/Made.vue"), []);
});
