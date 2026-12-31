<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";
import { call } from "../../core/server.js";
import { useBack } from "../../core/back.js";
import { keepTab, useFocusBack } from "../../core/focus.js";
import { placeOf, rememberPlace, loadLeaflet, tilesFor, nearParam, areaState, areaAsked, areaNotNow, deviceArea, setArea, canOpenAppSettings, openAppSettings, openLocationSettings } from "../../core/places.js";

// An event's place on a small map, under the place in the event panel (EventPanel.vue). The place's words become a
// point once, on the Calendar server (server/geo.js: OpenStreetMap's Nominatim), and the point is kept here too
// (core/places.js), so a place seen before shows its map at once. Enlarge opens it in a popup over the app;
// Navigate hands it to a map app: on Android the phone asks which (Google Maps, Waze...), elsewhere a choice of three
// sites. A place that isn't found keeps its words and Navigate, with no map.
const props = defineProps({ place: { type: String, required: true } });
const point = ref(null); // { lat, lon, label, approx }
const state = ref("wait"); // wait | ok | none | off (the map service didn't answer)
const small = ref(null), big = ref(null), full = ref(null);
const large = ref(false), choosing = ref(false);
let mini = null, wide = null;

const zoom = () => (point.value?.approx ? 14 : 15);
async function draw(el, interactive) {
  if (!el || !point.value) return null;
  const L = await loadLeaflet();
  if (!el.isConnected) return null;
  const { lat, lon } = point.value;
  // the big map opens at the small one's zoom, so the tiles it already has show at once
  const m = L.map(el, { zoomControl: interactive, dragging: interactive, scrollWheelZoom: interactive, touchZoom: interactive, doubleClickZoom: interactive,
    boxZoom: false, keyboard: interactive, attributionControl: true, fadeAnimation: false }).setView([lat, lon], zoom());
  m.attributionControl.setPrefix(false);
  const t = tilesFor();
  L.tileLayer(t.url, { ...t.opts, keepBuffer: interactive ? 4 : 1, className: "em-tiles" }).addTo(m);
  L.circleMarker([lat, lon], { radius: 8, weight: 3, color: "#fff", fillColor: getComputedStyle(el).getPropertyValue("--acc").trim() || "#2a8f8a", fillOpacity: 1 }).addTo(m);
  return m;
}
function drop() { mini?.remove(); mini = null; wide?.remove(); wide = null; }
async function find() {
  drop();
  loadLeaflet(); // the map's code loads while the place is looked up, not after
  const known = placeOf(props.place);
  point.value = known?.found ?? null;
  state.value = known ? (point.value ? "ok" : "none") : "wait";
  if (known) { await nextTick(); mini = await draw(small.value, false); if (known.fresh) return; }
  const asked = props.place;
  try {
    const r = await call(`geo?q=${encodeURIComponent(asked)}${nearParam()}`);
    if (asked !== props.place) return;
    if (r?.error) { if (!known) { point.value = null; state.value = "off"; } return; }
    const found = r?.found ?? null;
    rememberPlace(asked, found);
    const same = known && JSON.stringify(known.found) === JSON.stringify(found);
    if (same) return;
    point.value = found; state.value = found ? "ok" : "none";
  } catch { if (!known && asked === props.place) { point.value = null; state.value = "off"; } return; }
  drop();
  await nextTick();
  mini = await draw(small.value, false);
}
onMounted(find);
watch(() => props.place, find);
watch(() => areaState.v, find); // (an area set: the place is looked for near it)

// Places are found near you once your area is known: asked once, under a map, with why
const asking = ref(!areaAsked());
const areaErr = ref(""), areaDenied = ref(false), areaOff = ref(false);
async function useHere() {
  areaErr.value = ""; areaDenied.value = false; areaOff.value = false;
  try { const d = await deviceArea(); setArea({ lat: d.lat, lon: d.lon, name: d.approx ? "your internet connection's town" : "" }); asking.value = false; }
  catch (e) { areaOff.value = !!e.off; areaDenied.value = !!e.denied && canOpenAppSettings(); areaErr.value = `${e.message} ${areaDenied.value ? "Turn it on in app settings, or type" : "You can type"} your town in Settings, under Appearance.`; }
}
function notNow() { areaNotNow(); asking.value = false; }
onBeforeUnmount(drop);

