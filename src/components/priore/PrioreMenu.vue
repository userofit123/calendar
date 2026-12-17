<script setup>
import { ref, nextTick } from "vue";
import Icon from "../Icon.vue";
import { useBack } from "../../core/back.js";

// A dropdown for a Priore task's status or priority: a button showing the current choice; pressed, a small list
// opens under it (above when there's no room). options: [{ value, label, kind }], or load: an async function giving
// them (the statuses, read when first opened). variant: "pill" (a task row), "field" (the popup and forms).
const props = defineProps({ value: { default: undefined }, label: String, kind: String, options: Array, load: Function, variant: { type: String, default: "field" },
  icon: String, busy: Boolean, aria: String, placeholder: String, byLabel: Boolean, note: String, color: String, locked: Boolean });
// color: the choice's own colour (Priore's), shown as a dot. locked: the key can't change it, so it only shows.
// byLabel: the current choice is known only by its name (a task row: Priore's task list gives the status's name, not its id)
const isOn = (o) => (props.byLabel ? (o.value === null ? props.value == null : o.label === props.value) : o.value === props.value);
const emit = defineEmits(["pick"]);
const open = ref(false);
const list = ref(null);
const err = ref("");
const pos = ref({});
const btn = ref(null);
const pop = ref(null);
async function toggle() {
  if (open.value) return (open.value = false);
  const r = btn.value.getBoundingClientRect();
  const H = 280, W = Math.max(200, r.width);
  pos.value = { left: Math.max(8, Math.min(r.left, innerWidth - W - 8)) + "px", width: W + "px",
    ...(r.bottom + 6 + H > innerHeight && r.top > H ? { bottom: innerHeight - r.top + 6 + "px" } : { top: r.bottom + 6 + "px" }) };
  open.value = true; err.value = "";
  list.value = props.options ?? null;
  if (!list.value && props.load) {
    try { list.value = await props.load(); } catch { err.value = "Couldn't read the choices."; list.value = []; }
  }
  await nextTick();
  pop.value?.querySelector(".pm-it.on, .pm-it")?.focus();
}
function pick(o) { open.value = false; if (!isOn(o)) emit("pick", o); btn.value?.focus(); }
function keys(e) {
  const items = [...(pop.value?.querySelectorAll(".pm-it") ?? [])];
  const i = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown") { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); items[Math.max(0, i - 1)]?.focus(); }
  else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); open.value = false; btn.value?.focus(); }
}
useBack(() => open.value, () => (open.value = false));
</script>

<template>
  <button ref="btn" type="button" class="pm" :class="[variant, color ? null : kind, { busy, locked, empty: value == null }]" :aria-label="aria ? `${aria}: ${label}` : undefined" :aria-haspopup="locked ? undefined : 'listbox'" :aria-expanded="locked ? undefined : open"
          :disabled="busy || locked" @click.prevent.stop="toggle" @pointerdown.stop @touchstart.stop>
    <i v-if="color" class="pm-own" :style="{ background: color }" aria-hidden="true" /><Icon v-if="icon" :name="icon" :size="variant === 'pill' ? 11 : 14" class="pm-i" /><span class="pm-l" dir="auto">{{ label || placeholder }}</span><Icon v-if="!locked" name="chevron" :size="variant === 'pill' ? 10 : 12" class="pm-chev" />
  </button>
  <Teleport to="body">
    <div v-if="open" class="pm-catch" @pointerdown.self="open = false" @click.stop>
      <div ref="pop" class="pm-pop glass-pop" role="listbox" :aria-label="aria" :style="pos" @keydown="keys">
        <p v-if="!list" class="pm-wait"><i class="pm-spin" aria-hidden="true" />Loading…</p>
        <p v-else-if="err" class="pm-wait">{{ err }}</p>
        <button v-for="o in list ?? []" :key="String(o.value)" type="button" role="option" class="pm-it" :class="[o.kind, { on: isOn(o) }]" :aria-selected="isOn(o)" @click="pick(o)">
          <i class="pm-dot" aria-hidden="true" :style="o.color ? { background: o.color } : null" /><span dir="auto">{{ o.label }}</span><Icon v-if="isOn(o)" name="check" :size="14" class="pm-tick" />
        </button>
        <p v-if="note && list?.partial" class="pm-note">{{ note }}</p>
      </div>
    </div>
  </Teleport>
