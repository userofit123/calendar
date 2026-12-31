import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { encrypt, endpointOk, loadKeys, vapidHeader } from "../server/webpush.js";
import { createAuth } from "../server/auth.js";
import { createReminders, firesOf } from "../server/reminders.js";
import { parseIcs, upcoming } from "../server/ics.js";
import { newEvent, changeEvent } from "../server/icsEdit.js";
import { eventInput } from "../server/eventInput.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cal-rem-"));
const b64u = (b) => Buffer.from(b).toString("base64url");

// What a browser does with a message: its own key pair and secret, then decrypting (RFC 8291).
function browser() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { sub: { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } }, ecdh, auth };
}
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
function decrypt(buf, b) {
  const salt = buf.subarray(0, 16), idlen = buf[20], asPublic = buf.subarray(21, 21 + idlen), text = buf.subarray(21 + idlen);
  const shared = b.ecdh.computeSecret(asPublic);
  const ikm = hmac(hmac(b.auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), b.ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(text.subarray(text.length - 16));
  const out = Buffer.concat([d.update(text.subarray(0, text.length - 16)), d.final()]);
  assert.equal(out[out.length - 1], 2); // the last record's mark
  return out.subarray(0, -1).toString();
}

test("web push: a message is encrypted so only that browser reads it, and signed by this server", () => {
  const b = browser();
  const msg = JSON.stringify({ title: "Dentist", body: "10:00" });
  assert.equal(decrypt(encrypt(msg, b.sub), b), msg);
  const keys = loadKeys(tmp());
  const h = vapidHeader(keys, b.sub.endpoint, "https://example.com/app", 1_800_000_000_000);
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h);
  const [head, body, sig] = jwt.split(".");
  assert.equal(JSON.parse(Buffer.from(body, "base64url")).aud, "https://fcm.googleapis.com");
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(Buffer.from(k, "base64url").subarray(1, 33)), y: b64u(Buffer.from(k, "base64url").subarray(33)) }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
});

test("web push: only the browsers' own push services are sent to", () => {
  assert.ok(endpointOk("https://fcm.googleapis.com/fcm/send/x"));
  assert.ok(endpointOk("https://updates.push.services.mozilla.com/wpush/v2/x"));
  assert.ok(endpointOk("https://web.push.apple.com/x"));
  assert.ok(endpointOk("https://wns2-db5p.notify.windows.com/w/?token=x"));
  for (const bad of ["http://fcm.googleapis.com/x", "https://example.com/x", "https://fcm.googleapis.com.evil.example/x", "https://u:p@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://192.0.2.2/x"])
    assert.equal(endpointOk(bad), false, bad);
});

test("reminders: an event's own come from its calendar, the usual ones fill in, and 'none' is kept", () => {
  const at = Date.UTC(2027, 0, 5, 9);
  const own = newEvent("a@x", eventInput({ title: "Own", at, end: at + 3600e3, alarms: [30, 1440] }));
  const none = newEvent("b@x", eventInput({ title: "None", at, end: at + 3600e3, alarms: [] }));
  const plain = newEvent("c@x", eventInput({ title: "Plain", at, end: at + 3600e3 }));
  const day = newEvent("d@x", eventInput({ title: "Day", allDay: true, day: "2027-01-05", endDay: "2027-01-06" }));
  const s = { timed: [10], allDay: [900] };
  const list = (t) => upcoming(parseIcs(t).events, at - 9e8, at + 9e8).map((e) => ({ ...e, uid: "x", src: "s" }));
  assert.deepEqual(firesOf(list(own)[0], s).map((f) => f.at), [at - 30 * 60e3, at - 1440 * 60e3]);
  assert.deepEqual(firesOf(list(none)[0], s), []);
  assert.deepEqual(firesOf(list(plain)[0], s).map((f) => f.at), [at - 10 * 60e3]);
  // a whole day's: the day before at 9:00 on the person's clock
  assert.deepEqual(firesOf(list(day)[0], s, "UTC").map((f) => new Date(f.at).toISOString()), ["2027-01-04T09:00:00.000Z"]);
  // changing the name leaves the reminders as they are
  const again = changeEvent(own, { e: eventInput({ title: "Renamed", at, end: at + 3600e3 }), scope: "all" }).text;
  assert.deepEqual(list(again)[0].alarms, [30, 1440]);
  // back to the usual ones: its own are taken away, and "none" too
  const usualAgain = changeEvent(own, { e: eventInput({ title: "Own", at, end: at + 3600e3, alarms: null }), scope: "all" }).text;
  assert.equal(list(usualAgain)[0].alarms, undefined);
  assert.doesNotMatch(changeEvent(none, { e: eventInput({ title: "None", at, end: at + 3600e3, alarms: null }), scope: "all" }).text, /VALARM/);
  // its own colour, link and time zone
  const zoned = newEvent("z@x", eventInput({ title: "Call", at, end: at + 3600e3, color: "orchid", url: "https://example.com/m", zone: "America/New_York" }));
  const z = list(zoned)[0];
  assert.equal(z.ownColor, "orchid"); assert.equal(z.url, "https://example.com/m"); assert.equal(z.zone, "America/New_York"); assert.equal(z.at, at);
});

