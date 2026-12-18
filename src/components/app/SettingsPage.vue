<script setup>
import { ref, computed, onMounted, nextTick } from "vue";
import { useBack, useBackTrail } from "../../core/back.js";
import Icon from "../Icon.vue";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";
import { vSegGlide } from "../../core/segGlide.js";
import CalendarSources from "../calendar/CalendarSources.vue";
import LookSection from "./LookSection.vue";
import AccountSection from "./AccountSection.vue";
import DeviceSection from "./DeviceSection.vue";
import NotificationsSection from "./NotificationsSection.vue";
import BackupSection from "./BackupSection.vue";

// One place for every setting, in tabs: the calendars, notifications, how it looks, the account, and this device.
// The top bar's gear opens it on Calendars; the sidebar's Settings and Ctrl+, open it where it was last left.
const props = defineProps({ tab: { type: String, default: "" } });
const emit = defineEmits(["close"]);
const TABS = [
  { id: "calendars", label: "Calendars", icon: "calendar", about: "The calendars you see, their colours, and new ones to add." },
  { id: "notify", label: "Notifications", icon: "bell", about: "Reminders before events, on this device and the rest." },
  { id: "look", label: "Appearance", icon: "palette", about: "Light or dark, colours, wallpaper and motion." },
  { id: "account", label: "Account", icon: "user", about: "Your sign-in and the server your calendar is kept on." },
  { id: "backup", label: "Backup", icon: "download", about: "Save everything to a file, put it back, or move events in and out." },
  { id: "device", label: "This device", icon: "desks", about: "The app's version and updates, and how it runs here." },
];
const KEY = "calendar.settingsTab";
const start = TABS.some((t) => t.id === props.tab) ? props.tab : localStorage.getItem(KEY);
const tab = ref(TABS.some((t) => t.id === start) ? start : "calendars");
const current = computed(() => TABS.find((t) => t.id === tab.value));
function pick(id) { tab.value = id; localStorage.setItem(KEY, id); nextTick(() => body.value?.scrollTo({ top: 0 })); }

useBack(() => true, () => emit("close"));
// Back goes to the tab you were on before, then closes Settings.
useBackTrail(() => tab.value, () => tab.value, (t) => pick(t));
const box = ref(null), body = ref(null);
// On a phone this is a sheet from the bottom: a drag down closes it, from its title bar always, from anywhere else
// while the tab under the finger is scrolled to its top
const swipe = useSheetSwipe(() => (phone.value ? box.value : null), () => emit("close"), { handle: ".set-head" });
onMounted(() => box.value?.focus({ preventScroll: true }));

// A narrow window's tab strip scrolls sideways: a mouse's wheel turns it too (no Shift needed).
function navWheel(e) {
  const n = e.currentTarget;
  if (n.scrollWidth <= n.clientWidth + 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
  e.preventDefault();
  n.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 19 : 1);
}
// Arrow keys move between the tabs, as in any tab list.
function navKey(e) {
  const i = TABS.findIndex((t) => t.id === tab.value);
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const next = TABS[(i + d + TABS.length) % TABS.length];
  pick(next.id);
  nextTick(() => document.getElementById(`set-tab-${next.id}`)?.focus());
}
</script>

<template>
  <div class="set-catch" @pointerdown.self="emit('close')">
    <section ref="box" class="set set-wide glass-pop" role="dialog" aria-modal="true" aria-labelledby="set-t" tabindex="-1" @keydown.esc.stop="emit('close')" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <h2 id="set-t">Settings</h2>
        <button class="ib sm" aria-label="Close settings" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-split">
        <nav v-seg-glide class="set-nav" role="tablist" aria-label="Settings" aria-orientation="vertical" @keydown="navKey" @wheel="navWheel">
          <button v-for="t in TABS" :id="`set-tab-${t.id}`" :key="t.id" role="tab" type="button" class="set-navb" :class="{ on: tab === t.id }"
            :aria-selected="tab === t.id" :aria-controls="`set-pane-${t.id}`" :tabindex="tab === t.id ? 0 : -1" @click="pick(t.id)">
            <Icon :name="t.icon" :size="17" /><span>{{ t.label }}</span>
          </button>
        </nav>
        <div ref="body" :id="`set-pane-${tab}`" class="set-body" role="tabpanel" :aria-labelledby="`set-tab-${tab}`">
          <div class="set-pane-h"><h3 class="set-pane-t">{{ current.label }}</h3><p class="set-pane-d">{{ current.about }}</p></div>
          <CalendarSources v-if="tab === 'calendars'" />
          <NotificationsSection v-else-if="tab === 'notify'" />
          <BackupSection v-else-if="tab === 'backup'" />
          <LookSection v-else-if="tab === 'look'" />
          <AccountSection v-else-if="tab === 'account'" />
          <DeviceSection v-else />
        </div>
      </div>
    </section>
  </div>
</template>
