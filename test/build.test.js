import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { build } from "vite";

// Right to left can be chosen apart from the language, so the styles ask for the direction (:dir). A tool that makes them
// small for older browsers may put a list of languages there instead (:lang), and then the choice does nothing.
test("the built styles go by the direction, not by a list of languages", async () => {
  const root = path.join(import.meta.dirname, "..");
  const { output } = await build({ root, configFile: path.join(root, "vite.config.js"), mode: "demo", logLevel: "silent", build: { write: false } });
  const css = output.filter((f) => f.fileName.endsWith(".css")).map((f) => String(f.source)).join("\n");
  assert.ok(css.includes(":dir(rtl)"));
  assert.ok(!css.includes(":lang("));
});
