<script setup>
// Priore's mark (its app icon, drawn small): before a calendar item that is a Priore task, so it reads as one.
defineProps({ size: { type: Number, default: 14 } });
</script>

<template>
  <svg class="prm" :width="size" :height="size" viewBox="0 0 512 512" role="img" aria-label="Priore task">
    <defs><linearGradient id="prm-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffbba4" /><stop offset=".5" stop-color="#ec7a7a" /><stop offset="1" stop-color="#d1384c" /></linearGradient></defs>
    <rect width="512" height="512" rx="120" fill="url(#prm-g)" />
    <g transform="translate(256 256) scale(1.1)">
      <circle cx="-110" cy="-80" r="46" fill="#fff" /><rect x="-40" y="-102" width="190" height="44" rx="22" fill="#fff" />
      <circle cx="-110" cy="22" r="34" fill="#f9d7d7" /><rect x="-40" y="4" width="130" height="36" rx="18" fill="#f9d7d7" />
      <circle cx="-110" cy="102" r="24" fill="#f5b6b6" /><rect x="-40" y="88" width="70" height="28" rx="14" fill="#f5b6b6" />
    </g>
  </svg>
</template>

<style>
.prm { flex: none; display: inline-block; vertical-align: -0.15em; margin-inline-end: .4em; border-radius: 22%; }
</style>
