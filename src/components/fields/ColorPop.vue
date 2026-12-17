<script setup>
import { computed, ref } from "vue";
import FieldPop from "./FieldPop.vue";

// Any colour, in place of the system's colour window, which opens outside the app: a popup under the swatch
// with a square for how strong and how light the colour is, a strip of every hue under it, and its code to type or
// paste. Every move shows the colour at once (update:modelValue); closing it (a press outside, Escape, Back) keeps it.
// The square and the strip work with a finger or the mouse (press and drag) and with the arrows (Shift: bigger steps).
const props = defineProps({ anchor: Object, modelValue: String, label: String });
const emit = defineEmits(["update:modelValue", "close"]);

// the colour as hue (0-360), saturation and brightness (0-1); a code that isn't one leaves it as it was
function fromHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}
function toHex({ h, s, v }) {
  const f = (k) => { const c = (k + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(c, 4 - c, 1)))); };
  return "#" + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const hsv = ref(fromHex(props.modelValue) ?? { h: 225, s: 0.72, v: 0.87 });
const hex = computed(() => toHex(hsv.value));
const typed = ref(hex.value);
function set(patch) {
  hsv.value = { ...hsv.value, ...patch };
  typed.value = hex.value;
  emit("update:modelValue", hex.value);
}
function type(v) {
  typed.value = v;
  const c = fromHex(v.trim());
  if (c) { hsv.value = c; emit("update:modelValue", hex.value); }
}
const clamp = (x) => Math.min(1, Math.max(0, x));
// pressed and dragged: where the pointer is in the square or along the strip, as 0-1 across and down
function drag(e, to) {
  const el = e.currentTarget, at = (ev) => { const r = el.getBoundingClientRect(); to(clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height)); };
  el.setPointerCapture(e.pointerId);
  el.focus({ preventScroll: true });
  at(e);
  el.onpointermove = at;
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; };
}
const STEP = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
function keyArea(e) {
  const d = STEP[e.key];
  if (!d) return;
  e.preventDefault();
  const k = e.shiftKey ? 0.1 : 0.01;
  set({ s: clamp(hsv.value.s + d[0] * k), v: clamp(hsv.value.v + d[1] * k) });
}
function keyHue(e) {
  const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
  if (!d) return;
  e.preventDefault();
  set({ h: Math.min(360, Math.max(0, hsv.value.h + d * (e.shiftKey ? 10 : 1))) });
}
</script>

<template>
  <FieldPop :anchor="anchor" :width="232" :label="label" focus=".clr-sv" @close="emit('close', $event)">
    <div class="clr">
      <div class="clr-sv" role="slider" tabindex="0" aria-label="How strong and how light" :aria-valuetext="`${Math.round(hsv.s * 100)}% strong, ${Math.round(hsv.v * 100)}% light`"
        :style="{ '--h': hsv.h }" @pointerdown="drag($event, (x, y) => set({ s: x, v: 1 - y }))" @keydown="keyArea">
        <i :style="{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%', background: hex }" />
      </div>
      <div class="clr-hue" role="slider" tabindex="0" aria-label="Hue" aria-valuemin="0" aria-valuemax="360" :aria-valuenow="Math.round(hsv.h)"
        @pointerdown="drag($event, (x) => set({ h: x * 360 }))" @keydown="keyHue">
        <i :style="{ left: hsv.h / 3.6 + '%', background: `hsl(${hsv.h} 100% 50%)` }" />
      </div>
      <label class="clr-code"><span class="clr-dot" :style="{ background: hex }" />
        <input :value="typed" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Colour code" @input="type($event.target.value)" @blur="typed = hex" @keydown.enter.prevent="emit('close', true)" />
      </label>
    </div>
  </FieldPop>
</template>

<style>
.clr { display: grid; gap: 12px; padding: 4px; }
/* the square: the hue on the right, white on the left, black at the bottom */
.clr-sv { position: relative; height: 140px; border-radius: max(2px, calc(var(--r-md) - 8px)); cursor: crosshair; touch-action: none; outline: none;
  background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(var(--h) 100% 50%)); }
.clr-hue { position: relative; height: 14px; border-radius: 999px; cursor: pointer; touch-action: none; outline: none;
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
/* the handle on each: a ring in the colour it points at, a little bigger while it is held */
:is(.clr-sv, .clr-hue) > i { position: absolute; top: 50%; width: 18px; height: 18px; border-radius: 50%; translate: -50% -50%; pointer-events: none;
  box-shadow: 0 0 0 2px #fff, 0 1px 4px 2px #0005; transition: scale var(--d-hover) var(--ease-out); }
:is(.clr-sv, .clr-hue):active > i { scale: 1.15; }
html.kbd :is(.clr-sv, .clr-hue):focus-visible > i { box-shadow: 0 0 0 2px #fff, 0 0 0 5px var(--acc); }
.clr-code { display: flex; align-items: center; gap: 10px; }
.clr-dot { flex: none; width: 28px; height: 28px; border-radius: 50%; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 14%, transparent); }
/* the code field fills the row the popup's width gives it; it doesn't widen the popup */
.clr-code input { flex: 1; width: 0; min-width: 0; height: 36px; font-variant-numeric: tabular-nums; text-transform: lowercase; }
html.phone .clr-sv { height: 160px; }
html.phone .clr-hue { height: 22px; }
html.phone :is(.clr-sv, .clr-hue) > i { width: 24px; height: 24px; }
</style>
