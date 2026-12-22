<script setup>
// Thin line icons (24px grid, drawn with strokes).
const P = {
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  minus: "M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4",
  palette: "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.6-1.3-.6-2.1 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-4.9-4-8.8-9-8.8zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  refresh: "M20 12a8 8 0 1 1-2.34-5.66L19 7.7M19 3.2v4.5h-4.5", // (the ring centred on 12,12: it turns in place)
  box: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  feed: "M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8M6 18h.01",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  app: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  auto: "M12 21a9 9 0 1 0 0-18v18z M12 3a9 9 0 0 1 0 18",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  sliders: "M4 7h8M18 7h2M15 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM4 17h2M12 17h8M9 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z",
  pin: "M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5zM12 14v6",
  max: "M5 5h14v14H5z",
  expand: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  navigate: "M3 11l18-8-8 18-2-8-8-2z",
  restore: "M8 8h11v11H8zM5 16V5h11",
  key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  sidebar: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 3v18",
  pip: "M21 10V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5M13 13h8v7h-8z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  arrange: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6",
  launcher: "M5 5h3v3H5zM10.5 5h3v3h-3zM16 5h3v3h-3zM5 10.5h3v3H5zM10.5 10.5h3v3h-3zM16 10.5h3v3h-3zM5 16h3v3H5zM10.5 16h3v3h-3zM16 16h3v3h-3z",
  apps: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 0 0 4 0",
  desks: "M3 6h12v10H3zM7 3h14v10",
  sync: "M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5",
  chevron: "M9 6l6 6-6 6",
  dup: "M8 8h12v12H8zM4 16V4h12M14 11v6M11 14h6",
  stack: "M7 7h12v13H7zM4 16V4h11",
  windows: "M9 9h12v11H9zM9 12.5h12M6 17V6h12M3 14V3h12", // stacked windows: the open-apps overview
  more: "M12 6h.01M12 12h.01M12 18h.01",
  bookmark: "M6 4h12v17l-6-4-6 4z",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  folder: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5a3 3 0 0 0 6 0h5",
  checkall: "M2 12.5l4.5 4.5L16 7.5M12 15.5l1.5 1.5L23 7.5",
  copy: "M10 9h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 15a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1", // two sheets: copy
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  finger: "M12 11v4M8.5 9.5a3.5 3.5 0 0 1 7 0V14a7 7 0 0 1-1 3.5M5.5 9a6.5 6.5 0 0 1 13 0v4M8.5 13v1a10 10 0 0 0 1.3 5M12 19.5V20",
  backspace: "M9 6h11v12H9l-6-6 6-6zM12.5 10l4 4M16.5 10l-4 4",
  building: "M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  briefcase: "M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z",
  history: "M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4M12 8v4l3 2",
  list: "M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13",
  // the week review (a plan for the week): a clipboard, ticked
  // the week review: a calendar with summary lines (R picked), its corners rounded like the other icons' (R)
  plan: "M6.5 5.5h11a2.5 2.5 0 0 1 2.5 2.5v9.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5V8a2.5 2.5 0 0 1 2.5-2.5zM4 9.5h16M8.5 3v4M15.5 3v4M7.5 13h9M7.5 16.5h5.5",
  download: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14",
  upload: "M12 15V4M7.5 8.5L12 4l4.5 4.5M5 20h14",
  arrowdown: "M12 5v14M6.5 13.5L12 19l5.5-5.5",
  arrowup: "M12 19V5M6.5 10.5L12 5l5.5 5.5",
  plug: "M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  chevronl: "M15 6l-6 6 6 6",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  calendarplus: "M20 13V8a2.5 2.5 0 0 0-2.5-2.5h-11A2.5 2.5 0 0 0 4 8v9.5A2.5 2.5 0 0 0 6.5 20H13M4 9.5h16M8.5 3v4M15.5 3v4M18 16v6M15 19h6", // (round corners, as the week review's, R)
  logs: "M6 3h8l4 4v14H6zM14 3v4h4M9 11h6M9 14.5h6M9 18h3",
  // a task has a description
  described: "M21 5H3M15 12H3M17 19H3",
  server: "M4 4h16v6H4zM4 14h16v6H4zM7.5 7h.01M7.5 17h.01M11 7h5M11 17h5",
  gauge: "M4.5 18.5a9.5 9.5 0 1 1 15 0M12 14.5l4-5.5",
  pulse: "M3 12h4l2.5-6 5 12 2.5-6h4",
  play: "M7 5l12 7-12 7V5z",
  stop: "M6 6h12v12H6z",
  pause: "M8 5v14M16 5v14",
  restart: "M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5", // start over: a turn back to the beginning
  skipback: "M6 5v14M18 6l-9 6 9 6z", // a paragraph back
  skipfwd: "M18 5v14M6 6l9 6-9 6z", // a paragraph on
  speaker: "M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  terminal: "M4 5h16v14H4zM7.5 9.5l3 2.5-3 2.5M13 15h4",
  power: "M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0",
  bluetooth: "M7 7.5l10 9-5 4.5V3l5 4.5-10 9",
  wifi: "M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a4.8 4.8 0 0 1 6.4 0M12 19.5h.01",
  wifioff: "M2.5 9a14 14 0 0 1 4-2.6M10 5.2a14 14 0 0 1 11.5 3.8M5.5 12.5a9.5 9.5 0 0 1 3.2-2M13.4 10.4a9.5 9.5 0 0 1 5.1 2.1M8.8 16a4.8 4.8 0 0 1 3.2-1.2M12 19.5h.01M3 3l18 18",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M19 10h.01M7 14h10",
  mouse: "M12 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6zM12 7v3",
  headphones: "M4 18v-5a8 8 0 0 1 16 0v5M4 15h3v5H5a1 1 0 0 1-1-1zM20 15h-3v5h2a1 1 0 0 0 1-1z",
  phone: "M7 3h10v18H7zM11 18h2",
  devices: "M2 5h14v10H2zM6 19h6M9 15v4M18 9h4v12h-4zM19.5 18h1", // a screen and a phone: everything plugged in or paired
  video: "M3 6.5h12v11H3zM15 10.5l6-3.5v10l-6-3.5z",
  camera: "M3 7h4l2-2.5h6L17 7h4v12H3zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  gamepad: "M7 7h10a4 4 0 0 1 4 4v3.5a3 3 0 0 1-5.5 1.6L14.5 15h-5l-1 1.1A3 3 0 0 1 3 14.5V11a4 4 0 0 1 4-4zM8 10v3M6.5 11.5h3M15.5 11h.01M17.5 13h.01",
  usb: "M12 21V5M9 7.5l3-4.5 3 4.5M12 17l-4.5-3V11M12 15l4.5-3V9.5M6.5 9.5h2v2h-2zM16.5 8.5a1 1 0 1 0 0 .01",
};
defineProps({ name: String, size: { type: Number, default: 20 } });
</script>

<template>
  <!-- the app's own mark (four tiles), filled and cropped to the mark so it can stand on an app tile -->
  <svg v-if="name === 'logo'" :width="size" :height="size" viewBox="4.5 4.5 15 15" fill="currentColor" aria-hidden="true" class="icon">
    <rect x="4.5" y="4.5" width="6.56" height="6.56" rx="1.15" />
    <rect x="12.94" y="4.5" width="6.56" height="6.56" rx="1.15" opacity=".7" />
    <rect x="4.5" y="12.94" width="6.56" height="6.56" rx="1.15" opacity=".7" />
    <rect x="12.94" y="12.94" width="6.56" height="6.56" rx="1.15" />
  </svg>
  <svg v-else :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon">
    <path :d="P[name]" />
  </svg>
</template>
