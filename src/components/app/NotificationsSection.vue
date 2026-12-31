<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { call, noServer, whyNot } from "../../core/server.js";
import { remind, turnOn, turnOff, test, loadSettings, saveSettings } from "../../core/reminders.js";
import { save } from "../../core/save.js";
import { desktopApp, desk, setKeepRunning } from "../../core/desktopApp.js";
import { TIMED_REMINDERS, DAY_REMINDERS, reminderText, colorOf, hourOpts } from "../../lib/calendar.js";
import SelectBox from "../fields/SelectBox.vue";
import Icon from "../Icon.vue";

// Settings > Notifications: this device's reminders: whether it shows them, the day's summary, its usual reminders,
// and each calendar's: whether it reminds here, and its own reminders in place of the usual ones (opened from its
// row). Each device has its own (server/reminders.js); Settings > Devices shows the others'.
const sources = ref([]);
const testMsg = ref("");
const loadErr = ref("");
async function load() {
  loadErr.value = "";
  const settings = await loadSettings();
  if (noServer()) return;
  try { sources.value = (await call("calendar/sources")).sources ?? []; if (!settings) loadErr.value = "Couldn't load your reminder settings. Try again in a moment."; }
  catch (e) { loadErr.value = `Couldn't load ${settings ? "your calendars" : "your reminder settings"}. ${whyNot(e)}`; }
}
onMounted(load);

// What this device can do, in a line.
const HOW = {
  push: "Reminders show even when Calendar is closed.",
  page: "Reminders show while Calendar is open in a tab. This browser can't get them while it's closed.",
  inpage: "This page isn't on a secure address (https), so the browser can't show notifications. Reminders show inside Calendar while it's open. Open Calendar over https to get them while it's closed.",
  desktop: "Reminders show as your computer's own notifications while Calendar is running.",
  android: "Reminders show even when the app is closed. Android may delay them a little to save battery.",
};
const blocked = computed(() => remind.perm === "denied" || remind.error === "denied");
async function onOff(box) { testMsg.value = ""; await save(remind.on ? turnOff() : turnOn(), { put: () => (box.checked = remind.on) }); }
const background = (box) => save(setKeepRunning(box.checked), { message: "Try again in a moment.", put: () => (box.checked = desk.keepRunning) });
async function sendTest() {
  testMsg.value = "";
  try { await test(); testMsg.value = remind.how === "push" ? "Sent. It should show in a moment." : "Shown."; }
  catch { testMsg.value = "Couldn't send it. Check that this device still allows notifications."; }
}

const NONE = "none";
const timedOpts = [[NONE, "None"], ...TIMED_REMINDERS.map((m) => [String(m), reminderText(m)])];
const dayOpts = [[NONE, "None"], ...DAY_REMINDERS.map((m) => [String(m), reminderText(m, true)])];
const first = (l) => (l?.length ? String(l[0]) : NONE);
const pick = (key, v) => save(saveSettings({ [key]: v === NONE ? [] : [Number(v)] }));
const isOn = (s) => !remind.settings?.off?.includes(s.id);
function toggle(s, on) {
  save(saveSettings((now) => {
    const off = new Set(now?.off ?? []);
    if (on) off.delete(s.id); else off.add(s.id);
    return { off: [...off] };
  }));
}
// A calendar's own: "usual" (the usual ones), "none", or a time before. Opened from its row.
const USUAL = "usual";
const open = reactive({});
const calOf = (s) => remind.settings?.cals?.[s.id] ?? {};
const calOpts = (day) => [[USUAL, "Usual"], ...(day ? dayOpts : timedOpts)];
const calPick = (s, key) => { const l = calOf(s)[key]; return l === undefined ? USUAL : first(l); };
const owns = (s) => Object.keys(calOf(s)).length > 0;
function setCal(s, key, v) {
  save(saveSettings((now) => {
    const c = { ...(now?.cals?.[s.id] ?? {}) };
    if (v === USUAL) delete c[key]; else c[key] = v === NONE ? [] : [Number(v)];
    return { cals: { ...now?.cals, [s.id]: c } };
  }));
}
const calLine = (s) => !isOn(s) ? "Off on this device" : owns(s) ? "Its own reminders" : "Usual reminders";

// The day's summary: what's on today, in one notification, at a time of their choosing (8:00 at first).
const dailyOf = (settings) => settings?.daily ?? { on: true, at: 480 };
const daily = computed(() => dailyOf(remind.settings));
const clockOf = (min) => new Date(2000, 0, 1, 0, min).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", ...hourOpts });
const dailyOpts = computed(() => {
  const l = []; for (let m = 300; m <= 720; m += 30) l.push(m);
  if (!l.includes(daily.value.at)) l.push(daily.value.at);
  return l.sort((a, b) => a - b).map((m) => [String(m), clockOf(m)]);
});
const setDaily = (patch) => save(saveSettings((now) => ({ daily: { ...dailyOf(now), ...patch } })));

