// Linux updates (desktop/linux-install.js): installed through the system's password prompt and the package manager,
// with a closed prompt told apart from a failure. Run with stand-in programs in a folder of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { install, commandFor } = createRequire(import.meta.url)("../desktop/linux-install.js");

function bin(names) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "li-"));
  for (const [n, body] of Object.entries(names)) { fs.writeFileSync(path.join(d, n), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(d, n), 0o755); }
  return d;
}
const lookIn = (d) => (n) => (fs.existsSync(path.join(d, n)) ? path.join(d, n) : null);
const pkg = () => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkg-")), "calendar-desktop-9.9.9.x86_64.rpm"); fs.writeFileSync(f, "x"); return f; };

test("an .rpm on Fedora: the password prompt runs dnf on the file itself (no shell in between)", async () => {
  const d = bin({ pkexec: 'shift; "$@"', dnf: 'echo "$@" > "$(dirname "$0")/ran"' });
  const f = pkg();
  assert.deepEqual(await install(f, { look: lookIn(d) }), { ok: true });
  assert.equal(fs.readFileSync(path.join(d, "ran"), "utf8").trim(), `install -y --nogpgcheck ${f}`);
});

test("the password prompt closed (126): cancelled, not a failure", async () => {
  const d = bin({ pkexec: "exit 126", dnf: "exit 0" });
  assert.deepEqual(await install(pkg(), { look: lookIn(d) }), { ok: false, cancelled: true });
});

test("refused (127): a failure, with what the system said", async () => {
  const d = bin({ pkexec: 'echo "Error executing command as another user: Not authorized" >&2; exit 127', dnf: "exit 0" });
  const r = await install(pkg(), { look: lookIn(d) });
  assert.equal(r.ok, false); assert.equal(r.code, 127); assert.match(r.error, /Not authorized/);
});

test("the right tool for each package and system", () => {
  const has = (...l) => (n) => (l.includes(n) ? `/usr/bin/${n}` : null);
  assert.deepEqual(commandFor("/x/a.rpm", has("zypper")), ["/usr/bin/zypper", ["--non-interactive", "--no-refresh", "install", "--allow-unsigned-rpm", "-f", "/x/a.rpm"]]);
  assert.deepEqual(commandFor("/x/a.deb", has("apt-get", "dpkg")), ["/usr/bin/apt-get", ["install", "-y", "--allow-downgrades", "/x/a.deb"]]);
  assert.equal(commandFor("/x/a.AppImage", has("dnf")), null);
});

test("a downloaded file that's gone: says so, runs nothing", async () => {
  const r = await install("/nonexistent/calendar.rpm", { look: () => "/bin/false" });
  assert.equal(r.ok, false); assert.match(r.error, /gone/);
});
