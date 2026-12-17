// Whole calendar files: one calendar's events written out as one .ics file (export, backup), and a file from another
// app taken apart into events to put in a calendar (import), each with the time zones it names.
import crypto from "node:crypto";
import { lines } from "./ics.js";

const fold = (l) => { const out = []; let s = l; while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; out.push(s.slice(0, n)); s = " " + s.slice(n); } out.push(s); return out.join("\r\n"); };
const wrap = (body, name) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", "CALSCALE:GREGORIAN",
  ...(name ? [`X-WR-CALNAME:${String(name).replace(/[\r\n]+/g, " ").replace(/[\;,]/g, (c) => "\\" + c)}`] : []), ...body, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";

// The parts of one or more calendar files: each time zone (by its TZID, once) and each event (by its UID; a series
// and its changed times share one), in the order they came.
export function partsOf(texts) {
  const zones = new Map(), events = new Map();
  for (const text of [].concat(texts)) {
    let block = null, depth = 0, kind = null;
    for (const l of lines(String(text ?? ""))) {
      const up = l.toUpperCase();
      if (!block) {
        if (up === "BEGIN:VEVENT" || up === "BEGIN:VTIMEZONE") { block = [l]; depth = 1; kind = up.slice(6); }
        continue;
      }
      block.push(l);
      if (up.startsWith("BEGIN:")) depth++;
      else if (up.startsWith("END:") && --depth === 0) {
        if (kind === "VTIMEZONE") {
          const id = block.find((x) => /^TZID[:;]/i.test(x))?.replace(/^TZID[^:]*:/i, "");
          if (id && !zones.has(id)) zones.set(id, block);
        } else {
          const uid = block.find((x) => /^UID[:;]/i.test(x))?.replace(/^UID[^:]*:/i, "").trim() || null;
          const key = uid ?? `none-${events.size}`;
          (events.get(key) ?? events.set(key, { uid, blocks: [] }).get(key)).blocks.push(block);
        }
        block = null;
      }
    }
  }
  return { zones, events };
}

// The time zones an event's lines name (TZID=...).
const zonesOf = (blocks, zones) => [...new Set(blocks.flat().flatMap((l) => [...l.matchAll(/;TZID="?([^";:]+)"?/gi)].map((m) => m[1])))]
  .filter((z) => zones.has(z)).flatMap((z) => zones.get(z));

// One file for a calendar: every event in it, with the time zones they name.
export function joinCalendar(texts, name) {
  const { zones, events } = partsOf(texts);
  const all = [...events.values()].flatMap((e) => e.blocks);
  return wrap([...zonesOf(all, zones), ...all.flat()], name);
}

// A file to import: each event (a series with its changed times) as a file of its own, as a CalDAV server keeps them.
// An event without a UID gets one. At most `max`.
export function splitForImport(text, max = 2000) {
  const { zones, events } = partsOf(text);
  const out = [];
  for (const e of events.values()) {
    if (out.length >= max) break;
    let uid = e.uid;
    let blocks = e.blocks;
    if (!uid || uid.length > 200 || /[\r\n]/.test(uid)) {
      uid = `${crypto.randomUUID()}@calendar-app`;
      blocks = blocks.map((b) => [b[0], `UID:${uid}`, ...b.slice(1).filter((l) => !/^UID[:;]/i.test(l))]);
    }
    // METHOD (an invitation's REQUEST) doesn't belong in a calendar's own file
    out.push({ uid, text: wrap([...zonesOf(blocks, zones), ...blocks.flat()]) });
  }
  return { list: out, total: events.size };
}
