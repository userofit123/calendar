<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { call, noServer, deviceId, whyNot } from "../../core/server.js";
import { desktopApp, desk, setAutostart } from "../../core/desktopApp.js";
import { deviceInfo, platformOf, SYSTEM, reportDevice } from "../../core/thisDevice.js";
import { update, checkUpdate } from "../../core/update.js";
import { reminderText } from "../../lib/calendar.js";
import { ask } from "../../core/ask.js";
import { toast } from "../../stores/notes.js";
import { save } from "../../core/save.js";
import Icon from "../Icon.vue";

// Settings > Devices: this device (its name, and starting with the computer in the desktop app), every device signed
// in to the account (server/devices.js), and in a browser, the app for this device and the others.
const list = ref(null), signIn = ref(true), err = ref("");
async function load() {
  err.value = "";
  try { const r = await call("devices"); list.value = r.devices; signIn.value = r.signIn; }
  catch (e) { list.value = []; err.value = e.status === 404 ? "old" : "away"; }
}
onMounted(async () => { if (noServer()) return; await reportDevice(); load(); if (!desktopApp && !window.calendarApp?.android) checkUpdate(); });

const me = computed(() => list.value?.find((d) => d.me));
const others = computed(() => list.value?.filter((d) => !d.me) ?? []);
const ICON = (d) => (d.platform === "android" || d.platform === "ios" ? "phone" : "desks");
const what = (d) => [d.kind === "app" ? `Calendar app${d.version ? " " + d.version : ""}` : d.browser || "A browser", SYSTEM[d.platform]].filter(Boolean).join(" · ");
const nameOf = (d) => d.name ?? (d.kind === "app" ? "The Calendar app" : `${d.browser || "A browser"}${SYSTEM[d.platform] ? " on " + SYSTEM[d.platform] : ""}`);
function ago(t) {
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 5) return "Active now";
  if (m < 60) return `Active ${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Active ${h === 1 ? "an hour" : h + " hours"} ago`;
  const d = Math.round(h / 24);
  return d < 2 ? "Active yesterday" : d < 30 ? `Active ${d} days ago` : `Active ${new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}
const reminders = (d) => {
  if (d.old) return "Not opened since devices were added";
  const n = d.notify ?? {};
  if (n.on === false) return "Reminders off";
  if (n.on == null && !n.push) return "";
  const t = n.timed?.length ? reminderText(n.timed[0]) : "no usual reminder";
  return `Reminders on · ${t}${n.calendarsOff ? ` · ${n.calendarsOff} ${n.calendarsOff === 1 ? "calendar" : "calendars"} quiet` : ""}`;
};

// this device's name
const naming = ref(false), name = ref("");
function rename() { name.value = me.value?.name ?? deviceInfo().name; naming.value = true; }
async function saveName() {
  try { await call(`devices?id=${encodeURIComponent(deviceId)}`, { method: "PATCH", body: { name: name.value } }); naming.value = false; load(); }
  catch (e) { toast("Couldn't rename it", { message: whyNot(e), level: "warn" }); }
}
async function signOut(d) {
  if (!(await ask(`Sign out ${nameOf(d)}?`, "It will need the password to open Calendar again, and its reminders stop.", "Sign out"))) return;
  try { await call(`devices?id=${encodeURIComponent(d.id)}`, { method: "DELETE" }); load(); toast("Signed out", { message: `${nameOf(d)} is signed out.` }); }
  catch (e) { toast("Couldn't sign it out", { message: whyNot(e), level: "warn" }); }
}

const autostart = (box) => save(setAutostart(box.checked), { message: "Try again in a moment.", put: () => (box.checked = desk.autostart) });

// ---- the apps (in a browser): this device's first, then the others, from the newest release
const inApp = !!(desktopApp || window.calendarApp?.android);
const REPO = "https://github.com/userofit123/calendar";
const ver = computed(() => update.latest || import.meta.env.VITE_APP_VERSION || "");
const file = (n) => `${REPO}/releases/download/v${ver.value}/${n.replaceAll("{v}", ver.value)}`;
const APPS = {
  android: { name: "Android", note: "An app for phones and tablets (APK).", links: [["Download for Android", "calendar-{v}.apk"]] },
  windows: { name: "Windows", note: "An installer for Windows 10 and 11.", links: [["Download for Windows", "Calendar-Setup-{v}.exe"]] },
  mac: { name: "Mac", note: "For Macs with Apple silicon.", links: [["Download for Mac", "Calendar-{v}-arm64.dmg"]] },
  linux: { name: "Linux", note: "An AppImage runs anywhere; or a package for Debian and Ubuntu, or Fedora.", links: [["AppImage", "Calendar-{v}.AppImage"], [".deb", "calendar-desktop_{v}_amd64.deb"], [".rpm", "calendar-desktop-{v}.x86_64.rpm"]] },
};
const here = platformOf();
const otherApps = computed(() => Object.entries(APPS).filter(([k]) => k !== here));
// a browser that offers to install Calendar as an app of its own (Chrome, Edge): its own prompt
const canInstall = ref(!!window.__calendarInstall);
const offered = () => (canInstall.value = true);
onMounted(() => addEventListener("beforeinstallprompt", offered));
onBeforeUnmount(() => removeEventListener("beforeinstallprompt", offered));
async function installHere() { const e = window.__calendarInstall; if (!e) return; e.prompt(); await e.userChoice.catch(() => {}); window.__calendarInstall = null; canInstall.value = false; }
</script>

<template>
  <div class="set-tab">
    <p v-if="noServer()" class="muted">Devices need a Calendar server. Add one under Account.</p>
    <template v-else>
      <section class="set-sec" aria-labelledby="dv-this">
        <h3 id="dv-this">This device</h3>
        <div class="set-row dv-me">
          <span class="dv-n"><Icon :name="ICON(me ?? deviceInfo())" :size="18" />
            <span v-if="!naming"><b>{{ me?.name ?? deviceInfo().name }}</b><small>{{ what(me ?? { ...deviceInfo(), version: update.app }) }}</small></span>
            <input v-else v-model="name" class="dv-in" maxlength="40" aria-label="This device's name" @keydown.enter="saveName" @keydown.esc.stop="naming = false" /></span>
          <button v-if="!naming" class="btn ghost sm" :disabled="!me" @click="rename">Rename</button>
          <span v-else class="set-btns"><button class="btn ghost sm" @click="naming = false">Cancel</button><button class="btn filled sm" @click="saveName">Save</button></span>
        </div>
        <label v-if="desktopApp" class="set-row">Start Calendar when the computer starts
          <input type="checkbox" class="switch" :checked="desk.autostart" @change="autostart($event.target)" />
        </label>
      </section>

      <section class="set-sec" aria-labelledby="dv-all">
        <h3 id="dv-all">Your devices</h3>
        <p class="muted set-note">{{ signIn ? "Every device signed in to your account. Each has its own reminders, set under Notifications on that device." : "Every device that has opened Calendar lately. Sign-in is off on this server, so there's nothing to sign out." }}</p>
        <p v-if="err === 'old'" class="muted set-note">The calendar server is an older version. Update it to see your devices here.</p>
        <p v-else-if="err" class="muted set-note">The calendar server isn't answering.</p>
        <p v-else-if="!list" class="w-loading"><i class="sk" /><i class="sk" /></p>
        <ul v-else class="dv-list">
          <li v-for="d in [...(me ? [me] : []), ...others]" :key="d.id" class="dv-row">
            <Icon :name="ICON(d)" :size="18" class="dv-i" />
            <span class="dv-t"><b>{{ nameOf(d) }}<em v-if="d.me">This device</em></b>
              <small>{{ what(d) }}</small>
              <small>{{ [d.me ? "" : ago(d.seen), reminders(d)].filter(Boolean).join(" · ") }}</small></span>
            <button v-if="d.signOut" class="btn ghost sm" @click="signOut(d)">Sign out</button>
          </li>
        </ul>
      </section>

      <section v-if="!inApp" class="set-sec" aria-labelledby="dv-get">
        <h3 id="dv-get">Get the app</h3>
        <template v-if="APPS[here]">
          <p class="muted set-note">{{ APPS[here].note }} It keeps your settings and shows reminders like any app on your {{ SYSTEM[here] }}.</p>
          <div class="set-acts">
            <a v-for="([label, n], i) in APPS[here].links" :key="n" class="btn sm" :class="i ? 'ghost' : 'filled'" :href="file(n)" rel="noopener" download><Icon name="download" :size="15" />{{ label }}</a>
          </div>
        </template>
        <p v-else-if="here === 'ios'" class="muted set-note">There's no app for iPhone or iPad yet. In Safari, tap Share, then Add to Home Screen, to open Calendar like an app.</p>
        <p v-else class="muted set-note">There's no app for this device yet.</p>
        <div v-if="canInstall" class="set-acts"><button class="btn ghost sm" @click="installHere"><Icon name="plus" :size="15" />Install in this browser</button></div>
        <h4 class="dv-h">Other devices</h4>
        <ul class="dv-list">
          <li v-for="[k, a] in otherApps" :key="k" class="dv-row">
            <Icon :name="k === 'android' ? 'phone' : 'desks'" :size="18" class="dv-i" />
            <span class="dv-t"><b>{{ a.name }}</b><small>{{ a.note }}</small></span>
            <span class="dv-links"><a v-for="[label, n] in a.links" :key="n" class="btn ghost sm" :href="file(n)" rel="noopener" download>{{ a.links.length > 1 ? label : "Download" }}</a></span>
          </li>
        </ul>
        <p v-if="ver" class="muted set-note">Calendar {{ ver }}, from <a :href="`${REPO}/releases`" target="_blank" rel="noopener">its releases on GitHub</a>.</p>
      </section>
    </template>
  </div>
</template>

<style>
.dv-me .dv-n, .dv-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
.dv-me .dv-n > span { display: grid; min-width: 0; }
.dv-me .dv-n b, .dv-t b { font-weight: var(--fw-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dv-me small, .dv-t small { color: var(--tx2); font-size: var(--fs-small); }
.dv-in { flex: 1; min-width: 0; max-width: 260px; }
.dv-list { list-style: none; margin: 0; padding: 0; display: grid; }
.dv-row { padding: 10px 0; }
.dv-row + .dv-row { border-top: 1px solid var(--ol); }
.dv-i { flex: none; color: var(--tx2); }
.dv-t { flex: 1; display: grid; gap: 1px; min-width: 0; }
.dv-t em { margin-inline-start: 8px; padding: 1px 8px; border-radius: 999px; font-style: normal; font-size: var(--fs-label); font-weight: var(--fw-medium); background: color-mix(in srgb, var(--acc) 16%, transparent); color: var(--acc); }
.dv-links { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.dv-h { margin: 10px 0 0; font-size: var(--fs-small); font-weight: var(--fw-medium); color: var(--tx2); }
a.btn { text-decoration: none; }
</style>
