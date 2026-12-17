<script setup>
import { ref, watch, nextTick } from "vue";
import { asking, answer } from "../core/ask.js";
import { useBack } from "../core/back.js";

// The "are you sure?" window. Escape, Back or a tap outside means no.
useBack(() => asking.open, () => answer(false));
// The autofocus attribute only works for what is on the page when it loads: focus the box (or the button) when it opens.
const input = ref(null), yes = ref(null);
// Focus goes back where it was when the dialog closes.
let before = null;
watch(() => asking.open && asking.title, async (open) => {
  if (!open) { if (before?.isConnected) before.focus({ preventScroll: true }); before = null; return; }
  before ??= document.activeElement;
  await nextTick();
  const el = asking.input !== null ? input.value : yes.value;
  el?.focus();
  if (el === input.value) el?.select();
}, { flush: "post" });
// Tab stays inside the dialog while it is open.
function trap(e) {
  const all = [...e.currentTarget.querySelectorAll("input, button:not([disabled])")];
  const i = all.indexOf(document.activeElement);
  const next = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i === all.length - 1 ? 0 : i + 1);
  e.preventDefault();
  all[next]?.focus();
}
</script>

<template>
  <Transition name="ask">
    <div v-if="asking.open" class="ask-catch" @pointerdown.self="answer(false)">
      <div class="ask glass-pop" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" :aria-describedby="asking.text ? 'ask-d' : null" @keydown.tab="trap">
        <h2 id="ask-t">{{ asking.title }}</h2>
        <p v-if="asking.text" id="ask-d" class="muted">{{ asking.text }}</p>
        <input v-if="asking.input !== null" ref="input" v-model="asking.input" class="ask-in" :placeholder="asking.placeholder" :aria-label="asking.title"
               @keydown.enter.prevent="answer(true)" />
        <div class="ask-btns">
          <button class="btn ghost" @click="answer(false)">Cancel</button>
          <button ref="yes" class="btn filled" :class="{ danger: asking.danger }" :disabled="asking.input !== null && !asking.input.trim()" @click="answer(true)">{{ asking.yes }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>
