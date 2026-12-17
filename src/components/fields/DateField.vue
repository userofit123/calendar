<script setup>
import { computed, ref } from "vue";
import Icon from "../Icon.vue";
import FieldPop from "./FieldPop.vue";
import MonthGrid from "../calendar/MonthGrid.vue";
import { addMonths, dayKey, fromKey, startOfDay } from "../../lib/calendar.js";

// A day in a form: the day it holds, and pressed, the month in a popup inside the app, like the clock's
// calendar, to pick another. The arrows move between days and Page Up and Down a month, Enter picks, Escape closes.
// v-model is the day as "2026-12-17"; min: the first day that can be picked, in the same form; label: its name.
const props = defineProps({ modelValue: String, min: String, label: String });
const emit = defineEmits(["update:modelValue"]);
const btn = ref(null), open = ref(false);
const day = computed(() => fromKey(props.modelValue));
const first = computed(() => fromKey(props.min));
const text = computed(() => (day.value == null ? "" : new Date(day.value).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" })));
const month = ref(startOfDay(Date.now()));
const monthTitle = computed(() => new Date(month.value).toLocaleDateString([], { month: "long", year: "numeric" }));
function show() { month.value = day.value ?? startOfDay(Date.now()); open.value = true; }
function close(refocus) { open.value = false; if (refocus) btn.value?.focus(); }
function pick(d) {
  if (first.value != null && d < first.value) return;
  emit("update:modelValue", dayKey(d));
  close(true);
}
</script>

<template>
  <button ref="btn" type="button" class="pf" :aria-label="`${label}, ${text}`" aria-haspopup="dialog" :aria-expanded="open"
    @click="open ? close(false) : show()" @keydown.down.prevent="open || show()">
    <span>{{ text }}</span><Icon name="calendar" :size="16" />
  </button>
  <FieldPop v-if="open" :anchor="btn" :width="300" :label="label" class="pf-cal" focus=".mg-day[tabindex='0']" @close="close">
    <div class="cal-minihead">
      <b aria-live="polite">{{ monthTitle }}</b>
      <button type="button" class="ib sm" aria-label="Month before" @click="month = addMonths(month, -1)"><Icon name="chevronl" :size="16" /></button>
      <button type="button" class="ib sm" aria-label="Month after" @click="month = addMonths(month, 1)"><Icon name="chevron" :size="16" /></button>
    </div>
    <MonthGrid :month="month" :events="[]" :selected="day" :min="first" compact @move="(d) => (month = d)" @pick="pick" />
  </FieldPop>
</template>

<style>
.pf-cal { gap: 6px; padding: 10px; border-radius: var(--r-lg); }
/* on a phone each day is a finger's width tall */
html.phone .pf-cal .mg.compact .mg-day { min-height: 44px; }
</style>
