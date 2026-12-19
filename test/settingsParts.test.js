import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Every section the Settings side lists under a page is a heading that page draws (R: "Coming up" was listed but
// not shown). The side also drops, at run time, a section its page isn't showing just then (SettingsPage.vue).
const page = fs.readFileSync(new URL("../src/components/app/SettingsPage.vue", import.meta.url), "utf8");
const FILES = { calendars: "calendar/CalendarSources.vue", notify: "app/NotificationsSection.vue", look: "app/LookSection.vue", devices: "app/DevicesSection.vue", account: "app/AccountSection.vue", backup: "app/BackupSection.vue", about: "app/AboutSection.vue" };

test("each section in the Settings side is a heading on its page", () => {
  for (const m of page.matchAll(/\{ id: "(\w+)", label: "[^"]+",[^\n]*?parts: \[([^\]]*)\]/g)) {
    const [, id, list] = m;
    const parts = [...list.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    const src = fs.readFileSync(new URL(`../src/components/${FILES[id]}`, import.meta.url), "utf8");
    const heads = [...src.matchAll(/<h3[^>]*>([^<{]+)<\/h3>/g)].map((x) => x[1].trim());
    for (const p of parts) assert.ok(heads.includes(p), `${id}: "${p}" has no heading on its page (${heads.join(", ")})`);
  }
});

test("Notifications' Coming up is always drawn, with what it is and why it's empty", () => {
  const src = fs.readFileSync(new URL("../src/components/app/NotificationsSection.vue", import.meta.url), "utf8");
  const sec = src.slice(src.indexOf('aria-labelledby="nt-next"') - 60, src.indexOf("</section>", src.indexOf('aria-labelledby="nt-next"')));
  assert.match(sec, /<section class="set-sec" aria-labelledby="nt-next">/);
  assert.match(sec, /will show next/);
  assert.match(sec, /No reminders in the next/);
});
