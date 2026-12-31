import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createCalendar } from "../server/calendar.js";
import { secretBox } from "../server/secrets.js";
import { parseIcs, upcoming } from "../server/ics.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-kept-"));
const ask = (cal, key, body, query = "") => new Promise((ok, no) => {
  const req = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { headers: {}, user: { id: "me" }, on: Readable.prototype.on });
  Promise.resolve(cal[key](req, {}, new URL("http://x/" + query), (_, code, data) => ok({ code, data }))).catch(no);
});
const quietly = async (fn) => { const was = [console.error, console.warn]; console.error = console.warn = () => {}; try { return await fn(); } finally { [console.error, console.warn] = was; } };

test("a damaged list of calendars comes back from its copy", async () => {
  const d = tmp(), f = path.join(d, "calendar.json");
  await ask(createCalendar(d), "POST /api/calendar/sources", { kind: "feed", name: "Bills" });
  fs.truncateSync(f, 30);
  const { data } = await quietly(() => ask(createCalendar(d), "GET /api/calendar/sources"));
  assert.deepEqual(data.sources.map((s) => s.name), ["Bills"]);
});

test("without the secret key a calendar says so, its password is never sent, and it works again with the key", async () => {
  const d = tmp(), f = path.join(d, "calendar.json"), was = process.env.CALENDAR_SECRET_KEY, asked = [];
  const at = Date.UTC(2027, 0, 5);
  try {
    process.env.CALENDAR_SECRET_KEY = "cd".repeat(32);
    const pass = secretBox(d).seal("secret"), key = secretBox(d).seal("task-key");
    fs.writeFileSync(f, JSON.stringify({ holidaysChosen: true, sources: [
      { id: "a", kind: "dav", name: "Mine", color: 1, url: "http://127.0.0.1:9/c/", dav: { address: "http://127.0.0.1:9/", user: "u", pass } },
      { id: "b", kind: "focus", name: "Tasks", color: 2, url: "http://127.0.0.1:9", key }] }));
    delete process.env.CALENDAR_SECRET_KEY;
    const cal = createCalendar(d, { request: async (u) => { asked.push(u); throw new Error("no"); } });
    await quietly(async () => {
      const r = await cal.events("me", at, at + 86400e3);
      assert.deepEqual(r.failed.map((x) => [x.id, x.error]).sort(), [["a", "locked"], ["b", "locked"]]);
      assert.equal((await ask(cal, "PATCH /api/calendar/sources", { color: 5 }, "?id=a")).code, 200);
      const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:n", "DTSTART:20270105T090000Z", "SUMMARY:N", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
      assert.deepEqual(await ask(cal, "POST /api/calendar/import", { src: "a", ics }), { code: 422, data: { error: "locked" } });
    });
    assert.deepEqual(asked, []);
    const kept = JSON.parse(fs.readFileSync(f, "utf8")).sources;
    assert.equal(kept[0].color, 5); assert.equal(kept[0].dav.pass, pass); assert.equal(kept[1].key, key);
  } finally { if (was === undefined) delete process.env.CALENDAR_SECRET_KEY; else process.env.CALENDAR_SECRET_KEY = was; }
});

test("a reminder at one exact moment belongs to one time of a series", () => {
  const read = (trigger, rule = "RRULE:FREQ=DAILY;COUNT=5") => upcoming(parseIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "DTSTART:20270105T090000Z", "DTEND:20270105T100000Z", rule,
    "BEGIN:VALARM", "ACTION:DISPLAY", trigger, "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n")).events, Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1)).map((e) => e.alarms);
  assert.deepEqual(read("TRIGGER;VALUE=DATE-TIME:20270104T080000Z"), [[1500], [], [], [], []]);
  assert.deepEqual(read("TRIGGER;VALUE=DATE-TIME:20270106T083000Z"), [[], [30], [], [], []]);
  assert.deepEqual(read("TRIGGER:-PT15M"), [[15], [15], [15], [15], [15]]);
  assert.deepEqual(read("TRIGGER;VALUE=DATE-TIME:20270105T093000Z", "SUMMARY:x"), [[-30]]);
});
