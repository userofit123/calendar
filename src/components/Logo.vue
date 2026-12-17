<script setup>
// The app's mark: a calendar page in the look's accent colour. The same drawing as public/icon.svg.
defineProps({ size: { type: Number, default: 52 } });
</script>

<template>
  <svg class="logo" :width="size" :height="size" viewBox="0 0 64 64" aria-hidden="true">
    <rect x="2" y="2" width="60" height="60" rx="16" fill="var(--acc)" />
    <rect x="14" y="17" width="36" height="33" rx="6" fill="none" stroke="var(--on)" stroke-width="4" />
    <path d="M14 27h36M24 12v9M40 12v9" stroke="var(--on)" stroke-width="4" stroke-linecap="round" />
    <circle cx="25" cy="37" r="3" fill="var(--on)" /><circle cx="39" cy="37" r="3" fill="var(--on)" opacity=".6" />
  </svg>
</template>
