// The whole server, as it runs, for a test: a process of its own with throw-away data. The system gives it a free port and
// the server says which: a port picked here first could be another test's by the time the server asks for it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-test-"));
// Looks until it is so. (The limit is only there to end a test that would never pass, also on a busy computer.)
export async function until(fn, what) {
  for (const end = Date.now() + 60_000; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`never: ${what}`);
}
// What the computer the tests run on may have set, and the server would follow.
const OWN = ["AUTH", "AUTH_HEADER", "TRUSTED_PROXIES", "ALLOWED_HOSTS", "CALENDAR_SETUP_CODE", "CALENDAR_SECRET_KEY", "TLS_CERT", "TLS_KEY", "BEHIND_HTTPS_PROXY", "WEB_DIR"];

// → { port, dir, srv, ask, log, logged, stop }. ask(path, { method, headers, body, dev, token }) → { code, text, data }.
export async function start(t, env = {}, dir = tmp()) {
  const clean = { ...process.env };
  for (const k of OWN) delete clean[k];
  const srv = spawn(process.execPath, [path.join(import.meta.dirname, "../server/index.js")], { env: { ...clean, DATA_DIR: dir, PORT: "0", LISTEN_HOST: "127.0.0.1", DOCKER_HOST: path.join(dir, "none"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => srv.kill());
  let log = "";
  for (const s of [srv.stdout, srv.stderr]) s.on("data", (d) => (log += d));
  const port = +(await until(() => {
    if (srv.exitCode !== null) assert.fail(`the server ended: ${log}`);
    return /^Calendar on https? :(\d+)$/m.exec(log)?.[1];
  }, "the server listens"));
  const ask = (p, { method = "GET", headers = {}, body, dev, token } = {}) => new Promise((ok, no) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, method, agent: false, headers: { ...(dev ? { "x-calendar-device": dev } : {}), ...(token ? { authorization: "Bearer " + token } : {}), ...headers } }, (a) => {
      let text = ""; a.on("data", (c) => (text += c)); a.on("end", () => { let data = null; try { data = JSON.parse(text); } catch {} ok({ code: a.statusCode, text, data }); });
    });
    r.on("error", no);
    r.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
  return { port, dir, srv, ask, log: () => log,
    logged: (what) => until(() => what.test(log), `${what} in the log`), // (it may come in after the answer)
    stop: () => new Promise((r) => { srv.once("exit", r); srv.kill(); }) };
}