</template>

<style>
.pm { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; cursor: pointer; white-space: nowrap;
  transition: background-color var(--d-hover) ease, box-shadow var(--d-hover) ease, color var(--d-hover) ease; }
.pm-l { overflow: hidden; text-overflow: ellipsis; }
.pm-chev { flex: none; rotate: 90deg; opacity: .55; }
html.kbd .pm:focus-visible { box-shadow: inset 0 0 0 2px var(--acc); }
.pm.busy { opacity: .6; cursor: progress; }
.pm.locked { cursor: default; }
.pm.pill.locked { padding-inline-end: 8px; }
.pm-own { flex: none; width: 7px; height: 7px; border-radius: 50%; }
.pm.field .pm-own { width: 8px; height: 8px; }
/* in a task row: a small pill */
.pm.pill { height: 19px; padding: 0 6px 0 8px; gap: 3px; border-radius: 999px; font-size: var(--fs-label); font-weight: var(--fw-medium);
  background: color-mix(in srgb, var(--tx) 9%, transparent); color: var(--tx2); }
.pm.pill.empty { background: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 16%, transparent); color: var(--tx3); }
/* in the popup and forms: a field-sized button */
.pm.field { height: 32px; padding: 0 10px; border-radius: var(--r-sm); font-size: var(--fs-small); font-weight: var(--fw-medium);
  background: color-mix(in srgb, var(--tx) 7%, transparent); color: var(--tx); }
.pm.field.empty { color: var(--tx2); font-weight: var(--fw-regular); }
@media (hover: hover) and (pointer: fine) { .pm:not(:disabled):hover { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 28%, transparent); } }
/* colour by kind (statuses, priorities), when Priore gave no colour of its own; with one, the pill stays plain and its dot
   carries the colour, readable in light and dark */
.pm.in_progress { background: color-mix(in srgb, var(--acc) 18%, transparent); color: var(--acc); }
.pm.done { background: color-mix(in srgb, var(--up) 18%, transparent); color: var(--up); }
.pm.urgent { background: color-mix(in srgb, var(--down) 16%, transparent); color: var(--down-fg); }
.pm.high { background: color-mix(in srgb, var(--soon) 18%, transparent); color: var(--soon); }
@media (pointer: coarse) { .pm.pill { height: 26px; padding: 0 9px 0 11px; } .pm.field { height: 38px; } }

.pm-catch { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 1); }
.pm-pop { position: fixed; max-height: 280px; overflow-y: auto; padding: 6px; border-radius: var(--r-md); display: grid; gap: 2px; }
.pm-it { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; min-height: 34px; padding: 0 10px; border-radius: var(--r-sm); cursor: pointer;
  font-size: var(--fs-body); color: var(--tx); }
.pm-it span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (hover: hover) and (pointer: fine) { .pm-it:hover { background: var(--hover); } }
.pm-it:focus-visible { outline: none; background: var(--hover); box-shadow: inset 0 0 0 2px var(--acc); }
.pm-it.on { background: color-mix(in srgb, var(--acc) 12%, transparent); }
.pm-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: color-mix(in srgb, var(--tx) 30%, transparent); }
.pm-it.in_progress .pm-dot { background: var(--acc); }
.pm-it.done .pm-dot { background: var(--up); }
.pm-it.urgent .pm-dot { background: var(--down); }
.pm-it.high .pm-dot { background: var(--soon); }
.pm-it.medium .pm-dot { background: color-mix(in srgb, var(--tx) 55%, transparent); }
.pm-it:last-child:not(.on) span { color: var(--tx2); } /* "No status", "No priority" */
.pm-tick { flex: none; color: var(--acc); }
.pm-note { margin: 4px 0 0; padding: 8px 10px 4px; border-top: 1px solid var(--ol); font-size: var(--fs-label); line-height: 1.4; color: var(--tx3); }
.pm-wait { margin: 0; display: flex; align-items: center; gap: 8px; padding: 8px 10px; font-size: var(--fs-small); color: var(--tx2); }
.pm-spin { width: 13px; height: 13px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--tx) 18%, transparent); border-top-color: var(--acc); animation: spin .8s linear infinite; }
@media (pointer: coarse) { .pm-it { min-height: 44px; } }
</style>
