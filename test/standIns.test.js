// The demo and the Android app run the server's code with stand-ins for what they don't have (vite.config.js). A build
// says nothing when the server starts to use something a stand-in lacks, or has in another shape: this does.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { parseAst } from "vite";
import { swapOf, swaps } from "./standIns.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url)), at = (p) => path.join(ROOT, p);
const BUILDS = { demo: "src/demo/mock.js", android: "src/phone/server.js" };
const VERSION = { "import.meta.env.VITE_APP_VERSION": '"1.0.0"' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stand-ins-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

// Every `name.member` in a file, and Buffer.from's encodings.
function uses(code) {
  const imports = [], members = [], encodings = new Set();
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "ImportDeclaration") for (const s of n.specifiers) imports.push({ from: n.source.value, local: s.local.name, whole: s.type !== "ImportSpecifier" });
    if (n.type === "MemberExpression" && n.object.type === "Identifier" && !n.computed) members.push([n.object.name, n.property.name]);
    if (n.type === "CallExpression" && n.callee.object?.name === "Buffer" && n.callee.property?.name === "from" && n.arguments[1]) encodings.add(n.arguments[1].value);
    for (const k in n) if (k !== "type") walk(n[k]);
  })(parseAst(code).body);
  return { imports, members, encodings };
}
// A file of src/ as a module of its own.
let n = 0;
async function load(file) {
  const outfile = path.join(dir, `m${n++}.mjs`);
  await build({ entryPoints: [file], bundle: true, format: "esm", platform: "neutral", outfile, logLevel: "silent" });
  return import(pathToFileURL(outfile).href);
}
// Buffer and process as src/demo/globals.js makes them where there are none.
async function globals() {
  const outfile = path.join(dir, "globals.js");
  await build({ entryPoints: [at("src/demo/globals.js")], bundle: true, format: "iife", outfile, logLevel: "silent" });
  const store = { setItem() {}, removeItem() {} }, ctx = vm.createContext({ TextEncoder, btoa, Uint8Array, window: { localStorage: store, sessionStorage: store } });
  vm.runInContext(fs.readFileSync(outfile, "utf8"), ctx);
  return { Buffer: ctx.Buffer, process: ctx.process };
}
// What the server's code finds missing in one build: [] when everything fits.
async function lacking(mode, extra = "") {
  const resolveId = await swapOf(mode), out = [];
  // (fails by itself on a module or a named import that isn't there)
  const r = await build({ stdin: { contents: `import ${JSON.stringify(at(BUILDS[mode]))};${extra}`, resolveDir: at("server"), sourcefile: at("server/extra.js") }, bundle: true, write: false, metafile: true, format: "esm", platform: "neutral",
    logLevel: "silent", define: VERSION, absWorkingDir: ROOT, plugins: [await swaps(mode)] });
  const files = Object.keys(r.metafile.inputs).filter((f) => /^server\//.test(f) && f !== "server/extra.js").map((f) => [at(f), fs.readFileSync(at(f), "utf8")]);
  assert.ok(files.some(([f]) => f.endsWith("server/calendar.js")) && files.some(([f]) => f.endsWith("server/saved.js")));
  const has = await globals();
  for (const [file, code] of [...files, [at("server/extra.js"), extra]]) {
    const { imports, members, encodings } = uses(code), name = path.basename(file);
    const real = new Map(Object.entries(has));
    for (const i of imports) { const to = i.whole && resolveId(i.from, file); if (to) { const m = await load(to); real.set(i.local, m.default ?? m); } }
    for (const [o, m] of members) if (real.has(o) && !(m in real.get(o))) out.push(`${name}: ${o}.${m}`);
    for (const e of encodings) {
      const text = Buffer.from("a sample text").toString(e);
      try { assert.deepEqual([...has.Buffer.from(text, e)], [...Buffer.from(text, e)]); } catch { out.push(`${name}: Buffer.from(…, ${JSON.stringify(e)})`); }
    }
  }
  return [...new Set(out)];
}

for (const mode of Object.keys(BUILDS)) {
  test(`${mode}: the stand-ins have everything the server's code uses`, async () => {
    assert.deepEqual(await lacking(mode), []);
  });
  test(`${mode}: what a stand-in lacks is found`, async () => {
    assert.deepEqual(await lacking(mode, `import fs from "node:fs"; fs.statSync("x"); fs.existsSync("x");`), ["extra.js: fs.statSync"]);
    assert.deepEqual(await lacking(mode, `Buffer.concat([]); Buffer.from("x", "base64url");`), ["extra.js: Buffer.concat", 'extra.js: Buffer.from(…, "base64url")']);
    await assert.rejects(lacking(mode, `import { nothing } from "./net.js"; nothing();`), /nothing/);
    await assert.rejects(lacking(mode, `import tls from "node:tls"; tls.connect();`), /node:tls/);
  });
  test(`${mode}: the stand-ins for the server's own parts give back what the real ones do`, async () => {
    const resolveId = await swapOf(mode), from = at("server/calendar.js"), missing = [];
    const makers = { "./net.js": ["guard"], "./secrets.js": ["secretBox"], "./webpush.js": ["loadKeys"], "./services.js": [] };
    for (const [part, makes] of Object.entries(makers)) {
      const real = await import(new URL(part, new URL("../server/", import.meta.url))), other = await load(resolveId(part, from));
      for (const [k, v] of Object.entries(other)) if (k in real && typeof v !== typeof real[k]) missing.push(`${part}: ${k} is a ${typeof v}`);
      for (const f of makes) {
        const want = real[f](dir), got = other[f](dir);
        for (const k of Object.keys(want)) if (typeof got[k] !== typeof want[k] && !(part === "./webpush.js" && k === "priv")) missing.push(`${part}: ${f}().${k}`);
      }
    }
    assert.deepEqual(missing, []); // (webpush's priv: only its own sendPush reads it)
  });
  test(`${mode}: files, paths and hashes answer as Node's do`, async () => {
    const resolveId = await swapOf(mode), from = at("server/calendar.js");
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
    globalThis.window = globalThis;
    try {
      const other = Object.fromEntries(await Promise.all(["fs", "path", "crypto"].map(async (m) => [m, (await load(resolveId(`node:${m}`, from))).default])));
      const story = ({ fs, path, crypto }, d) => {
        const f = path.join(d, "/a.json"), t = f + ".tmp", said = [], say = (work) => { try { said.push(work()); } catch (e) { said.push(e.code); } };
        fs.mkdirSync(d, { recursive: true });
        say(() => fs.existsSync(f));
        say(() => fs.readFileSync(f, "utf8"));
        say(() => fs.renameSync(t, f));
        say(() => fs.rmSync(f, { force: true }));
        fs.writeFileSync(t, "one", { mode: 0o600, flush: true });
        fs.renameSync(t, f);
        say(() => [fs.existsSync(t), fs.readFileSync(f, "utf8"), fs.readdirSync(d)]);
        fs.writeFileSync(t, "two é"); fs.renameSync(t, f); // over the old one
        say(() => fs.readFileSync(f, "utf8"));
        say(() => { fs.rmSync(f); return [fs.existsSync(f), fs.readdirSync(d)]; });
        say(() => [path.join("/x", "y", "z.json"), path.sep]);
        const h = (s) => crypto.createHash("sha256").update(s).digest();
        for (const e of ["hex", "base64url"]) say(() => [h("x").toString(e).length, crypto.createHash("sha256").update("x").digest(e) === h("x").toString(e), crypto.randomBytes(6).toString(e).length]);
        say(() => [h("x").length, crypto.timingSafeEqual(h("x"), h("x")), crypto.timingSafeEqual(h("x"), h("y"))]);
        say(() => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(crypto.randomUUID()));
        return said;
      };
      const d = path.join(dir, mode);
      assert.deepEqual(story(other, d), story({ fs, path, crypto }, d));
    } finally { delete globalThis.localStorage; }
  });
}