async function enlarge() {
  large.value = true;
  await nextTick();
  full.value?.focus({ preventScroll: true });
  wide = await draw(big.value, true);
}
function shrink() {
  wide?.remove(); wide = null;
  large.value = false; choosing.value = false;
}
useBack(() => large.value, shrink);
useFocusBack(full, large);

// where to go: the point when it was found, else the words as typed
const there = computed(() => (point.value ? `${point.value.lat},${point.value.lon}` : props.place));
const ways = computed(() => {
  const q = encodeURIComponent(there.value);
  return [
    { name: "Google Maps", href: `https://www.google.com/maps/dir/?api=1&destination=${q}` },
    { name: "Waze", href: point.value ? `https://waze.com/ul?ll=${q}&navigate=yes` : `https://waze.com/ul?q=${q}&navigate=yes` },
    { name: "OpenStreetMap", href: point.value ? `https://www.openstreetmap.org/directions?to=${q}` : `https://www.openstreetmap.org/search?query=${q}` },
  ];
});
const phone = !!window.calendarApp?.android && !!window.calendarApp?.navigate;
function navigate() {
  if (!phone) { choosing.value = !choosing.value; return; }
  const p = point.value;
  const geo = p ? `geo:${p.lat},${p.lon}?q=${p.lat},${p.lon}(${encodeURIComponent(props.place)})` : `geo:0,0?q=${encodeURIComponent(props.place)}`;
  window.calendarApp.navigate(geo);
}
function go(href) {
  choosing.value = false;
  if (window.calendarApp?.openLink) window.calendarApp.openLink(href); else window.open(href, "_blank", "noopener");
}
</script>

<template>
  <div class="em">
    <div v-if="state !== 'none'" class="em-box" :class="{ wait: state === 'wait' }">
      <div ref="small" class="em-map" role="img" :aria-label="`Map of ${place}`"></div>
      <button v-if="state === 'ok'" type="button" class="ib sm em-big" aria-label="Enlarge the map" data-tip="Enlarge" @click="enlarge"><Icon name="expand" :size="15" /></button>
    </div>
    <!-- said, not left out: why there's no map, or that the point is only near -->
    <p v-if="state === 'none'" class="em-note">This place isn't on the map. Navigate still finds it by its words.</p>
    <p v-else-if="state === 'off'" class="em-note">The map service isn't answering just now.</p>
    <p v-else-if="state === 'ok' && point?.approx" class="em-note">Near this place: the street wasn't found.</p>
    <!-- once: places are looked for near you when your area is known (else anywhere: "the mall" could be in London) -->
    <div v-if="asking && state !== 'wait'" class="em-area">
      <p>Find places near you? Your area stays on this device.</p>
      <button type="button" class="btn tonal sm" @click="useHere"><Icon name="navigate" :size="14" />Use my location</button>
      <button type="button" class="btn ghost sm" @click="notNow">Not now</button>
      <small v-if="areaErr">{{ areaErr }}</small>
      <button v-if="areaDenied" type="button" class="btn ghost sm" @click="openAppSettings">Open app settings</button>
        <button v-if="areaOff" type="button" class="btn ghost sm" @click="openLocationSettings">Turn on location</button>
    </div>
    <div class="em-acts">
      <button type="button" class="btn ghost sm" :aria-expanded="phone ? null : choosing" @click="navigate"><Icon name="navigate" :size="15" />Navigate</button>
      <div v-if="choosing" class="em-ways" role="menu">
        <button v-for="w in ways" :key="w.name" type="button" role="menuitem" class="btn ghost sm" @click="go(w.href)">{{ w.name }}<Icon name="external" :size="13" /></button>
      </div>
    </div>
    <Teleport to="body">
      <Transition name="em-pop">
        <div v-if="large" class="em-scrim" @pointerdown.self="shrink">
          <div ref="full" class="em-full glass-pop" role="dialog" aria-modal="true" tabindex="-1" :aria-label="`Map of ${place}`" @keydown.esc.stop.prevent="shrink" @keydown.tab="keepTab">
            <header class="em-full-top">
              <button type="button" class="ib sm" aria-label="Close the map" data-tip="Close (Esc)" @click="shrink"><Icon name="close" :size="18" /></button>
              <b dir="auto">{{ place }}</b>
              <button type="button" class="btn tonal sm" :aria-expanded="phone ? null : choosing" @click="navigate"><Icon name="navigate" :size="15" />Navigate</button>
            </header>
            <div v-if="choosing" class="em-ways em-full-ways" role="menu">
              <button v-for="w in ways" :key="w.name" type="button" role="menuitem" class="btn tonal sm" @click="go(w.href)">{{ w.name }}<Icon name="external" :size="13" /></button>
            </div>
            <div ref="big" class="em-full-map"></div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style>
