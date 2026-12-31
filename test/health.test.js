import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { start, tmp } from "./server.js";

// Docker's health check, run as the Dockerfile has it: it follows the server's own HTTPS (TLS_CERT and TLS_KEY).
const CHECK = /^HEALTHCHECK[^\n]*\\\n\s*CMD (.+)$/m.exec(fs.readFileSync("Dockerfile", "utf8"))[1];
const healthy = (env) => spawnSync("sh", ["-c", CHECK], { env: { ...process.env, ...env }, timeout: 10_000 }).status === 0;

async function runs(t, extra) {
  const dir = tmp(), env = extra(dir);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(healthy({ ...env, PORT: "1" }), false, "nothing runs there");
  const { port } = await start(t, env, path.join(dir, "data"));
  assert.equal(healthy({ ...env, PORT: String(port) }), true);
}

test("the health check passes on a server with plain http", (t) => runs(t, () => ({})));
test("the health check passes with sign-in off", (t) => runs(t, () => ({ AUTH: "off" })));
test("the health check passes on a server with its own certificate", (t) => runs(t, (dir) => {
  const cert = path.join(dir, "cert.pem"), key = path.join(dir, "key.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=calendar.test"], { stdio: "ignore" });
  return { TLS_CERT: cert, TLS_KEY: key };
}));
