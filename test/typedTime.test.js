import { test } from "node:test";
import assert from "node:assert/strict";
import { readTime } from "../src/lib/typedTime.js";

test("typed times read as the time meant", () => {
  const cases = { "930": "09:30", "9:30": "09:30", "9.30": "09:30", "9h30": "09:30", "9 30": "09:30", "1030": "10:30", "21:30": "21:30",
    "2:30 pm": "14:30", "2:30PM": "14:30", "4.15 p.m.": "16:15", "12 am": "00:00", "12:15 pm": "12:15", "7p": "19:00", "9 h 30": "09:30", "21 h 45": "21:45", "0 h 00": "00:00", "9H30": "09:30", "7H30": "07:30", "9 : 30": "09:30", "9": "09:00", " 8:05 ": "08:05" };
  for (const [s, v] of Object.entries(cases)) assert.equal(readTime(s, "en-US"), v, s);
});

test("a dot or space with one digit after it is not read as a time (reverts)", () => {
  for (const s of ["10.5", "12.5", "2.3", "1.5", "9:5", "12345", "25:00", "9:60", "13 pm", "0 am", "9:30 xm", "9:", "", "abc"]) assert.equal(readTime(s, "en-US"), null, s);
});

test("the morning and afternoon words of other languages, before or after the time", () => {
  assert.equal(readTime("오후 2:30", "ko"), "14:30");
  assert.equal(readTime("오전 12:10", "ko"), "00:10");
  assert.equal(readTime("午後2:30", "ja"), "14:30");
  assert.equal(readTime("午前9:05", "ja"), "09:05");
  assert.equal(readTime("2:30 p. m.", "es"), "14:30");
  assert.equal(readTime("9:30 a. m.", "es"), "09:30");
});

test("what the field shows reads back, in any language and digits", () => {
  for (const locale of ["en-US", "en-GB", "ko", "ja", "es", "ar-EG", "fa", "hi-IN-u-nu-deva", "he", "fr-CA"]) {
    for (const [h, m] of [[0, 0], [9, 30], [12, 15], [21, 45]]) {
      const shown = new Date(2000, 0, 1, h, m).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
      assert.equal(readTime(shown, locale), `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, `${locale} ${shown}`);
    }
  }
});

test("fr-CA, which writes 9 h 30, reads back at every quarter hour", () => {
  for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45]) {
    const shown = new Date(2000, 0, 1, h, m).toLocaleTimeString("fr-CA", { hour: "numeric", minute: "2-digit" });
    assert.equal(readTime(shown, "fr-CA"), `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`, shown);
  }
});
