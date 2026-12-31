// The server's files, kept in this browser (localStorage) instead of on a disk.
import { keptJson, keep } from "../../lib/storage.js";

const KEY = "calendar-demo:files";
const files = keptJson(KEY, {});
const save = () => keep(KEY, JSON.stringify(files));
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