test("reminders: another app's reminder (before the end, at a set time) and an event's link, colour and guests are read", () => {
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:e@x", "DTSTART:20270105T090000Z", "DTEND:20270105T100000Z", "SUMMARY:Talk",
    "URL:https://example.com/talk", "COLOR:url(https://tracker.example/x)", "ORGANIZER;CN=Sam:mailto:sam@example.com",
    "ATTENDEE;CN=Ann;PARTSTAT=ACCEPTED:mailto:ann@example.com",
    "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER;RELATED=END:-PT15M", "END:VALARM",
    "BEGIN:VALARM", "ACTION:AUDIO", "TRIGGER;VALUE=DATE-TIME:20270105T080000Z", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const [e] = upcoming(parseIcs(ics).events, 0, Date.UTC(2028, 0));
  assert.deepEqual(e.alarms, [-45, 60]);
  assert.equal(e.url, "https://example.com/talk");
  assert.equal(e.ownColor, undefined); // not a colour: never used as one
  assert.deepEqual(e.organizer, { email: "sam@example.com", name: "Sam" });
  assert.deepEqual(e.guests, [{ email: "ann@example.com", name: "Ann", status: "accepted" }]);
});

test("reminders: due ones go to the person's browsers once, and a dropped subscription is forgotten", async () => {
  const at = Date.UTC(2027, 0, 5, 9);
  const calendar = { events: async () => ({ events: [{ uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at, alarms: [10] }, { uid: "b", src: "s2", title: "Hidden", at, end: at, rid: at }] }) };
  const sent = [];
  const fetcher = async (url, o) => { sent.push(url); return { status: url.endsWith("gone") ? 410 : 201 }; };
  const r = createReminders(tmp(), { calendar, fetcher, look: 0 });
  const req = (body) => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { user: { id: "me" } });
  const json = (res, code, data) => Object.assign(res, { code, data });
  const b = browser();
  await r["POST /api/reminders/push"](req({ subscription: b.sub }), {}, null, json);
  await r["POST /api/reminders/push"](req({ subscription: { ...b.sub, endpoint: "https://fcm.googleapis.com/fcm/send/gone" } }), {}, null, json);
  const bad = {};
  await r["POST /api/reminders/push"](req({ subscription: { ...b.sub, endpoint: "https://evil.example/x" } }), bad, null, json);
  assert.equal(bad.code, 400);
  await r["PUT /api/reminders/settings"](req({ off: ["s2"] }), {}, null, json);
  await r.tick(at - 10 * 60e3 - 30e3); // not yet
  assert.equal(sent.length, 0);
  await r.tick(at - 10 * 60e3 + 5e3);
  assert.deepEqual(sent.sort(), ["https://fcm.googleapis.com/fcm/send/abc", "https://fcm.googleapis.com/fcm/send/gone"]);
  await r.tick(at - 10 * 60e3 + 65e3); // already sent: not again; the gone one isn't asked again
  assert.equal(sent.length, 2);
  await r["POST /api/reminders/test"](req({}), {}, null, json);
  assert.equal(sent.filter((u) => u.endsWith("gone")).length, 1);
});

