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

// Installs it. Resolves { ok: true } when installed; { ok: false, cancelled: true } when the person closed the
// password prompt (pkexec's 126); { ok: false, error, code } otherwise, with what the system said.
function install(file, { look = find, log = () => {} } = {}) {
  return new Promise((resolve) => {
    if (!file || !fs.existsSync(file)) return resolve({ ok: false, error: "The downloaded update is gone. Download it again." });
    const pkexec = look("pkexec");
    const cmd = commandFor(file, look);
    if (!pkexec) return resolve({ ok: false, error: "This system has no password prompt for installing (pkexec)." });
    if (!cmd) return resolve({ ok: false, error: "No package manager found to install it." });
    const args = ["--disable-internal-agent", cmd[0], ...cmd[1]];
    log(`installing: ${pkexec} ${args.join(" ")}`);
    let out = "";
    let child;
    try { child = spawn(pkexec, args, { stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return resolve({ ok: false, error: String(e?.message ?? e) }); }
    const keep = (b) => { out = (out + b.toString()).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (e) => resolve({ ok: false, error: String(e?.message ?? e) }));
    child.on("close", (code) => {
      log(`installer finished, code ${code}${out.trim() ? `: ${out.trim().split("\n").slice(-6).join(" | ")}` : ""}`);
      if (code === 0) return resolve({ ok: true });
      if (code === 126) return resolve({ ok: false, cancelled: true });
      const last = out.trim().split("\n").filter(Boolean).pop() ?? "";
      resolve({ ok: false, code, error: (last || `The installer stopped (code ${code}).`).slice(0, 200) });
    });
  });
}

module.exports = { install, commandFor, find };
