// Linux updates (desktop/linux-install.js): installed through the system's password prompt and the package manager,
// with a closed prompt told apart from a failure. Run with stand-in programs in a folder of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { install, commandFor, noNewPrivs, relaunchCmd } = createRequire(import.meta.url)("../desktop/linux-install.js");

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

test("something the installer leaves running doesn't keep the app waiting for its end", async (t) => {
  const d = bin({ pkexec: 'sleep 60 & echo $! > "$(dirname "$0")/left"; exit 0', dnf: "exit 0" });
  t.after(() => process.kill(+fs.readFileSync(path.join(d, "left"), "utf8")));
  const t0 = Date.now();
  assert.deepEqual(await install(pkg(), { look: lookIn(d) }), { ok: true });
  assert.ok(Date.now() - t0 < 6000);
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

// "pkexec must be setuid root" (R, after an update had restarted the app): Electron's app.relaunch() starts the app
// with the kernel's no_new_privs flag, and the password prompt refuses under it.
const NNP = "Name:\tcalendar\nNoNewPrivs:\t1\nSeccomp:\t0\n", NO = "Name:\tcalendar\nNoNewPrivs:\t0\n";
test("no_new_privs is read from the process's status", () => {
  assert.equal(noNewPrivs(() => NNP), true);
  assert.equal(noNewPrivs(() => NO), false);
  assert.equal(noNewPrivs(() => { throw new Error("no /proc"); }), false);
});

test("with no_new_privs, the password prompt is started through the user's service manager", async () => {
  // systemd-run's stand-in: notes its own options, then runs what comes after --
  const d = bin({ "systemd-run": 'echo "$@" > "$(dirname "$0")/sr"; while [ "$1" != "--" ]; do shift; done; shift; "$@"', pkexec: 'shift; "$@"', dnf: 'echo "$@" > "$(dirname "$0")/ran"' });
  const f = pkg();
  assert.deepEqual(await install(f, { look: lookIn(d), read: () => NNP }), { ok: true });
  assert.match(fs.readFileSync(path.join(d, "sr"), "utf8"), /^--user --collect --quiet --wait --pipe -- .*pkexec --disable-internal-agent .*dnf install -y --nogpgcheck /);
  assert.equal(fs.readFileSync(path.join(d, "ran"), "utf8").trim(), `install -y --nogpgcheck ${f}`);
  // without the flag: pkexec straight away, as before
  const e = bin({ "systemd-run": 'echo used > "$(dirname "$0")/sr"; exit 1', pkexec: 'shift; "$@"', dnf: "exit 0" });
  assert.deepEqual(await install(pkg(), { look: lookIn(e), read: () => NO }), { ok: true });
  assert.equal(fs.existsSync(path.join(e, "sr")), false);
});

test("the prompt refusing with 'must be setuid root': open the app again, not the software installer", async () => {
  const d = bin({ pkexec: 'echo "pkexec must be setuid root" >&2; exit 127', dnf: "exit 0" });
  const r = await install(pkg(), { look: lookIn(d), read: () => NO });
  assert.equal(r.ok, false); assert.equal(r.restart, true); assert.match(r.error, /open it again/);
});

test("starting the new version: after this copy has gone, and without the flag", async () => {
  const has = (...l) => (n) => (l.includes(n) ? `/usr/bin/${n}` : null);
  // no flag: a plain shell that waits for this copy to end
  const [p1, a1] = relaunchCmd({ exe: "/opt/Calendar/calendar-desktop", args: ["--x"], pid: 42, nnp: false, look: has("systemd-run") });
  assert.equal(p1, "/bin/sh"); assert.deepEqual(a1.slice(2), ["42", "/opt/Calendar/calendar-desktop", "--x"]);
  // the flag: through the user's service manager, with the desktop's settings so its window can show
  const [p2, a2] = relaunchCmd({ exe: "/opt/Calendar/calendar-desktop", pid: 42, nnp: true, look: has("systemd-run"), env: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", HOME: "/home/x" } });
  assert.equal(p2, "/usr/bin/systemd-run");
  assert.deepEqual(a2.slice(0, 5), ["--user", "--collect", "--quiet", "--setenv=DISPLAY=:0", "--setenv=WAYLAND_DISPLAY=wayland-0"]);
  assert.ok(!a2.some((x) => x.includes("HOME")));
  assert.deepEqual(a2.slice(a2.indexOf("--") + 1, a2.indexOf("--") + 2), ["/bin/sh"]);
  // for real: it starts only once the old process has ended
  const { spawn } = await import("node:child_process");
  const d = bin({ app: 'date +%s%N > "$(dirname "$0")/started"' });
  const old = spawn("sleep", ["0.6"]), t0 = Date.now();
  const [p, a] = relaunchCmd({ exe: path.join(d, "app"), pid: old.pid, nnp: false });
  spawn(p, a, { stdio: "ignore" });
  await new Promise((r) => old.on("exit", r));
  const gone = Date.now();
  for (let i = 0; i < 40 && !fs.existsSync(path.join(d, "started")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(fs.existsSync(path.join(d, "started")));
  assert.ok(Number(fs.readFileSync(path.join(d, "started"), "utf8")) / 1e6 >= gone - 50, `started ${gone - t0}ms in, after the old one ended`);
});
