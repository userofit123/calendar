<script setup>
import { nextTick, onMounted, onUnmounted, ref } from "vue";
import { usePlace } from "../../core/popPlace.js";
import { useBack } from "../../core/back.js";

// The popup a form field opens: the day and time pickers and the lists that stand in for the browser's own.
// The browser's pickers open as separate windows that hang outside the app; this one is drawn in the page, so it stays
// inside the app and has its look. It opens under the field (over it when there is more room above), at least as wide
// as the field, `width` and its own content (a choice and its tick never cut), lined up with the field's start, or with
// its end when it is wider than the room after the start (as the browser's menus do), kept 8px inside the screen, no
// taller than the room it has: on a phone that room ends at the bar under the app (or the on-screen keyboard), not under it.
// Its place, and staying on its field: core/popPlace.js.
// A press outside it and its field, Escape or Back closes it (close(true) on Escape: the focus goes back to the field).
// Tab goes through it as if it sat right after its field: past its last control the focus goes back to the field and on
// to what follows it; Shift+Tab before its first control goes back to the field. Either way it closes (close(true)).
// focus: what in it takes the focus when it opens (none: the field keeps it, as the time picker's typing does).
const props = defineProps({ anchor: Object, width: Number, label: String, role: { type: String, default: "dialog" }, focus: String });
const emit = defineEmits(["close"]);
defineOptions({ inheritAttrs: false });
const pop = ref(null), up = usePlace(pop, () => ({ anchor: props.anchor, width: props.width }));
const outside = (e) => { if (!pop.value?.contains(e.target) && !props.anchor?.contains(e.target)) emit("close", false); };
// the focus leaving for something else on the page (a press on it) closes it too
function left(e) { if (e.relatedTarget && !pop.value?.contains(e.relatedTarget) && !props.anchor?.contains(e.relatedTarget)) emit("close", false); }
// Tab at its edges: the field takes the focus back (before the Tab moves on from it, going forward)
function tab(e) {
  const all = [...pop.value.querySelectorAll("button, input, [tabindex]")].filter((x) => x.tabIndex >= 0 && !x.disabled);
  const i = all.indexOf(document.activeElement);
  if (e.shiftKey ? i > 0 : i >= 0 && i < all.length - 1) return;
  if (e.shiftKey) e.preventDefault();
  emit("close", true);
}
onMounted(async () => {
  addEventListener("pointerdown", outside, true);
  await nextTick();
  if (props.focus) pop.value?.querySelector(props.focus)?.focus({ preventScroll: true });
});
onUnmounted(() => { removeEventListener("pointerdown", outside, true); });
useBack(() => true, () => emit("close", false));
defineExpose({ el: pop });
</script>

<template>
  <Teleport to="body">
    <div ref="pop" class="fp pop-fit glass-pop" :class="{ up }" :role="role" :aria-label="label" v-bind="$attrs" @keydown.esc.prevent.stop="emit('close', true)" @keydown.tab="tab" @focusout="left">
      <slot />
    </div>
  </Teleport>
</template>

<style>
.fp { position: fixed; z-index: var(--z-menu); box-sizing: border-box; width: max-content; max-width: calc(100vw - 16px); display: grid; align-content: start; padding: 6px; border-radius: var(--r-md);
  transform-origin: var(--fp-ox, 50%) top; animation: fp-in var(--d-s) var(--ease-out) both; }
/* its choices are read over the form they belong to, often lines of text: a solid ground. The frost of the other floating
   surfaces (.glass-pop: 78% ground with the glass cards) let the rows behind show through, sharp, between its own. */
.fp.glass-pop { background: var(--bg); -webkit-backdrop-filter: none; backdrop-filter: none; }
.fp.up { transform-origin: var(--fp-ox, 50%) bottom; --fp-dy: 4px; }
@keyframes fp-in { from { opacity: 0; transform: translateY(var(--fp-dy, -4px)) scale(.98); } }
html[data-motion="off"] .fp { animation: none; }
@media (prefers-reduced-motion: reduce) { .fp { animation-name: fp-fade; } }
@keyframes fp-fade { from { opacity: 0; } }
/* a row to pick in it: the context menu's rows, the one chosen marked with a tick */
.fp-opt { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 12px; border: 0; border-radius: max(2px, calc(var(--r-md) - 6px)); background: none;
  color: var(--tx); font: inherit; text-align: start; cursor: pointer; transition: background-color var(--d-hover) ease; }
.fp-opt > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fp-opt .icon { color: var(--acc); flex: none; }
.fp-opt[aria-selected="true"] { font-weight: var(--fw-medium); }
.fp-opt.on { background: color-mix(in srgb, var(--acc) 16%, transparent); }
@media (hover: hover) and (pointer: fine) { .fp-opt:hover { background: color-mix(in srgb, var(--acc) 16%, transparent); } }
html.phone .fp-opt { min-height: 44px; }

/* the field that opens it: looks like the text fields around it, its value and an icon at the end */
.pf { display: flex; align-items: center; gap: 8px; width: 100%; height: 42px; padding: 0 12px 0 14px; border-radius: var(--r-sm); border: 1px solid var(--ol);
  background: var(--s1); color: var(--tx); font: inherit; font-size: var(--fs-body); text-align: start; cursor: pointer;
  transition: border-color var(--d-hover) ease, box-shadow var(--d-hover) ease; }
.pf > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pf .icon { color: var(--tx2); flex: none; }
.pf:focus-visible, .pf[aria-expanded="true"] { outline: none !important; border-color: var(--acc); box-shadow: 0 0 0 3px color-mix(in srgb, var(--acc) 22%, transparent); }
</style>
