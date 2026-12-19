import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";

// The server sends its answers packed when asked (brotli or gzip), and a GET answer that hasn't changed as
// "not modified" when asked with its tag (audit 2026-12-19: nothing was packed, and the 2-minute look downloaded all).
const get = (port, p, headers = {}) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path: p, headers: { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, ...headers } }, (r) => {
  const b = []; r.on("data", (c) => b.push(c)); r.on("end", () => ok({ status: r.statusCode, h: r.headers, body: Buffer.concat(b) }));
}).on("error", no));

test("answers are packed when asked, and an unchanged one comes back as not modified", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-pack-")), port = 20000 + Math.floor(Math.random() * 20000);
  // a calendar with enough in it to be worth packing: a web link with 60 events, served here
  let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n";
  for (let i = 0; i < 60; i++) ics += `BEGIN:VEVENT\r\nUID:e${i}@x\r\nDTSTART:202612${String(1 + (i % 28)).padStart(2, "0")}T090000Z\r\nDTEND:202612${String(1 + (i % 28)).padStart(2, "0")}T100000Z\r\nSUMMARY:Event number ${i}\r\nEND:VEVENT\r\n`;
  ics += "END:VCALENDAR\r\n";
  const link = http.createServer((q, r) => { r.writeHead(200, { "content-type": "text/calendar" }); r.end(ics); });
  await new Promise((r) => link.listen(0, "127.0.0.1", r));
  t.after(() => link.close());
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ sources: [{ id: "f1", kind: "ics", name: "Link", color: 2, hidden: false, url: `http://127.0.0.1:${link.address().port}/x.ics` }], holidaysChosen: true }));
  const srv = spawn(process.execPath, ["server/index.js"], { env: { ...process.env, AUTH: "off", DATA_DIR: dir, PORT: String(port), LISTEN_HOST: "127.0.0.1" }, stdio: "ignore" });
  t.after(() => srv.kill());
  for (let i = 0; i < 50; i++) { try { await get(port, "/api/calendar/sources"); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const p = `/api/calendar/events?from=${Date.UTC(2026, 11, 1)}&to=${Date.UTC(2026, 11, 31)}&tz=UTC&wait=5000`;
  const plain = await get(port, p);
  assert.equal(plain.status, 200);
  assert.equal(plain.h["content-encoding"], undefined);
  assert.equal(JSON.parse(plain.body).events.length, 60);
  const br = await get(port, p, { "accept-encoding": "gzip, br" });
  assert.equal(br.h["content-encoding"], "br");
  assert.ok(br.body.length < plain.body.length / 4);
  assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body)).events, JSON.parse(plain.body).events);
  const gz = await get(port, p, { "accept-encoding": "gzip" });
  assert.equal(gz.h["content-encoding"], "gzip");
  assert.ok(br.h.etag);
  const again = await get(port, p, { "if-none-match": br.h.etag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
  // a small answer is sent as it is
  const small = await get(port, "/api/calendar/sources", { "accept-encoding": "br" });
  assert.equal(small.status, 200);
});
