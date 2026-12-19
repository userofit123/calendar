<script setup>
import { computed, onMounted, ref } from "vue";
import { call, noServer } from "../../core/server.js";
import { remind, turnOn, turnOff, test, loadSettings, saveSettings } from "../../core/reminders.js";
import { desktopApp, desk, setKeepRunning } from "../../core/desktopApp.js";
import { TIMED_REMINDERS, DAY_REMINDERS, reminderText, colorOf, hourOpts } from "../../lib/calendar.js";
import SelectBox from "../fields/SelectBox.vue";
import Icon from "../Icon.vue";

// Settings > Notifications: this device's reminders: whether it shows them, its usual reminders, and which calendars
// remind here. Each device has its own (server/reminders.js); Settings > Devices shows the others'.
const sources = ref([]);
const testMsg = ref("");
onMounted(async () => {
  await loadSettings();
  try { sources.value = (await call("calendar/sources")).sources ?? []; } catch {}
});

// What this device can do, in a line.
const HOW = {
  push: "Reminders show even when Calendar is closed.",
  page: "Reminders show while Calendar is open in a tab. This browser can't get them while it's closed.",
  inpage: "This page isn't on a secure address (https), so the browser can't show notifications. Reminders show inside Calendar while it's open. Open Calendar over https to get them while it's closed.",
  desktop: "Reminders show as your computer's own notifications while Calendar is running.",
  android: "Reminders show even when the app is closed. Android may delay them a little to save battery.",
};
const blocked = computed(() => remind.perm === "denied" || remind.error === "denied");
async function onOff() { testMsg.value = ""; if (remind.on) await turnOff(); else await turnOn(); }
async function sendTest() {
  testMsg.value = "";
  try { await test(); testMsg.value = remind.how === "push" ? "Sent. It should show in a moment." : "Shown."; }
  catch { testMsg.value = "Couldn't send it. Check that this device still allows notifications."; }
}

const NONE = "none";
const timedOpts = [[NONE, "None"], ...TIMED_REMINDERS.map((m) => [String(m), reminderText(m)])];
const dayOpts = [[NONE, "None"], ...DAY_REMINDERS.map((m) => [String(m), reminderText(m, true)])];
const first = (l) => (l?.length ? String(l[0]) : NONE);
const pick = (key, v) => saveSettings({ [key]: v === NONE ? [] : [Number(v)] });
const isOn = (s) => !remind.settings?.off?.includes(s.id);
function toggle(s, on) {
  const off = new Set(remind.settings?.off ?? []);
  if (on) off.delete(s.id); else off.add(s.id);
  saveSettings({ off: [...off] });
}
const when = (r) => new Date(r.at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", ...hourOpts });
</script>

<template>
  <div class="set-tab">
    <p v-if="noServer()" class="muted">Reminders need a Calendar server. Add one under Account.</p>
    <template v-else>
      <section class="set-sec" aria-labelledby="nt-dev">
        <h3 id="nt-dev">On this device</h3>
        <label class="set-row">Show reminders on this device
          <input type="checkbox" class="switch" :checked="remind.on" :disabled="remind.busy" @change="onOff" />
        </label>
        <p class="muted set-note">{{ HOW[remind.how] }}</p>
        <p v-if="blocked" class="err" role="alert">Notifications are blocked for Calendar on this device. Allow them in the {{ remind.how === "android" ? "phone's" : remind.how === "desktop" ? "system's" : "browser's" }} settings, then turn this on again.</p>
        <p v-else-if="remind.error === 'failed'" class="err" role="alert">Couldn't turn them on. Try again.</p>
        <p v-if="remind.on && remind.how === 'android' && !remind.exact" class="muted set-note">Android isn't letting Calendar set exact alarms, so reminders may come a few minutes late. You can allow "Alarms and reminders" for Calendar in the phone's settings.</p>
        <label v-if="desktopApp && remind.on" class="set-row">Keep running in the background when the window is closed
          <input type="checkbox" class="switch" :checked="desk.keepRunning" @change="setKeepRunning($event.target.checked)" />
        </label>
        <div v-if="remind.on" class="set-btns">
          <button class="btn ghost sm" @click="sendTest"><Icon name="bell" :size="15" />Send a test</button>
        </div>
        <p v-if="testMsg" class="muted set-note" role="status">{{ testMsg }}</p>
      </section>

      <section v-if="remind.settings" class="set-sec" aria-labelledby="nt-usual">
        <h3 id="nt-usual">Usual reminders</h3>
        <p class="muted set-note">For events that don't have their own, on this device.</p>
        <label class="set-row">Events at a time
          <SelectBox :model-value="first(remind.settings.timed)" :options="timedOpts" label="Events at a time" @update:model-value="pick('timed', $event)" />
        </label>
        <label class="set-row">All-day events
          <SelectBox :model-value="first(remind.settings.allDay)" :options="dayOpts" label="All-day events" @update:model-value="pick('allDay', $event)" />
        </label>
      </section>

      <section v-if="remind.settings && sources.length" class="set-sec" aria-labelledby="nt-cals">
        <h3 id="nt-cals">Remind me about</h3>
        <p class="muted set-note">On this device. Your other devices keep their own choice.</p>
        <label v-for="s in sources" :key="s.id" class="set-row nt-cal">
          <span><i :style="{ background: colorOf(s.color) }"></i>{{ s.name }}</span>
          <input type="checkbox" class="switch" :checked="isOn(s)" @change="toggle(s, $event.target.checked)" />
        </label>
      </section>

      <!-- always shown, since the settings list names it: the next reminders, or why there are none -->
      <section class="set-sec" aria-labelledby="nt-next">
        <h3 id="nt-next">Coming up</h3>
        <p class="muted set-note">The reminders this device will show next.</p>
        <p v-if="!remind.on" class="muted set-note">None while reminders are off on this device.</p>
        <p v-else-if="!remind.upcoming.length" class="muted set-note">No reminders in the next {{ remind.ahead >= 48 ? `${Math.round(remind.ahead / 24)} days` : `${remind.ahead} hours` }}.</p>
        <ul v-else class="nt-next">
          <li v-for="r in remind.upcoming" :key="r.id"><b>{{ when(r) }}</b><span>{{ r.title }}</span></li>
        </ul>
      </section>
    </template>
  </div>
</template>
