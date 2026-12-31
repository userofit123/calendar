<script setup>
import { syncClock } from "./core/clock.js";
import { ref, reactive, watch, onMounted, onUnmounted, onErrorCaptured } from "vue";
import { session } from "./core/server.js";
import { checkSession } from "./core/session.js";
import { choosing } from "./core/accounts.js";
import { startLive, stopLive, tellChanged } from "./core/live.js";
import { startDesktopApp } from "./core/desktopApp.js";
import { startDeviceReport } from "./core/thisDevice.js";
import { startWebIncoming } from "./core/incoming.js";
import { startReminders, stopReminders } from "./core/reminders.js";
import { startUpdateCheck } from "./core/update.js";
import { startTray } from "./core/tray.js";
import { unfinished } from "./lib/createEvent.js";
import { startSegGlide } from "./core/segGlide.js";
import { refreshArea } from "./core/places.js";
import SignIn from "./components/auth/SignIn.vue";
import ChooseWhere from "./components/auth/ChooseWhere.vue";
import AskDialog from "./components/AskDialog.vue";
import CalendarApp from "./components/calendar/CalendarApp.vue";
import SettingsPage from "./components/app/SettingsPage.vue";
import Toasts from "./components/app/Toasts.vue";
import WindowButtons from "./components/app/WindowButtons.vue";
import { desktopApp } from "./core/desktopApp.js";
import { kept, keep } from "./lib/storage.js";

// The whole app: the calendar, full screen. Before it: where the calendar is kept (the apps' first start) and the
// sign-in. Over it: Settings, the "are you sure?" window and the pop-ups.
const gated = () => session.status === "out" || session.status === "setup";

// The view on show (month, week, day, list), kept on this device.
const VIEW = "calendar:view";
const win = reactive({ cview: kept(VIEW) || "month" });
watch(() => win.cview, (v) => keep(VIEW, v));

// Settings: null when shut, else the tab to open on ("" = where it was last left).
const settings = ref(null);
// Something in the calendar failed to draw (R once saw only the wallpaper): say so, with what failed, so it isn't a
// blank window, and offer to start again. Settings and the rest keep working.
const crash = ref(null);
let crashMore = "";
onErrorCaptured((e, _i, info) => {
  console.error("Calendar:", e);
  if (!crash.value) { crash.value = String(e?.message || e).slice(0, 300); crashMore = String(e?.stack || "").split("\n").slice(0, 6).join("\n"); }
  return false;
});
const copyCrash = () => navigator.clipboard?.writeText(`Calendar ${import.meta.env.VITE_APP_VERSION ?? ""}: ${crash.value}\n${crashMore}`).catch(() => {});
const restart = () => location.reload();
function openSettings(tab = "") { settings.value = tab; }
// Calendars may have changed in Settings: the calendar loads them again.
function closeSettings() { settings.value = null; tellChanged("calendar"); }
// "Open again" on a form that wasn't saved: the form is in the calendar, so Settings closes first
watch(unfinished, (d) => { if (d && settings.value !== null) closeSettings(); });
// Ctrl+, (Command+, on a Mac): Settings. Ctrl+N: a new event, typed in Quick add (N alone does it too; a browser may
// keep Ctrl+N for a new window, the installed app doesn't).
function down(e) {
  if (e.key === "," && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !gated() && !choosing()) { e.preventDefault(); settings.value === null ? openSettings() : closeSettings(); }
  if (e.key?.toLowerCase() === "n" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !gated() && !choosing()) {
    e.preventDefault();
    if (settings.value !== null) closeSettings();
    dispatchEvent(new Event("calendar:new-event"));
  }
}

// Live updates (a change made on another device shows here at once) while signed in.
watch(() => session.status, (s) => (s === "in" ? startLive() : stopLive()), { immediate: true });
// Reminders on this device (core/reminders.js), while signed in.
watch(() => session.status, (s) => (s === "in" ? startReminders() : stopReminders()), { immediate: true });
// every device shows times in the account's form (Settings > Appearance)
watch(() => session.status, (s) => { if (s === "in") syncClock(); }, { immediate: true });
watch(() => session.status, (s) => { if (s === "in") startUpdateCheck(); }, { immediate: true });

onMounted(() => { startSegGlide(); refreshArea().catch(() => {}); checkSession(); startDesktopApp(); startDeviceReport(); startWebIncoming();
  // the icon by the clock: Settings, or a new event (the calendar starts it: calendar:new-event)
  startTray({ open: openSettings, newEvent: () => { if (settings.value !== null) closeSettings(); dispatchEvent(new Event("calendar:new-event")); } });
  addEventListener("keydown", down); });
onUnmounted(() => removeEventListener("keydown", down));
</script>

<template>
  <ChooseWhere v-if="choosing()" />
  <SignIn v-else-if="gated()" />
  <div v-else-if="session.status === 'unknown'" class="boot" aria-busy="true" aria-label="Loading your calendar"></div>
  <div v-else class="app">
    <CalendarApp :win="win" :inert="settings !== null" @settings="openSettings" />
    <div v-if="crash" class="crash glass-pop" role="alert">
      <b>The calendar couldn't show this page.</b>
      <code>{{ crash }}</code>
      <div class="crash-acts"><button type="button" class="btn ghost sm" @click="copyCrash">Copy details</button><button type="button" class="btn filled sm" @click="restart">Start again</button></div>
    </div>
    <SettingsPage v-if="settings !== null" :tab="settings" @close="closeSettings" />
  </div>
  <AskDialog />
  <Toasts />
  <!-- the installed desktop app: no system title bar, so its window buttons, and a strip to move the window by on the
       screens that have no top bar of their own (sign-in, loading) -->
  <div v-if="desktopApp?.frameless && (choosing() || gated() || session.status === 'unknown')" class="win-drag" aria-hidden="true"></div>
  <WindowButtons />
</template>