test("web push: every kind the server sends is shown by the browser part", async () => {
  const at = Date.UTC(2027, 0, 5, 9), b = browser(), sent = [];
  const calendar = { events: async () => ({ events: [{ uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at }] }) };
  const r = createReminders(tmp(), { calendar, look: 86400e3, fetcher: async (_, o) => { sent.push(decrypt(o.body, b)); return { status: 201 }; } });
  const post = (key, body) => new Promise((ok) => r[key](Object.assign(Readable.from([JSON.stringify(body)]), { headers: {}, user: { id: "me" } }), {}, new URL("http://x/"), (_, code, data) => ok(data)));
  await post("PUT /api/reminders/settings", { tz: "UTC" });
  await post("POST /api/reminders/push", { subscription: b.sub });
  await post("POST /api/reminders/test", {});
  // one look at each: the summary at 8:00, the reminder at 8:50
  await r.tick(at - 60 * 60_000 - 60_000); await r.tick(at - 60 * 60_000); await r.tick(at - 10 * 60_000);
  r.stop();
  assert.deepEqual(sent.map((x) => JSON.parse(x).kind), ["test", "summary", "reminder"]);
  const on = {}, shown = [];
  vm.runInNewContext(fs.readFileSync(new URL("../public/sw-push.js", import.meta.url), "utf8"), {
    self: { addEventListener: (k, f) => (on[k] = f), registration: { showNotification: async (title) => shown.push(title) } } });
  for (const x of sent) on.push({ data: { json: () => JSON.parse(x) }, waitUntil() {} });
  assert.deepEqual(shown, ["Calendar", "Today: 1 thing", "Dentist"]);
});

test("web push: what earlier versions kept for signed-out devices goes, signed-in ones stay", async () => {
  const d = tmp(), now = Date.now(), sha = (c) => c.repeat(64);
  const sub = (n, more) => ({ endpoint: "https://fcm.googleapis.com/fcm/send/" + n, keys: { p256dh: "x", auth: "y" }, ...more });
  const write = (n, v) => fs.writeFileSync(path.join(d, n), JSON.stringify(v));
  write("users.json", [{ id: "me", name: "owner", hash: "00", salt: "00", admin: true }]);
  write("sessions.json", { [sha("a")]: { user: "me", at: now, dev: "phone-1234" }, [sha("b")]: { user: "me", at: now } });
  write("reminders.json", { users: { me: { settings: {}, subs: [sub("in", { dev: "phone-1234" }), sub("out", { dev: "laptop-5678" }), sub("before-ids"), sub("ended", { dev: "phone-1234", session: sha("c") })] } } });
  const calendar = { events: async () => ({ events: [] }) };
  const auth = createAuth(d, { mode: "on", say: () => {} });
  const r = createReminders(d, { calendar, look: 0, signedIn: auth.signedIn });
  const left = () => JSON.parse(fs.readFileSync(path.join(d, "reminders.json"), "utf8")).users.me.subs.map((x) => x.endpoint.split("/").pop());
  await r.tick();
  assert.deepEqual(left(), ["in", "before-ids"]);
  // with sign-in off, or a login service, there are no sign-ins to go by: nothing is dropped
  const off = createReminders(d, { calendar, look: 0, signedIn: createAuth(d, { mode: "off" }).signedIn });
  await off.tick();
  assert.deepEqual(left(), ["in", "before-ids"]);
  // the last sign-in without a device's id ends: so does the notification kept without one
  auth.onEnd((u, e) => r.tidy(u, e));
  auth.endSessions("me", (s) => !s.dev);
  assert.deepEqual(left(), ["in"]);
});

