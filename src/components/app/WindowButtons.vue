<script setup>
import { reactive, onMounted } from "vue";
import { desktopApp } from "../../core/desktopApp.js";

// The installed desktop app's window buttons (it has no system title bar: desktop/main.js, frame: false). They sit at
// the very end of the app's top bar, after its own buttons, on every screen (fixed over the app; the bar keeps room for
// them, calendar.css: html.frameless). Minimise, maximise (restore when maximised) and close, as the system's do.
const st = reactive(desktopApp?.winState?.() ?? { max: false, focused: true });
onMounted(() => desktopApp?.on?.("win-state", (s) => Object.assign(st, s)));
const act = (a) => desktopApp?.win?.(a);
</script>

<template>
  <div v-if="desktopApp?.frameless" class="winbtns" :class="{ blur: !st.focused }">
    <button type="button" aria-label="Minimise" title="Minimise" @click="act('minimize')">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 8.5h9" /></svg>
    </button>
    <button type="button" :aria-label="st.max ? 'Restore' : 'Maximise'" :title="st.max ? 'Restore' : 'Maximise'" @click="act('maximize')">
      <svg v-if="st.max" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5.5 5.5V3.5h7v7h-2M3.5 5.5h7v7h-7z" /></svg>
      <svg v-else viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 3.5h9v9h-9z" /></svg>
    </button>
    <button type="button" class="winbtn-close" aria-label="Close" title="Close" @click="act('close')">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
    </button>
  </div>
</template>
