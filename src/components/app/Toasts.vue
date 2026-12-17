<script setup>
import { notes, dismissToast } from "../../stores/notes.js";
import Icon from "../Icon.vue";

// Short pop-ups in the corner (stores/notes.js): the newest at the top, each with its own action and a close button.
function act(n) { n.action?.run?.(); dismissToast(n.id); }
</script>

<template>
  <div class="toasts" role="status" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="n in [...notes.toasts].reverse()" :key="n.id" class="toast glass-pop" :class="n.level">
        <Icon :name="n.level === 'warn' ? 'info' : 'calendar'" :size="18" class="t-ic" />
        <div class="t-txt"><b>{{ n.title }}</b><span v-if="n.message">{{ n.message }}</span></div>
        <button v-if="n.action" class="btn sm tonal t-act" @click="act(n)">{{ n.action.label }}</button>
        <button class="ib sm t-x" aria-label="Dismiss" @click="dismissToast(n.id)"><Icon name="close" :size="16" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>
