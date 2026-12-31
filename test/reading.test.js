import { test } from "node:test";
import assert from "node:assert/strict";
import { whileReading } from "../src/lib/reading.js";

const ev = (src, uid, at, title = uid, rid) => ({ src, uid, at, title, rid });
const says = (l) => l.map((e) => `${e.src} ${e.title} ${e.at}`);

test("an event moved here shows once, where it was moved to, while its calendar is still being read", () => {
  const old = [ev("home", "dentist", 14), ev("work", "call", 15)], shown = [ev("home", "dentist", 16), ev("work", "call", 15)];
  assert.deepEqual(says(whileReading(old, shown, new Set(["home"]))), ["work call 15", "home dentist 16"]);
  // once it is read, what the calendar says counts
  assert.deepEqual(says(whileReading([ev("home", "dentist", 17)], shown, new Set())), ["home dentist 17"]);
});

test("of a repeating event only the time that was moved stays, and events not on screen yet are added", () => {
  const got = [1, 2, 3].map((d) => ev("home", "run", d, "run", `r${d}`));
  assert.deepEqual(says(whileReading(got, [ev("home", "run", 1, "run", "r1"), ev("home", "run", 5, "run", "r2")], new Set(["home"]))), ["home run 1", "home run 3", "home run 5"]);
});

test("events without a name of their own are told apart by time and title", () => {
  const a = ev("link", undefined, 1, "A"), b = ev("link", undefined, 2, "A");
  assert.deepEqual(whileReading([a, b], [{ ...a }], new Set(["link"])).length, 2);
});
