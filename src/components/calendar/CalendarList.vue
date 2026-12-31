<script setup>
import { computed, ref } from "vue";
import Icon from "../Icon.vue";
import { call, whyNot } from "../../core/server.js";
import { save, sourceSaver } from "../../core/save.js";
import { colorOf, problemText } from "../../lib/calendar.js";
import { useListDrag } from "../../lib/listDrag.js";
import { toast } from "../../stores/notes.js";
import { GROUPS, groupOf } from "./useEvents.js";

// The side's list of calendars: shown or not, one, a group or all; their order, by dragging; and why one can't be read.
const props = defineProps({ cal: Object }); // cal: what useEvents gives
const emit = defineEmits(["manage"]);
const why = defineModel("why"); // the calendar whose reason is open
const { sources, shownSources, off, failed, pending, load, changed, forget, saveOff, refreshing, refreshAsked } = props.cal;
const manage = () => emit("manage");
const failedOf = (s) => failed.value.find((f) => f.id === s.id);
// The calendars' order (a day's whole-day events show in it): rows dragged into place in the sidebar.
const listEl = ref(null);
const srcDrag = useListDrag({
  rows: () => [...(listEl.value?.querySelectorAll(".cal-src[data-id]") ?? [])],
  drop: async (id, index) => {
    const was = sources.value, shown = shownSources.value, rest = shown.filter((x) => x.id !== id), moved = shown.find((x) => x.id === id);
    if (!moved) return;
    // (a calendar moves within its own group)
    const g = groupOf(moved), first = rest.findIndex((x) => groupOf(x) === g), after = rest.filter((x) => groupOf(x) <= g).length;
    index = Math.max(first < 0 ? after : first, Math.min(index, after));
    const next = [...rest.slice(0, index), moved, ...rest.slice(index)];
    if (next.every((x, i) => x === was[i])) return;
    sources.value = next;
    try { await call("calendar/sources/order", { method: "PUT", body: { ids: next.map((x) => x.id) } }); changed(); }
    catch (e) { sources.value = was; toast("Couldn't change the order", { message: whyNot(e), level: "warn" }); }
  },
});
// the rows as shown while dragging: the dragged one hidden in its place, a slot where it would go
const srcRows = computed(() => {
  const list = shownSources.value, x = srcDrag.drag.value, out = [];
  let n = 0, g = -1;
  for (const s of list) {
    if (groupOf(s) !== g) { g = groupOf(s); out.push({ head: GROUPS[g]?.[1] ?? "Other", key: "h" + g, kind: GROUPS[g]?.[0] }); }
    if (x && s.id !== x.id && n++ === x.index) out.push({ slot: true });
    out.push({ s, lifted: x && s.id === x.id });
  }
  if (x && x.index >= n) out.push({ slot: true });
  return out;
});
const noToggle = (e) => { if (srcDrag.quiet()) { e.preventDefault(); e.stopPropagation(); } };
// whether a calendar shows, with the switches over it: greyed out while one of them is off
const mutedSrc = (s) => off.value.all || off.value.kinds.includes(s.kind);
const saveSource = sourceSaver(() => sources.value);
const shownSaved = async (work) => { if (await save(work, { title: "Couldn't change that" })) { load(); forget(); } };
const toggleAll = () => shownSaved(saveOff({ all: !off.value.all }, { was: off.value }));
function toggleKind(k) {
  const on = off.value.kinds.includes(k);
  shownSaved(saveOff(({ kinds }) => ({ kinds: on ? kinds.filter((x) => x !== k) : [...new Set([...kinds, k])] }), { was: off.value }));
}
const toggleSource = (s) => shownSaved(saveSource(s, { hidden: !s.hidden }));

</script>

<template>
  <section ref="listEl" class="cal-list" aria-labelledby="cal-yours">
    <div class="cal-list-head">
      <h3 id="cal-yours">Calendars</h3>
      <input v-if="sources?.length" type="checkbox" class="switch sm" :checked="!off.all" aria-label="Show all calendars" data-tip="All calendars" @change="toggleAll" />
    </div>
    <p v-if="!sources" class="w-loading"><i class="sk" /><i class="sk" /></p>
    <template v-for="{ s, slot, lifted, head, key, kind } in srcRows" :key="slot ? 'slot' : head ? key : s.id">
      <div v-if="head" class="cal-group" :class="{ muted: off.all }">
        <h4>{{ head }}</h4>
        <input v-if="kind" type="checkbox" class="switch sm" :checked="!off.kinds.includes(kind)" :aria-label="`Show ${head}`" @change="toggleKind(kind)" />
      </div>
      <div v-else-if="slot" class="cal-slot" data-list-slot aria-hidden="true"></div>
      <template v-else>
      <div class="cal-src" :data-id="s.id" :class="{ off: s.hidden, muted: mutedSrc(s), lifted }" title="Drag to change the order" @pointerdown="srcDrag.down(s.id, $event)" @click.capture="noToggle">
        <label>
          <input type="checkbox" :checked="!s.hidden" @change="toggleSource(s)" :style="{ '--c': colorOf(s.color) }" />
          <span dir="auto">{{ s.name }}</span>
        </label>
        <i v-if="!s.hidden && !mutedSrc(s) && pending.includes(s.id)" class="cal-spin" role="img" :aria-label="`${s.name} is loading`"></i>
        <button v-else-if="failedOf(s)" class="ib cal-warn" :aria-expanded="why === s.id" :aria-controls="`cal-why-${s.id}`"
          :aria-label="`${s.name}: ${problemText(failedOf(s), s).title}. Show why`" :data-tip="problemText(failedOf(s), s).title"
          @click="why = why === s.id ? null : s.id"><Icon name="info" :size="15" /></button>
      </div>
      <div v-if="why === s.id && failedOf(s)" :id="`cal-why-${s.id}`" class="cal-why" role="note">
        <b>{{ problemText(failedOf(s), s).title }}</b>
        <p>{{ problemText(failedOf(s), s).fix }}</p>
        <button class="btn ghost sm" @click="manage">Change calendars</button>
      </div>
      </template>
    </template>
    <button class="btn ghost sm" @click="manage"><Icon name="plus" :size="15" />Add or change calendars</button>
    <button v-if="sources?.length" class="btn ghost sm cal-side-refresh" :class="{ spin: refreshing }" :aria-busy="refreshing" @click="refreshAsked"><Icon name="refresh" :size="15" />{{ refreshing ? "Refreshing all calendars…" : "Refresh all calendars" }}</button>
  </section>
</template>
