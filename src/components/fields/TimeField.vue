<script setup>
import { hourOpts } from "../../lib/calendar.js";
import { computed, nextTick, ref, useId, watch } from "vue";
import Icon from "../Icon.vue";
import FieldPop from "./FieldPop.vue";
import { readTime as read } from "../../lib/typedTime.js";

// A time in a form: typed ("9:30", "930", "9:30 pm", "21:30"; what it reads: lib/typedTime.js) or picked from a list of the day's quarter hours
// in a popup inside the app. Pressed or Arrow Down opens the list at the time it holds; the arrows move in it, Enter
// picks, Escape closes it. What's typed counts when the field is left or Enter is pressed; something that isn't a time
// goes back to the time it held. A press on its frame or clock is a press on the field. v-model is the time as "09:30";
// label: its name.
const props = defineProps({ modelValue: String, label: String });
const emit = defineEmits(["update:modelValue"]);
const pad = (n) => String(n).padStart(2, "0");
const SLOTS = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`);
const show = (v) => { const [h, m] = (v ?? "").split(":").map(Number); return Number.isFinite(m) ? new Date(2000, 0, 1, h, m).toLocaleTimeString([], { ...hourOpts, hour: "numeric", minute: "2-digit" }) : ""; };
const id = useId();
const field = ref(null), pop = ref(null), open = ref(false), at = ref(-1);
const text = ref(show(props.modelValue));
watch(() => props.modelValue, (v) => (text.value = show(v)));
// the quarter hour at or just before a time
const near = (v) => (v ? Math.max(0, SLOTS.findLastIndex((s) => s <= v)) : -1);
async function reveal(center) {
  await nextTick();
  const box = pop.value?.el, o = box?.querySelector(`#${CSS.escape(id)}-${at.value}`);
  if (!o) return;
  if (center) box.scrollTop = o.offsetTop - box.clientHeight / 2 + o.offsetHeight / 2;
  else o.scrollIntoView({ block: "nearest" });
}
function openList() { if (open.value) return; at.value = near(read(text.value) ?? props.modelValue); open.value = true; reveal(true); }
function close() { open.value = false; }
function commit() {
  if (text.value === show(props.modelValue)) return;
  const v = read(text.value);
  if (v) emit("update:modelValue", v);
  text.value = show(v ?? props.modelValue);
}
function pick(v) { emit("update:modelValue", v); text.value = show(v); close(); }
function typed() { if (!open.value) return; const v = read(text.value); if (v) { at.value = near(v); reveal(true); } }
function key(e) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!open.value) return openList();
    at.value = Math.min(SLOTS.length - 1, Math.max(0, at.value + (e.key === "ArrowDown" ? 1 : -1)));
    reveal(false);
  } else if (e.key === "Enter") {
    if (open.value) { e.preventDefault(); pick(SLOTS[at.value]); } else commit(); // closed: Enter still sends the form, with what's typed
  } else if (e.key === "Escape" && open.value) {
    e.preventDefault(); e.stopPropagation();
    text.value = show(props.modelValue);
    close();
  } else if (e.key === "Tab") { commit(); close(); }
}
const active = computed(() => (open.value && at.value >= 0 ? `${id}-${at.value}` : null));
</script>

<template>
  <span class="pf pf-time" :class="{ open }" @mousedown="$event.target !== field && ($event.preventDefault(), field.focus(), open ? close() : openList())">
    <input ref="field" v-model="text" class="pf-in" role="combobox" autocomplete="off" spellcheck="false" :aria-label="label" aria-autocomplete="list"
      :aria-expanded="open" :aria-controls="`${id}-list`" :aria-activedescendant="active"
      @click="open ? close() : openList()" @keydown="key" @input="typed" @blur="commit(); close()" />
    <Icon name="clock" :size="16" />
  </span>
  <FieldPop v-if="open" ref="pop" :anchor="field?.parentElement" role="presentation" class="pf-times" @mousedown.prevent @close="close">
    <div :id="`${id}-list`" role="listbox" :aria-label="label">
      <div v-for="(s, i) in SLOTS" :id="`${id}-${i}`" :key="s" class="fp-opt" :class="{ on: i === at }" role="option" :aria-selected="s === modelValue"
        @click="pick(s)" @pointermove="at = i"><span>{{ show(s) }}</span><Icon v-if="s === modelValue" name="check" :size="16" /></div>
    </div>
  </FieldPop>
</template>

<style>
/* the field is typed in, so its frame is a box around the input; the focus ring is the box's */
.pf-time { cursor: text; }
.pf-time:focus-within { border-color: var(--acc); box-shadow: 0 0 0 3px color-mix(in srgb, var(--acc) 22%, transparent); }
.pf-time .pf-in { flex: 1; min-width: 0; width: 0; height: 100%; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none !important; color: inherit; font-variant-numeric: tabular-nums; }
.pf-times { max-height: min(260px, var(--fp-room, 100dvh)); }
.pf-times [role=listbox] { display: grid; }
.pf-times .fp-opt { font-variant-numeric: tabular-nums; }
</style>
