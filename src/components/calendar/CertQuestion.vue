<script setup>
import { onMounted, ref } from "vue";

// A calendar server with a certificate of its own: trusted once you've seen its fingerprint, when a calendar is added and
// when that certificate changes later (changed). cert: { fingerprint, name } as the server says. Nothing is sent before.
const props = defineProps({ name: { type: String, required: true }, cert: { type: Object, required: true }, changed: Boolean, busy: Boolean });
defineEmits(["trust"]);
// it takes the place of the button that asked for it: the focus stays here
const el = ref(null);
onMounted(() => { if (props.changed) el.value.focus({ preventScroll: true }); });
</script>

<template>
  <div ref="el" class="cs-cert" role="group" tabindex="-1" :aria-label="`Certificate of ${name}`">
    <p v-if="changed" class="cs-hint"><b>{{ name }} has a new certificate</b><template v-if="cert.name"> ({{ cert.name }})</template>. Trust it only if you renewed it and this is the fingerprint your server shows:</p>
    <p v-else class="cs-hint"><b>{{ name }} uses its own certificate</b><template v-if="cert.name"> ({{ cert.name }})</template>, so it can't be checked the usual way. Trust it only if this is the fingerprint your server shows:</p>
    <code>{{ cert.fingerprint }}</code>
    <!-- (not `disabled`: the focus would leave it while it waits, and be lost when the server says no) -->
    <button class="btn tonal sm" :aria-disabled="busy || null" @click="busy || $emit('trust')">Trust this certificate</button>
  </div>
</template>
