<script setup>
import Icon from "../Icon.vue";
import PrioreMark from "./PrioreMark.vue";
import PriorePlace from "../priore/PriorePlace.vue";
import { dimmed } from "../../core/viewPrefs.js";
import { addDays, colorOf, countText, dayOfSpan, isLong, span, timeOn } from "../../lib/calendar.js";
import { isPrioreEvent } from "../../lib/priore.js";

// The list: every day with something on it, one under the other, and a line for a month with nothing.
// list: its days and its scrolling (useList); cal: what useEvents gives; today: today's day.
const props = defineProps({ list: Object, cal: Object, today: Number });
const emit = defineEmits(["open", "new"]);
const { listEl, rowsEl, days, scrolled, letGo } = props.list, { state, writable, dayCount } = props.cal;
const longText = (e, d) => { const [n, of] = dayOfSpan(e, d); return of > 1 ? `Day ${n} of ${of}` : "All day"; };
const dayName = (d) => d === props.today ? "Today" : d === addDays(props.today, 1) ? "Tomorrow" : new Date(d).toLocaleDateString(undefined, { weekday: "long" });
</script>

<template>
  <div ref="listEl" class="cal-agenda" @scroll.passive="scrolled()" @wheel.passive="letGo" @touchmove.passive="letGo" @pointerdown="letGo">
    <p v-if="state === 'wait' && !days.length" class="cal-quiet w-loading"><i class="sk" /><i class="sk" /><i class="sk" /></p>
    <div v-else-if="state === 'ok' && !days.length" class="cal-quiet cal-none">
      <p>Nothing in the next 60 days.</p>
      <button v-if="writable.length" class="btn tonal sm" @click="emit('new')"><Icon name="plus" :size="15" />New event</button>
    </div>
    <div ref="rowsEl">
    <template v-for="(g, gi) in days" :key="g.d">
    <section v-if="g.none" class="ca-day ca-month" :data-day="g.d">
      <h4><span>{{ new Date(g.d).toLocaleDateString(undefined, { month: 'long', year: new Date(g.d).getFullYear() === new Date(today).getFullYear() ? undefined : 'numeric' }) }}</span></h4>
      <p class="ca-none">Nothing this month</p>
    </section>
    <section v-else class="ca-day" :class="{ today: g.d === today }" :data-day="g.d" :style="{ '--rows': g.list.length, '--places': g.places }">
      <h4><b>{{ new Date(g.d).getDate() }}</b><span>{{ dayName(g.d) }}<small v-if="g.d === today || gi === 0 || new Date(days[gi - 1].d).getMonth() !== new Date(g.d).getMonth()">{{ new Date(g.d).toLocaleDateString(undefined, { month: 'long', day: g.d === today ? 'numeric' : undefined, year: new Date(g.d).getFullYear() === new Date(today).getFullYear() ? undefined : 'numeric' }) }}</small><em class="day-cnt">{{ countText(dayCount(g.d)) }}</em></span></h4>
      <div class="ca-list">
        <p v-if="!g.list.length" class="ca-none">Nothing today</p>
        <button v-for="(e, i) in g.list" :key="i" class="ca-ev" :class="{ done: e.task && e.done, past: dimmed(span(e).e) }" :style="{ '--c': colorOf(e.color) }" @click="emit('open', e)">
          <span class="ca-t">{{ isLong(e) ? (e.task ? (e.done ? "Done" : "Due") : longText(e, g.d)) : timeOn(e, g.d) }}</span>
          <span class="ca-n"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="14" />{{ e.title || "(No title)" }}</b><PriorePlace v-if="e.place" :place="e.place" /><small v-else-if="e.where" dir="auto">{{ e.where }}</small></span>
        </button>
      </div>
    </section>
    </template>
    </div>
  </div>
</template>
