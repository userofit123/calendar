// The files Calendar saves are for its own account on the machine only: accounts, calendars, uploaded files, photos.
// They are saved that way (saved.js); this puts right the ones an earlier version saved for everyone to read.
// Only Calendar's own files, by their names: the data folder may hold a person's other things too.
import fs from "node:fs";
import path from "node:path";
import { complain } from "./log.js";

const FOLDERS = ["calendar-feeds", "wallpapers"];
const OWN = /\.(json|key)(\.copy|\.tmp|\.broken-\d+)*$/;

export function makePrivate(dir) {
  const set = (p, mode, isDir) => {
    try {
      const s = fs.lstatSync(p); // (never through a link to somewhere else)
      if ((isDir ? s.isDirectory() : s.isFile()) && s.mode & 0o077) fs.chmodSync(p, mode);
    } catch (e) { if (e.code !== "ENOENT") complain("private:" + dir, `Calendar: couldn't make its saved files private (${e.code ?? e.message}). They work as before.`); }
  };
  const names = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  for (const f of names(dir)) if (OWN.test(f)) set(path.join(dir, f), 0o600, false);
  for (const d of FOLDERS) {
    const p = path.join(dir, d);
    set(p, 0o700, true);
    try { if (!fs.lstatSync(p).isDirectory()) continue; } catch { continue; }
    for (const f of names(p)) set(path.join(p, f), 0o600, false);
  }
}
