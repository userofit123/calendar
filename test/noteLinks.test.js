import { test } from "node:test";
import assert from "node:assert/strict";
import { noteParts, callLink, leadsOut } from "../src/lib/noteText.js";

// In the Android app a link to the app's own address would open inside the app: an event's links never lead there.
const OWN = ["https://localhost/x?u=https://other.test/", "https://LOCALHOST/x", "https://localhost:8443/x", "https://name@localhost/x", "https:/x?u=https://other.test/",
  "https:x", "https:\\\\localhost\\x", "https://local\thost/x"];
const inApp = (run) => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "location");
  globalThis.window = { calendarApp: { android: true } };
  Object.defineProperty(globalThis, "location", { value: new URL("https://localhost/"), configurable: true });
  try { run(); } finally { delete globalThis.window; if (had) Object.defineProperty(globalThis, "location", had); else delete globalThis.location; }
};

test("in the Android app, a link in an event's notes to the app's own address is shown as text", () => inApp(() => {
  for (const href of OWN) {
    assert.equal(leadsOut(href), false, href);
    assert.deepEqual(noteParts(`<a href="${href}">Join the video call</a>`), [{ text: "Join the video call" }], href);
  }
  const bare = noteParts("Call: https://localhost/x?u=1 then");
  assert.ok(bare.every((p) => !p.href));
  assert.equal(bare.map((p) => p.text).join(""), "Call: https://localhost/x?u=1 then");
}));

test("in the Android app, every other link stays a link", () => inApp(() => {
  for (const href of ["https://meet.google.com/abc", "http://192.168.1.5:5232/", "https://localhost.example.org/", "mailto:a@example.org", "tel:123"]) {
    assert.equal(leadsOut(href), true, href);
    assert.deepEqual(noteParts(`<a href="${href}">Open</a>`), [{ href, text: "Open" }]);
  }
  assert.equal(callLink(noteParts("https://meet.google.com/abc")), "https://meet.google.com/abc");
}));

test("in a browser and the desktop app, a link to the same address opens in its own tab as before", () => {
  assert.deepEqual(noteParts('<a href="https://localhost/x">Open</a>'), [{ href: "https://localhost/x", text: "Open" }]);
});
