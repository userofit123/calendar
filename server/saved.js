// The files Calendar keeps its settings in (accounts, devices, reminders...), read and written one way:
// - Written whole: to a new file first, synced to the disk, then renamed over the old one. A full disk or a power cut
//   leaves the file as it was, never half of the new one.
// - A copy of what was last saved well stays beside it (users.json.copy). A file that is damaged or missing is put back
//   from it. The copy is as new as the file, so an old password or a sign-in that ended never comes back with it.
// - A damaged file is set aside (users.json.broken-<time>), never deleted. One that can't be read at all (no
//   permission, a disk error) and has no good copy stays where it is, and nothing is saved over it.
import fs from "node:fs";
import { complain } from "./log.js";

export function writeWhole(file, data) {
  const tmp = file + ".tmp";
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw Object.assign(e, { notSaved: true });
  }
}

// ok: whether what was read is what this file should hold. text: kept as plain text, not JSON.
// keep: a damaged file without a good copy also stays where it is, for a person to decide; help: what they can do.
export function savedFile(file, { ok, text = false, keep = false, help = "" }) {
  const name = file.split(/[\\/]/).pop(), copy = file + ".copy";
  let trouble = null; // why nothing may be saved over it
  let damaged = false; // a damaged file is still in its place: it is set aside before anything is saved
  let behind = false; // the last save failed: what is in memory is newer

  // { raw, value } when it's good, { wrong } when it isn't, {} when there is none.
  function look(p) {
    let raw;
    try { raw = fs.readFileSync(p, "utf8"); } catch (e) { return e.code === "ENOENT" ? {} : { wrong: `can't be read (${e.code ?? e.message})`, unreadable: true }; }
    try { const value = text ? raw.trim() : JSON.parse(raw); if (ok(value)) return { raw, value }; } catch {}
    return { wrong: raw.trim() ? "is damaged" : "is empty" };
  }
  const aside = (p) => { if (fs.existsSync(p)) fs.renameSync(p, `${p}.broken-${Date.now()}`); };
  function keepCopy(raw) {
    try { writeWhole(copy, raw); }
    catch (e) {
      complain("copy:" + file, `Calendar: couldn't keep a copy of ${name}: ${e.message}`);
      try { fs.rmSync(copy, { force: true }); } catch {} // (an older one could bring back what has since been changed)
    }
  }

  // What was saved, or undefined when nothing was (or when none of it can be used: `trouble` says so).
  function read() {
    trouble = null; damaged = false;
    const main = look(file), other = look(copy);
    if (main.raw !== undefined) { if (other.raw !== main.raw) keepCopy(main.raw); return main.value; }
    if (!main.wrong && !other.wrong && other.raw === undefined) return undefined;
    const wrong = main.wrong ?? "is missing";
    if (other.raw === undefined && (keep || main.unreadable || other.unreadable)) {
      trouble = wrong;
      complain("read:" + file, `Calendar: ${name} ${wrong} and there is no good copy of it. Nothing is saved over it. ${help || "Put it right (or remove it) and start Calendar again."}`);
      return undefined;
    }
    try {
      damaged = !!main.wrong;
      aside(file); damaged = false;
      if (other.raw !== undefined) writeWhole(file, other.raw); else aside(copy);
    } catch (e) { complain("aside:" + file, `Calendar: couldn't put ${name} right: ${e.message}`); }
    complain("read:" + file, `Calendar: ${name} ${wrong}. ${other.raw !== undefined ? "The copy of it is used" : "There is no good copy, so it starts empty"}${main.wrong ? "; the damaged one is kept beside it as " + name + ".broken-..." : ""}.`);
    return other.value;
  }
  function write(value) {
    behind = true;
    if (trouble) throw Object.assign(new Error(`${name} ${trouble}, so nothing is saved over it`), { notSaved: true });
    if (damaged) { aside(file); damaged = false; }
    const raw = text ? value : JSON.stringify(value);
    writeWhole(file, raw);
    behind = false;
    keepCopy(raw);
  }
  return {
    read, write,
    // For what Calendar notes by itself (when a device was last used): a failed save is only said in the log.
    tryWrite(value) {
      try { write(value); return true; }
      catch (e) { complain("save:" + file, `Calendar: couldn't save ${name}: ${e.message}`); return false; }
    },
    setAside() { aside(file); aside(copy); trouble = null; damaged = false; },
    get trouble() { return trouble; },
    get behind() { return behind; },
  };
}
export const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
