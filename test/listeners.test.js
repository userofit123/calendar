import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// A screen that listens to the whole page stops when it closes: else each opening adds one more, and the closed screens
// go on answering. Every listener on the page in a component is taken away again, or ends by itself (once).
const root = new URL("../src/components/", import.meta.url);
const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".vue"));

test("every component takes its page-wide listeners away again", () => {
  assert.ok(files.length > 20);
  for (const f of files) {
    const src = fs.readFileSync(new URL(f, root), "utf8");
    const find = (what) => [...src.matchAll(new RegExp(`(?:^|[^.\\w]|window\\.|document\\.)${what}EventListener\\("([\\w:-]+)",([^;]*)`, "gm"))];
    const gone = new Set(find("remove").map((m) => m[1]));
    for (const [, type, rest] of find("add")) assert.ok(gone.has(type) || /once: true/.test(rest), `${f}: "${type}" is never removed`);
  }
});
