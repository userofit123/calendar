import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { newer, parseRelease, createRelease } from "../server/release.js";

test("versions compare by number", () => {
  assert.equal(newer("1.2.10", "1.2.9"), true);
  assert.equal(newer("1.2.9", "1.2.10"), false);
  assert.equal(newer("1.0.0", "1.0.0"), false);
  assert.equal(newer("2.0.0", "1.9.9"), true);
});

test("a release passes on only its version and its own page", () => {
  assert.deepEqual(parseRelease({ tag_name: "v1.4.0", html_url: "https://github.com/userofit123/calendar/releases/tag/v1.4.0" }),
    { latest: "1.4.0", url: "https://github.com/userofit123/calendar/releases/tag/v1.4.0" });
  assert.equal(parseRelease({ tag_name: "v1.4.0", html_url: "https://elsewhere.example/x" }).url, "https://github.com/userofit123/calendar/releases/latest");
  assert.equal(parseRelease({ tag_name: "nightly" }), null);
});

const run = async (routes, key, { admin = false, search = "", body } = {}) => {
  const req = body === undefined ? {} : Readable.from([Buffer.from(JSON.stringify(body))]);
  req.user = { id: admin ? "boss" : "me" }; req.headers = { "content-type": "application/json" };
  let out;
  await routes[key](req, {}, new URL("http://x/api" + search), (res, status, data) => (out = { status, data }));
  return out;
};

test("the release route: private repository, token, newest version", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rel-"));
  const seen = [];
  const fetcher = async (url, o) => {
    seen.push(o.keys.authorization ?? null);
    if (!o.keys.authorization) return { status: 404, body: Buffer.from("{}") };
    return { status: 200, body: Buffer.from(JSON.stringify({ tag_name: "v9.1.0", html_url: "https://github.com/userofit123/calendar/releases/tag/v9.1.0" })) };
  };
  const r = createRelease(dir, { current: "1.0.0", fetcher, isAdmin: (id) => id === "boss" });
  let a = await run(r, "GET /api/app/release");
  assert.equal(a.data.error, "private");
  assert.equal(a.data.canSetToken, undefined);
  assert.equal((await run(r, "PUT /api/app/release-token", { body: { token: "github_pat_" + "x".repeat(30) } })).status, 403);
  assert.equal((await run(r, "PUT /api/app/release-token", { admin: true, body: { token: "not a token!" } })).status, 400);
  const p = await run(r, "PUT /api/app/release-token", { admin: true, body: { token: "github_pat_" + "x".repeat(30) } });
  assert.equal(p.data.latest, "9.1.0");
  a = await run(r, "GET /api/app/release", { admin: true });
  assert.deepEqual([a.data.server, a.data.latest, a.data.error, a.data.token, a.data.canSetToken], ["1.0.0", "9.1.0", null, true, true]);
  assert.equal(JSON.stringify(a.data).includes("github_pat_"), false);
  assert.equal(fs.statSync(path.join(dir, "release.json")).mode & 0o777, 0o600);
  // Kept for a while: no new question to GitHub.
  const n = seen.length; await run(r, "GET /api/app/release"); assert.equal(seen.length, n);
});