const when = (r) => new Date(r.at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", ...hourOpts });
</script>

<template>
  <div class="set-tab">
    <p v-if="noServer()" class="muted">Reminders need a Calendar server. Add one under Account.</p>
    <template v-else>
      <section class="set-sec" aria-labelledby="nt-dev">
        <h3 id="nt-dev">On this device</h3>
        <label class="set-row">Show reminders on this device
          <input type="checkbox" class="switch" :checked="remind.on" :disabled="remind.busy" @change="onOff($event.target)" />
        </label>
        <p class="muted set-note">{{ HOW[remind.how] }}</p>
        <p v-if="blocked" class="err" role="alert">Notifications are blocked for Calendar on this device. Allow them in the {{ remind.how === "android" ? "phone's" : remind.how === "desktop" ? "system's" : "browser's" }} settings, then turn this on again.</p>
        <p v-else-if="remind.error === 'failed'" class="err" role="alert">Couldn't turn them on. Try again.</p>
        <p v-if="remind.on && remind.how === 'android' && !remind.exact" class="muted set-note">Android isn't letting Calendar set exact alarms, so reminders may come a few minutes late. You can allow "Alarms and reminders" for Calendar in the phone's settings.</p>
        <label v-if="desktopApp && remind.on" class="set-row">Keep running in the background when the window is closed
          <input type="checkbox" class="switch" :checked="desk.keepRunning" @change="background($event.target)" />
        </label>
        <div v-if="remind.on" class="set-btns">
          <button class="btn ghost sm" @click="sendTest"><Icon name="bell" :size="15" />Send a test</button>
        </div>
        <p v-if="testMsg" class="muted set-note" role="status">{{ testMsg }}</p>
      </section>

      <section v-if="remind.settings" class="set-sec" aria-labelledby="nt-daily">
        <h3 id="nt-daily">Today's summary</h3>
        <p class="muted set-note">One notification each morning with what's on today, on this device.</p>
        <label class="set-row">Send today's summary
          <input type="checkbox" class="switch" :checked="daily.on" @change="setDaily({ on: $event.target.checked })" />
        </label>
        <label v-if="daily.on" class="set-row">At
          <SelectBox :model-value="String(daily.at)" :options="dailyOpts" label="Summary time" @update:model-value="setDaily({ at: Number($event) })" />
        </label>
      </section>

      <section v-if="remind.settings" class="set-sec" aria-labelledby="nt-usual">
        <h3 id="nt-usual">Usual reminders</h3>
        <p class="muted set-note">For events that don't have their own, on this device. A calendar can have its own below.</p>
        <label class="set-row">Events at a time
          <SelectBox :model-value="first(remind.settings.timed)" :options="timedOpts" label="Events at a time" @update:model-value="pick('timed', $event)" />
        </label>
        <label class="set-row">All-day events
          <SelectBox :model-value="first(remind.settings.allDay)" :options="dayOpts" label="All-day events" @update:model-value="pick('allDay', $event)" />
        </label>
      </section>

      <p v-if="loadErr" class="err err-row" role="alert"><span>{{ loadErr }}</span><button class="btn ghost sm" @click="load">Try again</button></p>

      <section v-if="remind.settings && sources.length" class="set-sec" aria-labelledby="nt-cals">
        <h3 id="nt-cals">Calendars</h3>
        <p class="muted set-note">On this device. Open a calendar to give it its own reminders. Your other devices keep their own.</p>
        <div v-for="s in sources" :key="s.id" class="nt-calbox" :class="{ open: open[s.id] }">
          <div class="set-row nt-cal">
            <button class="nt-open" :aria-expanded="!!open[s.id]" :aria-controls="'nt-c-' + s.id" @click="open[s.id] = !open[s.id]">
              <Icon name="chevron" :size="16" class="nt-chev" />
              <i :style="{ background: colorOf(s.color) }"></i>
              <span class="nt-name"><b>{{ s.name }}</b><small>{{ calLine(s) }}</small></span>
            </button>
            <input type="checkbox" class="switch" :checked="isOn(s)" :aria-label="`Reminders for ${s.name}`" @change="toggle(s, $event.target.checked)" />
          </div>
          <div v-if="open[s.id]" :id="'nt-c-' + s.id" class="nt-own">
            <p v-if="!isOn(s)" class="muted set-note">Turned off on this device. Turn it on to use these.</p>
            <label class="set-row">Events at a time
              <SelectBox :model-value="calPick(s, 'timed')" :options="calOpts(false)" :label="`${s.name}: events at a time`" @update:model-value="setCal(s, 'timed', $event)" />
            </label>
            <label class="set-row">All-day events
              <SelectBox :model-value="calPick(s, 'allDay')" :options="calOpts(true)" :label="`${s.name}: all-day events`" @update:model-value="setCal(s, 'allDay', $event)" />
            </label>
          </div>
        </div>
      </section>

      <!-- always shown, since the settings list names it: the next reminders, or why there are none -->
      <section class="set-sec" aria-labelledby="nt-next">
        <h3 id="nt-next">Coming up</h3>
        <p class="muted set-note">The reminders this device will show next.</p>
        <p v-if="!remind.on" class="muted set-note">None while reminders are off on this device.</p>
        <p v-else-if="!remind.upcoming.length" class="muted set-note">No reminders in the next {{ remind.ahead >= 48 ? `${Math.round(remind.ahead / 24)} days` : `${remind.ahead} hours` }}.</p>
        <ul v-else class="nt-next">
          <li v-for="r in remind.upcoming" :key="r.id"><b>{{ when(r) }}</b><span>{{ r.title }}<small v-if="r.kind === 'summary' && r.body" class="nt-body">{{ r.body }}</small></span></li>
        </ul>
      </section>
    </template>
  </div>
</template>