// Reminders sent for one event at 9:00 with a reminder 10 minutes before, a look every minute; what each minute's push
// service or calendar does is the test's.
async function minutes({ from = -1, to = 20, dir = tmp(), push = () => 201, look = () => ({}), restart = null }) {
  const at = Date.UTC(2027, 0, 5, 9), due = at - 10 * 60e3, sent = [], tried = [];
  let m = from;
  const event = { uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at, alarms: [10] };
  const calendar = { events: async () => ({ events: [event], failed: [], pending: [], ...look(m) }) };
  const fetcher = async () => { tried.push(m); const status = push(m); if (!status) throw new Error("unreachable"); if (status === 201) sent.push(m); return { status }; };
  const make = () => createReminders(dir, { calendar, fetcher, look: 0 });
  let r = make();
  const req = (body) => Object.assign(Readable.from([JSON.stringify(body)]), { headers: {}, user: { id: "me" } });
  await r["PUT /api/reminders/settings"](req({ daily: { on: false, at: 480 } }), {}, null, () => {});
  const subscribe = () => r["POST /api/reminders/push"](req({ subscription: browser().sub }), {}, null, () => {});
  await subscribe();
  await r.tick(due + (from - 1) * 60e3);
  const was = console.error; console.error = () => {};
  try { for (; m <= to; m++) { if (m === restart) { r = make(); await subscribe(); } await r.tick(due + m * 60e3); } } finally { console.error = was; }
  return { sent, tried };
}
test("reminders: one that couldn't be sent, or worked out, is tried again and comes once", async () => {
  assert.deepEqual((await minutes({})).sent, [0]);
  assert.deepEqual((await minutes({ push: (m) => (m < 3 ? 503 : 201) })).sent, [3], "the push service was down");
  assert.deepEqual((await minutes({ push: (m) => (m < 3 ? 0 : 201), restart: 2 })).sent, [3], "no internet, and a restart");
  assert.deepEqual((await minutes({ restart: 1 })).sent, [0], "a restart right after");
  assert.deepEqual((await minutes({ look: (m) => (m < 4 ? { events: [], failed: [{ id: "s1", error: "unreachable" }] } : {}) })).sent, [4], "the calendar couldn't be read");
  assert.deepEqual((await minutes({ look: (m) => (m < 4 ? { events: [], pending: ["s1"] } : {}) })).sent, [4], "it was still being read");
  assert.deepEqual((await minutes({ look: (m) => (m < 4 ? { failed: [{ id: "s1", error: "timeout", stale: true }] } : {}) })).sent, [0], "what was read before is used");
  assert.deepEqual((await minutes({ look: (m) => { if (m < 4) throw new Error("no"); return {}; } })).sent, [4]);
  const never = await minutes({ push: () => 503, to: 40 });
  assert.equal(never.sent.length, 0);
  assert.equal(never.tried.at(-1), 14, "given up at 15 minutes late");
  // an event that is only made after its reminder's time isn't reminded of late
  assert.deepEqual((await minutes({ look: (m) => (m < 4 ? { events: [] } : {}) })).sent, []);
});

test("reminders: up to 4 weeks before, looked for that far ahead", async () => {
  const at = Date.UTC(2027, 1, 20, 9), day = 86400e3, e = { uid: "a", src: "s1", title: "Trip", at, end: at + 3600e3, rid: at, alarms: [14 * 1440, 28 * 1440, 29 * 1440] };
  const calendar = { events: async (u, from, to) => ({ events: e.at < to && e.end > from ? [e] : [] }) };
  const r = createReminders(tmp(), { calendar, look: 0 });
  for (const [days, n] of [[14, 1], [28, 1], [29, 0]]) assert.equal((await r.due("me", at - days * day - 60e3, at - days * day)).length, n, days + " days");
});

test("reminders: a whole day's come at their clock time also when the clocks change", async () => {
  const tz = "America/New_York", s = { timed: [], allDay: [-540, 900] };
  const clock = (ms) => new Date(ms).toLocaleString("sv", { timeZone: tz }).slice(0, 16);
  for (const [day, before] of [["2027-03-14", "2027-03-13"], ["2027-07-01", "2027-06-30"], ["2027-11-07", "2027-11-06"], ["2027-03-15", "2027-03-14"]])
    assert.deepEqual(firesOf({ src: "s", uid: "x", allDay: true, day }, s, tz).map((f) => clock(f.at)), [`${day} 09:00`, `${before} 09:00`]);
  const events = ["2027-03-14", "2027-11-07"].map((day) => ({ uid: day, src: "s", title: "On", allDay: true, day, endDay: day.slice(0, 8) + String(Number(day.slice(8)) + 1).padStart(2, "0"), at: Date.parse(day), alarms: [] }));
  const r = createReminders(tmp(), { calendar: { events: async () => ({ events }) }, look: 0 });
  await r["PUT /api/reminders/settings"](Object.assign(Readable.from([JSON.stringify({ tz })]), { headers: {}, user: { id: "me" } }), {}, null, () => {});
  for (const { day } of events) assert.deepEqual((await r.due("me", Date.parse(day), Date.parse(day) + 86400e3)).map((x) => clock(x.at)), [`${day} 08:00`]);
});

