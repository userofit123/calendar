<script setup>
import PrioreMark from "./PrioreMark.vue";
import PriorePlace from "../priore/PriorePlace.vue";
import { clockNow as now } from "../../core/today.js";
import { colorOf, isLong, span, timeOf } from "../../lib/calendar.js";
import { isPrioreEvent } from "../../lib/priore.js";

// What the search found, in the view's place: what's coming up, then what was. search: what useSearch gives.
const props = defineProps({ search: Object });
const emit = defineEmits(["open"]);
const { sq, pool, poolState, foundEl, foundCount, foundGroups } = props.search;
const foundDate = (e) => new Date(span(e).s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: new Date(span(e).s).getFullYear() === new Date(now.value).getFullYear() ? undefined : "numeric" });
</script>

<template>
  <div ref="foundEl" class="cal-agenda cal-found" aria-live="polite">
    <p v-if="poolState === 'off'" class="cal-quiet">Can't reach the calendar server to search.</p>
    <p v-else-if="!sq.trim()" class="cal-quiet">Type a name, a place or a word from the notes. It looks half a year back and a year ahead.</p>
    <p v-else-if="poolState === 'wait' && !pool" class="cal-quiet w-loading"><i class="sk" /><i class="sk" /><i class="sk" /></p>
    <p v-else-if="!foundCount" class="cal-quiet">Nothing matches “{{ sq.trim() }}”.</p>
    <template v-else>
      <p class="cal-count">{{ foundCount }} {{ foundCount === 1 ? "event" : "events" }}<template v-if="poolState === 'wait'"> · still reading</template></p>
      <section v-for="g in foundGroups" :key="g.id" class="cf-group">
        <h4>{{ g.label }}</h4>
        <div class="ca-list">
          <button v-for="(e, i) in g.list" :key="i" class="ca-ev cf-ev" :style="{ '--c': colorOf(e.color) }" @click="emit('open', e)">
            <span class="ca-t"><b>{{ foundDate(e) }}</b>{{ isLong(e) ? (e.task ? "Due" : "All day") : timeOf(span(e).s) }}</span>
            <span class="ca-n"><b dir="auto"><PrioreMark v-if="isPrioreEvent(e)" :size="14" />{{ e.title || "(No title)" }}</b><PriorePlace v-if="e.place" :place="e.place" /><small v-else-if="e.where" dir="auto">{{ e.where }}</small></span>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
