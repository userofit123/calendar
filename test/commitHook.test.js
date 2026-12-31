// The commit hook (.githooks/pre-commit) runs the linter on what is being committed, not on the files as they are on disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmp } from "./server.js";

const GOOD = "export const a = 1;\n", BAD = "export const a = () => gone;\n", HALF = "export const a = (;\n";

test("a commit is linted as it is staged", (t) => {
  const d = tmp(), root = path.join(import.meta.dirname, "..");
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR: path.join(d, "tmp") };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k]; // (the tests may themselves be run from a hook)
  const git = (...a) => { const r = spawnSync("git", a, { cwd: d, env, encoding: "utf8" }); return { ok: r.status === 0, said: r.stdout + r.stderr }; };
  const write = (f, text) => fs.writeFileSync(path.join(d, f), text);
  for (const f of ["tmp", "src"]) fs.mkdirSync(path.join(d, f));
  for (const f of ["package.json", "eslint.config.js"]) fs.copyFileSync(path.join(root, f), path.join(d, f));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(d, "node_modules"));
  write(".gitignore", "node_modules\ntmp\n");
  git("init", "-q");
  for (const [k, v] of [["user.name", "userofit123"], ["user.email", "userofit123@users.noreply.github.com"], ["core.hooksPath", path.join(root, ".githooks")]]) git("config", k, v);
  const commit = (...a) => git("commit", "-qm", "x", ...a);

  write("src/a b.js", GOOD); git("add", ".");
  assert.deepEqual(commit(), { ok: true, said: "" });
  // staged with a mistake, put right on disk only
  write("src/a b.js", BAD); git("add", "."); write("src/a b.js", GOOD);
  const no = commit();
  assert.equal(no.ok, false);
  assert.match(no.said, /^src\/a b\.js$/m); assert.match(no.said, /'gone' is not defined/);
  // staged as it should be, half done on disk; and a file beside it that isn't in the commit
  write("src/a b.js", GOOD + "export const b = 2;\n"); git("add", "."); write("src/a b.js", HALF); write("src/new.js", HALF);
  assert.deepEqual(commit(), { ok: true, said: "" });
  // renamed, with a mistake added on the way
  write("src/a b.js", GOOD + "export const b = 2;\n"); git("mv", "src/a b.js", "src/c d.js");
  fs.appendFileSync(path.join(d, "src/c d.js"), "export const c = () => gone;\n"); git("add", "src/c d.js");
  assert.match(commit().said, /^src\/c d\.js$/m);
  // named on the command line: what is on disk is what is committed
  write("src/c d.js", GOOD);
  assert.equal(commit("--", "src/a b.js", "src/c d.js").ok, true);
  // a file taken away, and one the linter has nothing to say about
  git("rm", "-q", "src/c d.js"); write("notes.txt", "x"); git("add", "notes.txt");
  assert.deepEqual(commit(), { ok: true, said: "" });
  assert.deepEqual(fs.readdirSync(path.join(d, "tmp")).filter((f) => f.startsWith("tmp.")), [], "nothing left behind");
});
