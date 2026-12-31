// Installing a downloaded update on Linux (.rpm or .deb), the way the person's other apps do it: the system's own
// password prompt (pkexec: GNOME's or KDE's dialog), then the package manager installs it, and the app starts again as
// the new version (main.js). The app waits for it without freezing (the updater's own way held the app still while
// the prompt was up and called a closed prompt or any refusal a failure). Plain node, so test/linuxInstall.test.js can
// run it with stand-in commands.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

// The system's folders first, so a program of the same name elsewhere on PATH isn't run as root
const dirs = () => [...new Set(["/usr/bin", "/usr/sbin", "/bin", "/sbin", ...String(process.env.PATH ?? "").split(":").filter((d) => path.isAbsolute(d))])];
function find(name, where = dirs()) {
  for (const d of where) {
    const f = path.join(d, name);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch {}
  }
  return null;
}

// What installs the file, as [program, args]: dnf (Fedora), yum, zypper (openSUSE), rpm; apt-get (Debian, Ubuntu), dpkg.
function commandFor(file, look = find) {
  if (/\.rpm$/i.test(file)) {
    const dnf = look("dnf") ?? look("dnf5") ?? look("yum");
    if (dnf) return [dnf, ["install", "-y", "--nogpgcheck", file]];
    const zypper = look("zypper");
    if (zypper) return [zypper, ["--non-interactive", "--no-refresh", "install", "--allow-unsigned-rpm", "-f", file]];
    const rpm = look("rpm");
    if (rpm) return [rpm, ["-U", "--replacepkgs", file]];
  } else if (/\.deb$/i.test(file)) {
    const apt = look("apt-get");
    if (apt) return [apt, ["install", "-y", "--allow-downgrades", file]];
    const dpkg = look("dpkg");
    if (dpkg) return [dpkg, ["-i", file]];
  }
  return null;
}

// The kernel's no_new_privs flag on this app: set, nothing it starts can gain rights, so the password prompt (pkexec,
// which needs its setuid bit) refuses with "pkexec must be setuid root". Electron's app.relaunch() starts the app again
// with the flag set (Chromium's way of starting programs), so every update after one installed and restarted in the app
// failed and went to the software installer (R). A fresh start from the menu doesn't have it.
function noNewPrivs(read = () => fs.readFileSync("/proc/self/status", "utf8")) {
  try { return /^NoNewPrivs:\s*1\s*$/m.test(read()); } catch { return false; }
}
// The desktop session's settings a program started by the user's service manager needs to show its window and talk
// to the desktop (it doesn't start with this app's)
const SESSION_ENV = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "XDG_SESSION_DESKTOP", "DESKTOP_SESSION", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "LANG", "XAUTHORITY"];
const sessionEnv = (env = process.env) => SESSION_ENV.filter((k) => env[k]).map((k) => `--setenv=${k}=${env[k]}`);
// Through the user's service manager (systemd-run --user): what it starts isn't this app's child, so it doesn't carry
// the flag. The same way the desktop itself starts apps (GNOME puts each app it opens under the user's service manager).
function outside(prog, args, { look = find, wait = true, env = process.env } = {}) {
  const sr = look("systemd-run");
  if (!sr) return null;
  return [sr, ["--user", "--collect", "--quiet", ...(wait ? ["--wait", "--pipe"] : sessionEnv(env)), "--", prog, ...args]];
}
// Starting the app again once this one has gone (not app.relaunch(): see noNewPrivs). From a copy that has the flag,
// through the user's service manager, so the new one doesn't have it.
function relaunchCmd({ exe, args = [], pid, nnp = noNewPrivs(), look = find, env = process.env }) {
  const sh = ["-c", 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"', String(pid), exe, ...args];
  return (nnp && outside("/bin/sh", sh, { look, wait: false, env })) || ["/bin/sh", sh];
}

// Installs it. Resolves { ok: true } when installed; { ok: false, cancelled: true } when the person closed the
// password prompt (pkexec's 126); { ok: false, error, code } otherwise, with what the system said.
function install(file, { look = find, log = () => {}, read } = {}) {
  return new Promise((resolve) => {
    if (!file || !fs.existsSync(file)) return resolve({ ok: false, error: "The downloaded update is gone. Download it again." });
    const pkexec = look("pkexec");
    const cmd = commandFor(file, look);
    if (!pkexec) return resolve({ ok: false, error: "This system has no password prompt for installing (pkexec)." });
    if (!cmd) return resolve({ ok: false, error: "No package manager found to install it." });
    const args = ["--disable-internal-agent", cmd[0], ...cmd[1]];
    // a copy restarted with the flag: the password prompt started through the user's service manager instead
    const nnp = noNewPrivs(read);
    const run = (nnp && outside(pkexec, args, { look })) || [pkexec, args];
    if (nnp && run[0] === pkexec) log("no_new_privs is set and systemd-run isn't here: the password prompt will refuse");
    log(`installing${nnp ? " (no_new_privs set: through systemd-run)" : ""}: ${run[0]} ${run[1].join(" ")}`);
    let out = "";
    let child;
    try { child = spawn(run[0], run[1], { stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return resolve({ ok: false, error: String(e?.message ?? e) }); }
    const keep = (b) => { out = (out + b.toString()).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (e) => resolve({ ok: false, error: String(e?.message ?? e) }));
    // "close" is after the last of its words; something an installer leaves running can hold that back for ever, so 2
    // seconds after its end is enough
    child.on("exit", (code) => setTimeout(() => finished(code), 2000).unref());
    child.on("close", (code) => finished(code));
    let over = false;
    function finished(code) {
      if (over) return;
      over = true;
      log(`installer finished, code ${code}${out.trim() ? `: ${out.trim().split("\n").slice(-6).join(" | ")}` : ""}`);
      if (code === 0) return resolve({ ok: true });
      if (code === 126) return resolve({ ok: false, cancelled: true });
      const last = out.trim().split("\n").filter(Boolean).pop() ?? "";
      // the flag, still: only a fresh start of the app can install (the software installer isn't needed for that)
      if (/must be setuid root/i.test(out)) return resolve({ ok: false, code, restart: true, error: "Close Calendar (also from its icon by the clock), open it again, then press Install." });
      resolve({ ok: false, code, error: (last || `The installer stopped (code ${code}).`).slice(0, 200) });
    }
  });
}

module.exports = { install, commandFor, find, noNewPrivs, relaunchCmd };