.em { display: grid; gap: 8px; margin-block: 2px 6px; }
.cal-panel .em { margin-inline-start: 28px; } /* under the place's words, past its pin */
.em-box { position: relative; height: 150px; border-radius: var(--r-md); overflow: hidden; background: var(--fill); box-shadow: inset 0 0 0 1px var(--ol); }
.em-box.wait { animation: em-wait 1.2s ease-in-out infinite alternate; }
@keyframes em-wait { to { opacity: .6; } }
.em-map, .em-full-map { position: absolute; inset: 0; z-index: 0; }
.em .leaflet-container, .em-full .leaflet-container { background: var(--fill); font: inherit; }
.em .leaflet-control-attribution, .em-full .leaflet-control-attribution { font-size: 10px; background: color-mix(in srgb, var(--bg) 70%, transparent); color: var(--tx2); }
.em .leaflet-control-attribution a, .em-full .leaflet-control-attribution a { color: inherit; }
/* dark mode: the map's pictures darkened (the marker and buttons keep their colors) */
html[data-mode="dark"] .em-tiles { filter: invert(1) hue-rotate(180deg) brightness(.95) contrast(.9); }
.em-big { position: absolute; top: 6px; inset-inline-end: 6px; z-index: 500; background: color-mix(in srgb, var(--bg) 80%, transparent); box-shadow: 0 1px 4px #0003; }
.em-acts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.em-note { margin: 0; color: var(--tx2); font-size: var(--fs-small); }
.em-area { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border-radius: var(--r-md); background: var(--fill); font-size: var(--fs-small); }
.em-area p { flex: 1 1 100%; margin: 0; color: var(--tx); }
.em-area small { flex: 1 1 100%; color: var(--tx2); }
.em-ways { display: flex; flex-wrap: wrap; gap: 4px; }
/* the big map: a popup over the whole app, its close at its own top left, well away from the window's buttons */
/* a click anywhere outside it closes it (the dimmed app around it; in the desktop app also where the window is dragged by) */
.em-scrim { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 2); display: grid; place-items: center; padding: 48px; background: var(--scrim); -webkit-app-region: no-drag; }
html.frameless .em-scrim { padding-top: 64px; }
.em-full.glass-pop { background: var(--s1); -webkit-backdrop-filter: none; backdrop-filter: none; } /* (solid, at full colour above the dimmed app: see WeekReview.vue) */
.em-full { display: flex; flex-direction: column; width: min(1200px, 100%); height: min(860px, 100%); min-height: 0; overflow: hidden; border-radius: var(--r-lg);  outline: none; }
.em-full-top { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-block-end: 1px solid var(--ol); }
.em-full-top b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.em-full-ways { padding: 8px 12px; border-block-end: 1px solid var(--ol); }
.em-full > .em-full-map { position: relative; inset: auto; flex: 1; min-height: 0; }
html.phone .em-scrim { padding: 0; place-items: stretch; }
html.phone .em-full { width: auto; height: auto; }
html.phone .em-full { border-radius: 0; }
html.phone .em-full-top { padding-top: calc(var(--st, 0px) + 8px); }
html.phone .em-full > .em-full-map { margin-bottom: var(--sb, 0px); }
.em-pop-enter-active, .em-pop-leave-active { transition: opacity var(--dur-2) var(--ease-out); }
.em-pop-enter-active .em-full, .em-pop-leave-active .em-full { transition: transform var(--dur-2) var(--ease-out); }
.em-pop-enter-from, .em-pop-leave-to { opacity: 0; }
.em-pop-enter-from .em-full, .em-pop-leave-to .em-full { transform: scale(.97); }
@media (prefers-reduced-motion: reduce) { .em-pop-enter-from .em-full, .em-pop-leave-to .em-full { transform: none; } }
</style>
