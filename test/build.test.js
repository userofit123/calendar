import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "vite";

const root = path.join(import.meta.dirname, "..");
const built = async (mode) => (await build({ root, configFile: path.join(root, "vite.config.js"), mode, logLevel: "silent", build: { write: false } })).output;

// Right to left can be chosen apart from the language, so the styles ask for the direction (:dir). A tool that makes them
// small for older browsers may put a list of languages there instead (:lang), and then the choice does nothing.
test("the built styles go by the direction, not by a list of languages", async () => {
  const css = (await built("demo")).filter((f) => f.fileName.endsWith(".css")).map((f) => String(f.source)).join("\n");
  assert.ok(css.includes(":dir(rtl)"));
  assert.ok(!css.includes(":lang("));
});
// The build tool also puts in code of its own (helpers for older browsers), which package.json doesn't show.
test("the licenses file names every package whose code is in a build", async () => {
  const text = fs.readFileSync(path.join(root, "public/third-party-licenses.txt"), "utf8");
  for (const mode of ["demo", "android"]) {
    const ids = (await built(mode)).flatMap((f) => f.moduleIds ?? []);
    // .../node_modules/@scope/name/file, or for the tool's own helpers: @scope+name@1.2.3/file
    const names = new Set(ids.flatMap((id) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? /^\0(@[^/+]+\+[^/@]+)@/.exec(id)?.[1].replace("+", "/") ?? []));
    assert.ok(names.has("vue") || names.has("@vue/runtime-dom"), mode);
    for (const name of names) assert.ok(text.includes(`\n- ${name}\n`), `${name} is missing (${mode}): see scripts/licenses.mjs`);
  }
});
