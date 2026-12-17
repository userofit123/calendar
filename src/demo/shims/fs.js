// The server's files, kept in this browser (localStorage) instead of on a disk.
const KEY = "calendar-demo:files";
let files = {};
try { files = JSON.parse(localStorage.getItem(KEY) || "{}") ?? {}; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(files)); } catch {} };
const missing = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });

export function readFileSync(p) { if (!(p in files)) throw missing(p); return files[p]; }
export function writeFileSync(p, data) { files[p] = String(data); save(); }
export function renameSync(a, b) { if (!(a in files)) throw missing(a); files[b] = files[a]; delete files[a]; save(); }
export function rmSync(p) { delete files[p]; save(); }
export function existsSync(p) { return p in files; }
export function mkdirSync() {}
export function readdirSync(dir) {
  const pre = dir.replace(/\/+$/, "") + "/";
  return Object.keys(files).filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes("/")).map((k) => k.slice(pre.length));
}
export default { readFileSync, writeFileSync, renameSync, rmSync, existsSync, mkdirSync, readdirSync };
