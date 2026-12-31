<script setup>
import { ref, watch, nextTick } from "vue";
import { asking, answer } from "../core/ask.js";
import { useBack } from "../core/back.js";
import { keepTab } from "../core/focus.js";

// The "are you sure?" window. Escape, Back or a tap outside means no.
useBack(() => asking.open, () => answer(false));
// The autofocus attribute only works for what is on the page when it loads: focus the button when it opens.
const yes = ref(null);
// Focus goes back where it was when the dialog closes.
let before = null;
watch(() => asking.open && asking.title, async (open) => {
  if (!open) { if (before?.isConnected) before.focus({ preventScroll: true }); before = null; return; }
  before ??= document.activeElement;
  await nextTick();
  yes.value?.focus();
}, { flush: "post" });
</script>

<template>
  <Transition name="ask">
    <div v-if="asking.open" class="ask-catch" @pointerdown.self="answer(false)">
      <div class="ask glass-pop" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" :aria-describedby="asking.text ? 'ask-d' : null" @keydown.tab="keepTab">
        <h2 id="ask-t">{{ asking.title }}</h2>
        <p v-if="asking.text" id="ask-d" class="muted">{{ asking.text }}</p>
        <div class="ask-btns">
          <button class="btn ghost" @click="answer(false)">Cancel</button>
          <button ref="yes" class="btn filled" :class="{ danger: asking.danger }" @click="answer(true)">{{ asking.yes }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>
