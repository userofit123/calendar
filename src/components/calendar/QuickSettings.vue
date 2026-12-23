<script setup>
import { onMounted, ref } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";
import { theme } from "../../core/theme.js";
import { showTasks, setShowTasks, showDone, setShowDone, doneBy, setDoneBy, dimPast, setDimPast, hebrewDays, setHebrewDays } from "../../core/viewPrefs.js";

// Quick settings: the top bar's sliders button, pressed. A small popup under it with what people change often while
// looking at their calendar (light or dark, completed tasks and where they sit, past events dimmed, Hebrew dates); the
// rest is in Settings ("All settings"). Every choice is this device's own, as in Settings, and takes effect at once.
// anchor: the button it opens under (its end lines up with the button's end).
const props = defineProps({ anchor: Object });
const emit = defineEmits(["close", "settings"]);
const pos = ref({});
const pop = ref(null);
const MODES = [["light", "Light", "sun"], ["dark", "Dark", "moon"], ["auto", "Like the device", "auto"], ["schedule", "By the clock", "clock"]];
const HEB = [["", "Off"], ["en", "English"], ["he", "עברית"]];

onMounted(() => {
  const r = props.anchor?.getBoundingClientRect?.() ?? { left: innerWidth - 60, right: innerWidth - 16, bottom: 60 };
  const W = Math.min(300, innerWidth - 16);
  const rtl = document.dir === "rtl";
  // under the button, its end at the button's end (its start, right to left), kept inside the window
  const left = rtl ? r.left : r.right - W;
  pos.value = { width: W + "px", top: r.bottom + 6 + "px", left: Math.max(8, Math.min(left, innerWidth - W - 8)) + "px" };
  pop.value?.querySelector("button, input")?.focus({ preventScroll: true });
});
useBack(() => true, () => emit("close"));
// a press outside closes it, and only that (as the date picker: PeriodPicker.vue)
function outside() {
  const eat = (e) => { e.preventDefault(); e.stopPropagation(); };
  addEventListener("click", eat, { capture: true, once: true });
  addEventListener("pointerup", () => setTimeout(() => removeEventListener("click", eat, { capture: true })), { capture: true, once: true });
  emit("close");
}
function keys(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); emit("close"); } }
</script>
<template>
  <div class="pm-catch pp-catch" @pointerdown.self="outside">
    <div ref="pop" class="qs pp glass-pop" role="dialog" aria-label="Quick settings" :style="pos" @keydown="keys">
      <div class="qs-row">
        <span class="qs-l">Appearance</span>
        <div class="seg qs-modes" role="radiogroup" aria-label="Light or dark">
          <button v-for="m in MODES" :key="m[0]" type="button" role="radio" :class="{ on: theme.mode === m[0] }" :aria-checked="theme.mode === m[0]" :aria-label="m[1]" :data-tip="m[1]" @click="theme.mode = m[0]"><Icon :name="m[2]" :size="16" /></button>
        </div>
      </div>
      <label class="qs-row qs-tog">
        <span class="qs-l">Show tasks</span>
        <input type="checkbox" class="switch" :checked="showTasks" @change="setShowTasks($event.target.checked)" />
      </label>
      <label class="qs-row qs-tog" :class="{ off: !showTasks }">
        <span class="qs-l">Show completed tasks</span>
        <input type="checkbox" class="switch" :disabled="!showTasks" :checked="showDone" @change="setShowDone($event.target.checked)" />
      </label>
      <div class="qs-row qs-sub" :class="{ off: !showTasks || !showDone }">
        <span class="qs-l">Show them</span>
        <div class="seg" role="radiogroup" aria-label="Show completed tasks on">
          <button type="button" role="radio" :disabled="!showTasks || !showDone" :class="{ on: doneBy === 'due' }" :aria-checked="doneBy === 'due'" @click="setDoneBy('due')">On due date</button>
          <button type="button" role="radio" :disabled="!showTasks || !showDone" :class="{ on: doneBy === 'at' }" :aria-checked="doneBy === 'at'" @click="setDoneBy('at')">When done</button>
        </div>
      </div>
      <label class="qs-row qs-tog">
        <span class="qs-l">Dim past events</span>
        <input type="checkbox" class="switch" :checked="dimPast" @change="setDimPast($event.target.checked)" />
      </label>
      <div class="qs-row">
        <span class="qs-l">Hebrew dates</span>
        <div class="seg" role="radiogroup" aria-label="Hebrew dates">
          <button v-for="[v, l] in HEB" :key="v" type="button" role="radio" :class="{ on: hebrewDays === v }" :aria-checked="hebrewDays === v" @click="setHebrewDays(v)">{{ l }}</button>
        </div>
      </div>
      <div class="qs-foot">
        <span class="qs-note">This device only</span>
        <button type="button" class="btn ghost sm" @click="emit('settings')"><Icon name="settings" :size="15" />All settings</button>
      </div>
    </div>
  </div>
</template>
<style>
/* (the popup's look and motion are the date picker's: .pp, PeriodPicker.vue; it grows from the button's corner) */
.qs { position: fixed; display: grid; gap: 2px; padding: 8px 10px; border-radius: var(--r-md); transform-origin: top right; }
.qs:dir(rtl) { transform-origin: top left; }
/* solid, so the calendar under it never shows through its words (as the week review: WeekReview.vue) */
.qs.glass-pop { background: var(--s1); -webkit-backdrop-filter: none; backdrop-filter: none; }
.qs-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 40px; }
.qs-l { min-width: 0; font-size: var(--fs-body); color: var(--tx); }
.qs-tog { cursor: pointer; }
.qs-row .seg { flex: none; }
.qs-row .seg > button { height: 28px; padding-inline: 9px; font-size: var(--fs-small); }
.qs-modes > button { width: 32px; padding: 0; justify-content: center; }
/* how completed tasks show belongs to the switch above it: a step in, and faint while they're hidden */
.qs-sub { min-height: 36px; padding-inline-start: 12px; }
.qs-sub .qs-l { color: var(--tx2); font-size: var(--fs-small); }
.qs-sub.off, .qs-tog.off { opacity: .45; }
.qs-sub.off button, .qs-tog.off, .qs-tog.off .switch { cursor: default; }
.qs-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; padding-top: 8px; border-top: 1px solid var(--ol); }
.qs-note { font-size: var(--fs-small); color: var(--tx2); }
.qs-foot > .btn { margin-inline-end: -8px; } /* (its words line up with the switches above, not its padding) */
@media (pointer: coarse) { .qs-row { min-height: 44px; } .qs-row .seg > button { height: 32px; } }
</style>
