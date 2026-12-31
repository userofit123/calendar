import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Docker's health check, run as the Dockerfile has it: it follows the server's own HTTPS (TLS_CERT and TLS_KEY).
const CHECK = /^HEALTHCHECK[^\n]*\\\n\s*CMD (.+)$/m.exec(fs.readFileSync("Dockerfile", "utf8"))[1];
const healthy = (env) => spawnSync("sh", ["-c", CHECK], { env: { ...process.env, ...env }, timeout: 10_000 }).status === 0;

async function runs(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-health-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { DATA_DIR: path.join(dir, "data"), PORT: String(20000 + Math.floor(Math.random() * 20000)), ...extra(dir) };
  assert.equal(healthy(env), false, "nothing runs yet");
  const srv = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, ...env, LISTEN_HOST: "127.0.0.1" }, stdio: "ignore" });
  t.after(() => srv.kill());
  for (let i = 0; i < 30; i++) { if (healthy(env)) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail("the check says the running server isn't healthy");
}

test("the health check passes on a server with plain http", (t) => runs(t, () => ({})));
test("the health check passes with sign-in off", (t) => runs(t, () => ({ AUTH: "off" })));
test("the health check passes on a server with its own certificate", (t) => runs(t, (dir) => {
  const cert = path.join(dir, "cert.pem"), key = path.join(dir, "key.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=calendar.test"], { stdio: "ignore" });
  return { TLS_CERT: cert, TLS_KEY: key };
}));
