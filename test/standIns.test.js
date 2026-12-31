// The demo and the Android app run the server's code with stand-ins for what they don't have (vite.config.js). A build
// says nothing when the server starts to use something a stand-in lacks, or has in another shape: this does.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import { Readable } from "node:stream";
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
  test(`${mode}: the stand-ins for the server's own parts, called as the server calls them, answer as the real ones do`, async () => {
    const resolveId = await swapOf(mode), from = at("server/calendar.js");
    const both = async (part) => [await import(new URL(`../server/${part}`, import.meta.url)), await load(resolveId(`./${part}`, from))];
    const tell = async (work) => { try { return await work(); } catch (e) { return { failed: true, blocked: !!e.blocked, status: e.status ?? null }; } };
    globalThis.window = globalThis;

    // what was sent: a stream on the server, text in the page
    const [net, net2] = await both("net.js");
    for (const text of ['{"a":[1,"é"]}', "", "not json", "null"]) {
      const real = () => Readable.from(text ? [Buffer.from(text)] : []), page = () => ({ bodyText: text });
      assert.deepEqual(await tell(() => net2.bodyJson(page(), 10_000)), await tell(() => net.bodyJson(real(), 10_000)), `bodyJson of ${text}`);
      assert.equal(await net2.body(page(), 10_000), String(await net.body(real(), 10_000)), `body of ${text}`);
    }

    // the network: the same questions to a server, one of them sent on to another origin
    const asked = [];
    const answer = (req, res) => { let sent = ""; req.on("data", (d) => (sent += d)); req.on("end", () => {
      asked.push([req.method, req.url, req.headers["x-always"] ?? null, req.headers.authorization ?? null, sent]);
      if (req.url === "/on") { res.writeHead(302, { location: `http://127.0.0.1:${other.address().port}/end` }); return res.end(); }
      res.writeHead(req.url === "/no" ? 404 : 200, { "content-type": "text/plain" }); res.end("héllo " + req.url);
    }); };
    const one = http.createServer(answer), other = http.createServer(answer);
    for (const s of [one, other]) await new Promise((ok) => s.listen(0, "127.0.0.1", ok));
    // (as CalendarHttpPlugin.java: it says when a redirect came from the home network, and with publicOnly doesn't go there)
    const ips = { "public.test": "93.184.216.34", "nas.test": "192.168.1.5" };
    const atHome = (u) => { const h = new URL(u).hostname; return net.privateIp(ips[h] ?? h); };
    globalThis.Capacitor = { Plugins: { CalendarHttp: { request: async (o) => {
      if (o.publicOnly && atHome(o.url)) throw new Error("blocked");
      const at = new URL(o.url), home = atHome(o.url);
      if (ips[at.hostname]) at.hostname = "127.0.0.1";
      o = { ...o, url: at.href };
      const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.body ?? undefined, redirect: "manual" });
      return { status: r.status, url: o.url, headers: Object.fromEntries(r.headers), body: await r.text(), ...(r.status === 302 ? { home } : {}) };
    } } } };
    try {
      const base = `http://127.0.0.1:${one.address().port}`;
      const talk = async (n) => {
        asked.length = 0;
        const say = (r) => (r.failed ? r : { status: r.status, url: r.url, type: r.headers["content-type"] ?? null, body: r.body.toString("utf8") });
        const opts = { headers: { "x-always": "yes" }, keys: { authorization: "Bearer k" }, time: 5000 }, g = n.guard({});
        const said = [];
        for (const ask of [n.safeFetch, g.request]) {
          said.push(say(await tell(() => ask(base + "/a", opts))), say(await tell(() => ask(base + "/on", opts))), say(await tell(() => ask(base + "/on", { ...opts, hops: 0 }))));
          said.push(say(await tell(() => ask(base + "/p", { ...opts, method: "PUT", body: "sént" }))), say(await tell(() => ask("file:///etc/hosts", opts))));
        }
        said.push(await tell(() => g.get(base + "/a", opts.keys)), await tell(() => g.get(base + "/no", {})));
        return { said, asked: [...asked] };
      };
      if (mode === "android") {
        const real = await talk(net);
        assert.equal(real.asked.length, 12); // (each address was really asked)
        assert.deepEqual(await talk(net2), real);
        // a redirect to a home address: followed from another home address, never from a public one
        const real1 = http.request;
        http.request = (u, o, cb) => real1(u, { ...o, agent: false, lookup: (h, oo, done) => o.lookup(h, oo, (e) => (e ? done(e) : oo.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4))) }, cb);
        try {
          const lookup = (h, o, cb) => cb(null, [{ address: ips[h] ?? h, family: 4 }]);
          for (const [host, want] of [["public.test", { failed: true, blocked: true, status: null }], ["nas.test", 200]]) for (const n of [net, net2]) {
            asked.length = 0;
            const r = await tell(() => n.guard({ dockerHost: "", lookup }).request(`http://${host}:${one.address().port}/on`));
            assert.deepEqual(r.failed ? r : r.status, want, host);
            assert.equal(asked.length, want === 200 ? 2 : 1, "nor asked");
          }
        } finally { http.request = real1; }
      } else {
        // the demo asks nothing: it refuses as a failed request does, and its pretend server shows a trusted certificate
        const { said, asked } = await talk(net2);
        assert.ok(said.every((r) => r.failed && r.status === 502)); assert.deepEqual(asked, []);
        const r = await net2.guard({}).request("https://demo.invalid/", { peer: true, noBody: true });
        assert.deepEqual([r.status, typeof r.headers, r.cert.trusted, typeof r.cert.name], [207, "object", true, "string"]);
      }
    } finally { delete globalThis.Capacitor; for (const s of [one, other]) { s.closeAllConnections(); s.close(); } }

    // passwords: sealed and opened again; one from elsewhere stays as it is, and is locked
    const [secrets, secrets2] = await both("secrets.js"), sub = (n) => { const d = path.join(dir, `${mode}-${n}`); fs.mkdirSync(d); return d; };
    const box = (b, foreign) => {
      const s = b.seal("pa\"ss é");
      return [b.open(s), b.seal(s) === s, b.locked(b.open(s)), b.seal(""), b.seal(null), b.open("as typed"), b.locked("as typed"), b.locked(null),
        ...(foreign ? [b.open(foreign) === foreign, b.seal(foreign) === foreign, b.locked(b.open(foreign))] : [])];
    };
    const foreign = { android: "ks1:AAAA" }[mode], warn = console.warn; // (the demo keeps no passwords)
    console.warn = () => {};
    try { assert.deepEqual(box(secrets2.secretBox(sub("a")), foreign), box(secrets.secretBox(sub("b")), foreign && secrets.secretBox(sub("c")).seal("x"))); } finally { console.warn = warn; }

    // calendar servers found: a list of the same kind of thing, empty for a kind or containers there are none of
    const [services, services2] = await both("services.js");
    const kindOf = (x) => (Array.isArray(x) ? x.map(kindOf) : typeof x === "object" && x ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, kindOf(v)])) : typeof x);
    const box1 = { Names: ["/radicale"], Image: "tomsquest/docker-radicale", State: "running", Ports: [{ PrivatePort: 5232, PublicPort: 5232 }], Labels: {}, NetworkSettings: { Networks: { n: { IPAddress: "172.18.0.2" } } } };
    const found = services.findServices([box1], "caldav", "");
    assert.equal(found.length, 1);
    for (const s of services2.findServices([box1], "caldav", "")) assert.deepEqual({ ...kindOf(s), addresses: ["string"] }, { ...kindOf(found[0]), addresses: ["string"] });
    assert.deepEqual(services2.findServices([], "nothing", ""), services.findServices([], "nothing", ""));
    assert.equal(services2.KINDS.caldav.find((k) => k.product === "x"), undefined);

    // push: none in either, said with a word the server's code knows, and no address is taken
    const [push, push2] = await both("webpush.js"), endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    assert.equal(typeof push2.loadKeys(sub("k")).pub.toString("base64url"), "string");
    assert.equal(typeof push2.endpointOk(endpoint), typeof push.endpointOk(endpoint));
    const keys = push.loadKeys(sub("p")), ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
    const to = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } };
    const words = await Promise.all([201, 410, 500].map((status) => push.sendPush(async () => ({ status, headers: {}, body: Buffer.alloc(0) }), keys, to, { id: "x" }, { subject: "https://example.com" })));
    const word = await push2.sendPush(async () => ({ status: 201 }), push2.loadKeys(), to, { id: "x" }, { subject: "https://example.com" });
    assert.ok(words.includes(word) && word !== "ok", `${word} is one of ${words}`);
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
