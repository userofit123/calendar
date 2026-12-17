<script setup>
import { computed, nextTick, ref, useId } from "vue";
import Icon from "../Icon.vue";
import FieldPop from "./FieldPop.vue";

// A choice of one, in place of the browser's own menu, which opens outside the app: the choice it holds, and
// pressed, the choices in a popup inside the app. The arrows, Home and End move in it, a letter goes to the next choice
// starting with it, Enter or Space picks, Escape closes, Tab closes and goes on from it. options: [value, label] pairs, and a plain string between
// them heads the choices after it (a group); label: its name; placeholder: what it shows when no choice is held.
// A value matches a choice as the browser's menu matched it, as text: a saved "14" still holds the choice 14.
// Closed, it is as wide as its longest choice, as the browser's menu was, unless the place it sits in stretches it.
// Its class and other attributes go on the button, so each place can keep the look its menu had.
const props = defineProps({ modelValue: null, options: Array, label: String, placeholder: String });
const emit = defineEmits(["update:modelValue"]);
defineOptions({ inheritAttrs: false });
const id = useId();
const btn = ref(null), list = ref(null), open = ref(false), at = ref(0);
const opts = computed(() => props.options.filter((o) => typeof o !== "string"));
const same = (v) => v === props.modelValue || (v != null && props.modelValue != null && String(v) === String(props.modelValue));
const held = computed(() => opts.value.findIndex(([v]) => same(v)));
const current = computed(() => opts.value[held.value]?.[1] ?? props.placeholder ?? "");
// the rows of the popup: the group heads, and each choice with its place among the choices
const rows = computed(() => { let i = 0; return props.options.map((o) => (typeof o === "string" ? { head: o } : { v: o[0], l: o[1], i: i++ })); });
async function show() {
  at.value = Math.max(0, held.value);
  open.value = true;
  await nextTick();
  list.value?.focus({ preventScroll: true });
  move(at.value);
}
function close(refocus) { open.value = false; if (refocus) btn.value?.focus(); }
function pick(v) { if (!same(v)) emit("update:modelValue", v); close(true); }
function move(to) {
  at.value = Math.min(opts.value.length - 1, Math.max(0, to));
  nextTick(() => list.value?.querySelector(`#${CSS.escape(id)}-${at.value}`)?.scrollIntoView({ block: "nearest" }));
}
function key(e) {
  const o = opts.value, n = o.length;
  if (!n) return;
  const to = { ArrowDown: at.value + 1, ArrowUp: at.value - 1, Home: 0, End: n - 1, PageDown: at.value + 8, PageUp: at.value - 8 }[e.key];
  if (to != null) { e.preventDefault(); return move(to); }
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return pick(o[at.value][0]); }
  if (e.key.length === 1 && /\S/.test(e.key)) {
    const k = e.key.toLowerCase(), i = o.findIndex((x, j) => j > at.value && String(x[1]).toLowerCase().startsWith(k));
    const from0 = o.findIndex((x) => String(x[1]).toLowerCase().startsWith(k));
    if (i >= 0 || from0 >= 0) move(i >= 0 ? i : from0);
  }
}
</script>

<template>
  <button ref="btn" type="button" class="pf" v-bind="$attrs" :aria-label="label ? `${label}, ${current}` : null" aria-haspopup="listbox" :aria-expanded="open"
    @click="open ? close(false) : show()" @keydown.down.prevent="open || show()" @keydown.up.prevent="open || show()">
    <span class="pf-v"><span>{{ current }}</span><span v-for="(l, k) in [placeholder, ...opts.map((o) => o[1])].filter((x) => x != null)" :key="k" aria-hidden="true">{{ l }}</span></span><Icon name="chevron" :size="16" class="pf-chev" />
  </button>
  <FieldPop v-if="open" :anchor="btn" role="presentation" @close="close">
    <div :id="`${id}-list`" ref="list" class="pf-list" role="listbox" tabindex="-1" :aria-label="label" :aria-activedescendant="opts.length ? `${id}-${at}` : null" @keydown="key">
      <template v-for="(r, k) in rows" :key="k">
        <div v-if="r.head" class="fp-head" role="presentation">{{ r.head }}</div>
        <div v-else :id="`${id}-${r.i}`" class="fp-opt" :class="{ on: r.i === at }" role="option" :aria-selected="r.i === held"
          @click="pick(r.v)" @pointermove="at = r.i"><span>{{ r.l }}</span><Icon v-if="r.i === held" name="check" :size="16" /></div>
      </template>
    </div>
  </FieldPop>
</template>

<style>
.pf .pf-chev { rotate: 90deg; }
/* the value, over every other choice laid in the same place unseen: they give it the width of the longest */
.pf > .pf-v { display: grid; grid-template-columns: minmax(0, 1fr); }
.pf-v > span { grid-area: 1 / 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pf-v > span + span { visibility: hidden; height: 0; }
/* a group's name over its choices, like the section names in Settings */
.fp-head { padding: 10px 12px 4px; color: var(--tx2); font-size: var(--fs-label); font-weight: var(--fw-medium); }
.fp-head:first-child { padding-top: 4px; }
.pf-list { display: grid; outline: none; }
</style>
