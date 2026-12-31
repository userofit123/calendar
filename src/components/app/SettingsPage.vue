<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from "vue";
import { useBack, useBackTrail } from "../../core/back.js";
import { keepTab, useFocusBack } from "../../core/focus.js";
import Icon from "../Icon.vue";
import { useSheetSwipe } from "../../lib/sheetSwipe.js";
import { phone } from "../../core/device.js";
import { vSegGlide } from "../../core/segGlide.js";
import CalendarSources from "../calendar/CalendarSources.vue";
import LookSection from "./LookSection.vue";
import AccountSection from "./AccountSection.vue";
import DevicesSection from "./DevicesSection.vue";
import AboutSection from "./AboutSection.vue";
import NotificationsSection from "./NotificationsSection.vue";
import BackupSection from "./BackupSection.vue";
import { kept, keep } from "../../lib/storage.js";

// One place for every setting, in pages: the calendars, this device's notifications, how it looks, the devices, the
// account, backups, and about Calendar. Each page's sections are listed under it in the side, to go straight to one.
// The top bar's gear opens it on Calendars; the sidebar's Settings and Ctrl+, open it where it was last left.
const props = defineProps({ tab: { type: String, default: "" } });
const emit = defineEmits(["close"]);
const browser = !(window.calendarApp?.desktop || window.calendarApp?.android);
// (parts: the sections' headings, as each page writes them)
const TABS = [
  { id: "calendars", label: "Calendars", icon: "calendar", about: "The calendars you see, their colours, and new ones to add.", parts: ["Your calendars", "Add a calendar"] },
  { id: "notify", label: "Notifications", icon: "bell", about: "Reminders before events and a summary of each day, on this device. Each device has its own.", parts: ["On this device", "Today's summary", "Usual reminders", "Calendars", "Coming up"] },
  { id: "look", label: "Appearance", icon: "palette", about: "Light or dark, colours, wallpaper, motion, and your time and place.", parts: ["Colours", "Wallpaper", "Surfaces and shapes", "Motion", "Time and place", "Calendar view"] },
  { id: "devices", label: "Devices", icon: "devices", about: "This device, every device signed in to your account, and the apps.", parts: ["This device", "Your devices", ...(browser ? ["Get the app"] : [])] },
  { id: "account", label: "Account", icon: "user", about: "Your sign-in and the server your calendar is kept on.", parts: ["Your account", "Where your calendar is kept"] },
  { id: "backup", label: "Backup", icon: "download", about: "Save everything to a file, put it back, or move events in and out.", parts: ["Everything", "One calendar as a file", "Add events from a file"] },
  { id: "about", label: "About", icon: "info", about: "Calendar's version, updates, and where it comes from.", parts: ["Calendar", "Updates", "Source and license"] },
];
const OLD = { device: "about" }; // (a page that was renamed: where it went)
const KEY = "calendar.settingsTab";
const asked = OLD[props.tab] ?? props.tab, last = kept(KEY), start = TABS.some((t) => t.id === asked) ? asked : OLD[last] ?? last;
// eslint-disable-next-line vue/no-dupe-keys -- the prop says where it opens, this where it is now
const tab = ref(TABS.some((t) => t.id === start) ? start : "calendars");
const current = computed(() => TABS.find((t) => t.id === tab.value));
function pick(id) { if (tab.value !== id) part.value = ""; tab.value = id; keep(KEY, id); nextTick(() => body.value?.scrollTo({ top: 0 })); }
// A section under a page: that page, scrolled to the section (its heading at the top), once the page has drawn it.
const part = ref("");
const headOf = (label) => [...(body.value?.querySelectorAll("h3:not(.set-pane-t)") ?? [])].find((h) => h.textContent.trim() === label);
async function goPart(t, label) {
  if (tab.value !== t.id) { pick(t.id); await nextTick(); await new Promise((r) => setTimeout(r, 60)); }
  const h = headOf(label);
  if (!h) return;
  part.value = label;
  following = false;
  body.value.scrollTo({ top: h.getBoundingClientRect().top - body.value.getBoundingClientRect().top + body.value.scrollTop - 8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  setTimeout(() => (following = true), 600);
}
// While scrolling, the section at the top is the one marked in the side.
let following = true;
function onScroll() {
  if (!following) return;
  const b = body.value, top = b.getBoundingClientRect().top + 24;
  // at the very end, the last sections can't come to the top: the one chosen stays marked while it's in sight
  if (b.scrollTop + b.clientHeight >= b.scrollHeight - 2) {
    const h = part.value && headOf(part.value);
    if (h && h.getBoundingClientRect().top < b.getBoundingClientRect().bottom) return;
  }
  let at = "";
  for (const h of body.value.querySelectorAll("h3:not(.set-pane-t)")) if (h.getBoundingClientRect().top <= top) at = h.textContent.trim();
  part.value = at;
}
watch(tab, () => (part.value = ""));
// The open page lists only the sections it shows now (a section can wait on something, like a server): the side
// never offers a link to nothing. Other pages list theirs as written.
const shown = ref(null);
let headWatch = null;
function readHeads() { shown.value = body.value ? [...body.value.querySelectorAll("h3:not(.set-pane-t)")].map((h) => h.textContent.trim()) : null; }
const partsOf = (t) => (t.id === tab.value && shown.value ? t.parts.filter((p) => shown.value.includes(p)) : t.parts);
onMounted(() => { headWatch = new MutationObserver(readHeads); if (body.value) headWatch.observe(body.value, { childList: true, subtree: true }); readHeads(); });
onBeforeUnmount(() => headWatch?.disconnect());

useBack(() => true, () => emit("close"));
// Back goes to the tab you were on before, then closes Settings.
useBackTrail(() => tab.value, () => tab.value, (t) => pick(t));
const box = ref(null), body = ref(null);
useFocusBack(box);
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
    <section ref="box" class="set set-wide glass-pop" role="dialog" aria-modal="true" aria-labelledby="set-t" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepTab" @touchstart="swipe.onStart" @touchmove="swipe.onMove" @touchend="swipe.onEnd" @touchcancel="swipe.onEnd">
      <header class="set-head">
        <h2 id="set-t">Settings</h2>
        <button class="ib sm" aria-label="Close settings" @click="emit('close')"><Icon name="close" :size="18" /></button>
      </header>
      <div class="set-split">
        <nav v-seg-glide class="set-nav" role="tablist" aria-label="Settings" aria-orientation="vertical" @keydown="navKey" @wheel="navWheel">
          <template v-for="t in TABS" :key="t.id">
            <button :id="`set-tab-${t.id}`" role="tab" type="button" class="set-navb" :class="{ on: tab === t.id }"
              :aria-selected="tab === t.id" :aria-controls="`set-pane-${t.id}`" :tabindex="tab === t.id ? 0 : -1" @click="pick(t.id)">
              <Icon :name="t.icon" :size="17" /><span>{{ t.label }}</span>
            </button>
            <!-- the open page's sections only, folding open under it, along a thin line; the one in sight marked -->
            <div class="set-parts" :class="{ open: tab === t.id }" role="presentation" :aria-hidden="tab !== t.id">
              <div class="set-parts-in">
                <button v-for="p in partsOf(t)" :key="p" type="button" class="set-part" :class="{ here: tab === t.id && part === p }" tabindex="-1" @click="goPart(t, p)">{{ p }}</button>
              </div>
            </div>
          </template>
        </nav>
        <div ref="body" :id="`set-pane-${tab}`" class="set-body" role="tabpanel" :aria-labelledby="`set-tab-${tab}`" @scroll.passive="onScroll">
          <div class="set-pane-h"><h3 class="set-pane-t">{{ current.label }}</h3><p class="set-pane-d">{{ current.about }}</p></div>
          <CalendarSources v-if="tab === 'calendars'" />
          <NotificationsSection v-else-if="tab === 'notify'" />
          <BackupSection v-else-if="tab === 'backup'" />
          <LookSection v-else-if="tab === 'look'" />
          <AccountSection v-else-if="tab === 'account'" />
          <DevicesSection v-else-if="tab === 'devices'" />
          <AboutSection v-else />
        </div>
      </div>
    </section>
  </div>
</template>