test("reminders: Calendar opened during the minute's look: the reminder still comes, once", async () => {
  const at = Date.UTC(2027, 0, 5, 9), due = at - 10 * 60e3, sent = [], b = browser();
  let r, during = null;
  const calendar = { events: async () => { await during?.(); return { events: [{ uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at, alarms: [10] }] }; } };
  r = createReminders(tmp(), { calendar, look: 0, fetcher: async (url) => { sent.push(url); return { status: 201 }; } });
  // (what the page does at every start)
  const subscribe = () => r["POST /api/reminders/push"](Object.assign(Readable.from([JSON.stringify({ subscription: b.sub })]), { headers: {}, user: { id: "me" } }), {}, null, () => {});
  await subscribe();
  await r.tick(due - 30e3);
  during = subscribe;
  await r.tick(due + 5e3);
  assert.equal(sent.length, 1);
  during = null;
  await r.tick(due + 65e3);
  assert.equal(sent.length, 1);
});

// Waits for something, for 3 seconds at most: a test that waited on would stall the whole run.
const until = async (fn, what) => { for (let i = 0; i < 600; i++) { if (fn()) return; await new Promise((ok) => setTimeout(ok, 5)); } assert.fail(what); };

test("reminders: stopping waits for the look that is running, so what was sent is noted", { timeout: 5000 }, async () => {
  const at = Date.UTC(2027, 0, 5, 9), due = at - 10 * 60e3, dir = tmp();
  const events = [{ uid: "a", src: "s1", title: "Dentist", at, end: at + 3600e3, rid: at, alarms: [10] }];
  let accept = null, stopped = false;
  const r = createReminders(dir, { calendar: { events: async () => ({ events }) }, fetcher: () => new Promise((ok) => (accept = ok)), look: 0 });
  await r["POST /api/reminders/push"](Object.assign(Readable.from([JSON.stringify({ subscription: browser().sub })]), { headers: {}, user: { id: "me" } }), {}, null, () => {});
  await r.tick(due - 30e3);
  const look = r.tick(due + 5e3);
  await until(() => accept, "the reminder is being sent");
  const stopping = r.stop().then(() => (stopped = true));
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(stopped, false, "not while the push service hasn't answered");
  accept({ status: 201 });
  await stopping;
  const [sub] = JSON.parse(fs.readFileSync(path.join(dir, "reminders.json"), "utf8")).users.me.subs;
  assert.deepEqual([Object.keys(sub.sent).length, Object.keys(sub.wait).length], [1, 0]);
  await look;
  await r.stop(); // nothing running
});

test("reminders: a push service that doesn't answer holds up no other device", { timeout: 5000 }, async () => {
  const at = Date.UTC(2027, 0, 5, 9), due = at - 10 * 60e3, got = { hangs: [], works: [] }, giveUp = [];
  const events = Array.from({ length: 12 }, (_, i) => ({ uid: "e" + i, src: "s1", title: "Event " + i, at, end: at + 3600e3, rid: at, alarms: [10] }));
  const fetcher = (url, o) => {
    const name = url.split("/").pop();
    got[name].push(o.headers.topic);
    // the one that hangs, until it is given up on; the other refuses one message
    if (name === "hangs") return new Promise((_, no) => giveUp.push(() => no(new Error("didn't answer in time"))));
    return Promise.resolve({ status: got.works.length === 3 ? 503 : 201 });
  };
  const r = createReminders(tmp(), { calendar: { events: async () => ({ events }) }, fetcher, look: 0 });
  for (const name of ["hangs", "works"]) // two devices, the one that hangs first
    await r["POST /api/reminders/push"](Object.assign(Readable.from([JSON.stringify({ subscription: { ...browser().sub, endpoint: "https://fcm.googleapis.com/fcm/send/" + name } })]), { headers: { "x-calendar-device": `device-${name}-1` }, user: { id: "me" } }), {}, null, () => {});
  await r.tick(due - 30e3);
  const was = console.error; console.error = () => {};
  try {
    const look = r.tick(due + 5e3);
    await until(() => got.works.length === 12 && giveUp.length === 12, "one that hangs holds up the others");
    assert.equal(new Set(got.works).size, 12, "all of them, while the other still hangs");
    for (const stop of giveUp.splice(0)) stop();
    await look;
    const next = r.tick(due + 65e3);
    await until(() => giveUp.length === 12, "the next look tries the one that hangs again");
    for (const stop of giveUp.splice(0)) stop();
    await next;
  } finally { console.error = was; }
  assert.equal(got.works.length, 13, "only the refused one again");
  assert.equal(got.works[12], got.works[2]);
});
