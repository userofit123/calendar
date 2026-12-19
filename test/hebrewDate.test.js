import { test } from "node:test";
import assert from "node:assert/strict";
import { hebrewDate, hebrewNumber } from "../src/lib/hebrewDate.js";

test("Hebrew numerals", () => {
  assert.equal(hebrewNumber(1), "א׳");
  assert.equal(hebrewNumber(9), "ט׳");
  assert.equal(hebrewNumber(10), "י׳");
  assert.equal(hebrewNumber(15), "ט״ו");
  assert.equal(hebrewNumber(16), "ט״ז");
  assert.equal(hebrewNumber(29), "כ״ט");
  assert.equal(hebrewNumber(30), "ל׳");
});
test("a day's Hebrew date, in English or Hebrew, whole or short", () => {
  const d = new Date(2026, 11, 19).getTime(); // 9 Tevet 5787
  assert.equal(hebrewDate(d, "en"), "9 Tevet");
  assert.equal(hebrewDate(d, "he"), "ט׳ טבת");
  assert.equal(hebrewDate(d, "en", true), "9");
  assert.equal(hebrewDate(new Date(2026, 11, 11).getTime(), "en", true), "1 Tevet");
});
