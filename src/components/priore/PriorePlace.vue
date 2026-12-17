<script setup>
import { computed } from "vue";
import Icon from "../Icon.vue";

// Where a Priore task is, on one line under its name, with Priore's icons: client › workspace › folder › list.
// place: { client, workspace, folder, list } (any may be missing).
const props = defineProps({ place: Object, size: { type: Number, default: 12 } });
const parts = computed(() => [["briefcase", props.place?.client], ["building", props.place?.workspace], ["folder", props.place?.folder], ["list", props.place?.list]]
  .filter(([, n]) => n));
</script>

<template>
  <small v-if="parts.length" class="pplace">
    <template v-for="([ic, n], i) in parts" :key="ic">
      <Icon v-if="i" name="chevron" :size="size - 2" class="pplace-sep" aria-hidden="true" />
      <span class="pplace-it"><Icon :name="ic" :size="size" /><bdi>{{ n }}</bdi></span>
    </template>
  </small>
</template>

<style>
.pplace { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-width: 0; color: var(--tx2); }
.pplace-it { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.pplace-it bdi { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pplace-it .icon { flex: none; opacity: .8; }
.pplace-sep { flex: none; opacity: .5; }
.pplace-sep:dir(rtl) { scale: -1 1; }
</style>
