<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../Icon.vue";
import { call } from "../../core/server.js";
import { useBack } from "../../core/back.js";

// An event's place on a small map, under the place in the event panel (EventPanel.vue). The place's words become a
// point once, on the Calendar server (server/geo.js: OpenStreetMap's Nominatim). Enlarge opens it over the whole app;
// Navigate hands it to a map app: on Android the phone asks which (Google Maps, Waze...), elsewhere a choice of three
// sites. A place that isn't found keeps its words and Navigate, with no map.
const props = defineProps({ place: { type: String, required: true } });
const point = ref(null); // { lat, lon, label }
const state = ref("wait"); // wait | ok | none | off (the map service didn't answer)
const small = ref(null), big = ref(null), full = ref(null);
const large = ref(false), choosing = ref(false);
let L = null, maps = [];

async function draw(el, interactive) {
  if (!el || !point.value) return;
  L ??= (await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]))[0].default;
  const { lat, lon } = point.value;
  const m = L.map(el, { zoomControl: interactive, dragging: interactive, scrollWheelZoom: interactive, touchZoom: interactive, doubleClickZoom: interactive,
    boxZoom: false, keyboard: interactive, attributionControl: true }).setView([lat, lon], point.value.approx ? (interactive ? 15 : 14) : interactive ? 16 : 15);
  m.attributionControl.setPrefix(false);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
  L.circleMarker([lat, lon], { radius: 8, weight: 3, color: "#fff", fillColor: getComputedStyle(el).getPropertyValue("--acc").trim() || "#2a8f8a", fillOpacity: 1 }).addTo(m);
  maps.push(m);
  return m;
}
async function find() {
  state.value = "wait"; point.value = null;
  maps.forEach((m) => m.remove()); maps = [];
  try {
    const r = await call(`geo?q=${encodeURIComponent(props.place)}`);
    point.value = r?.found ?? null;
    state.value = point.value ? "ok" : r?.error ? "off" : "none";
  } catch { point.value = null; state.value = "off"; }
  await nextTick();
  draw(small.value, false);
}
onMounted(find);
watch(() => props.place, find);
onBeforeUnmount(() => maps.forEach((m) => m.remove()));

async function enlarge() {
  large.value = true;
  await nextTick();
  full.value?.focus({ preventScroll: true });
  draw(big.value, true);
}
function shrink() {
  const m = maps.pop();
  if (maps.length) m?.remove(); else maps.push(m); // (the small one stays)
  large.value = false;
}
useBack(() => large.value, shrink);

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
    <div class="em-acts">
      <button type="button" class="btn ghost sm" :aria-expanded="phone ? null : choosing" @click="navigate"><Icon name="navigate" :size="15" />Navigate</button>
      <div v-if="choosing" class="em-ways" role="menu">
        <button v-for="w in ways" :key="w.name" type="button" role="menuitem" class="btn ghost sm" @click="go(w.href)">{{ w.name }}<Icon name="external" :size="13" /></button>
      </div>
    </div>
    <Teleport to="body">
      <Transition name="fade">
        <div v-if="large" ref="full" class="em-full" role="dialog" tabindex="-1" :aria-label="`Map of ${place}`" @keydown.esc.stop.prevent="shrink">
          <header class="em-full-top">
            <b dir="auto">{{ place }}</b>
            <button type="button" class="btn tonal sm" @click="navigate"><Icon name="navigate" :size="15" />Navigate</button>
            <button type="button" class="ib sm" aria-label="Close the map" data-tip="Close (Esc)" @click="shrink"><Icon name="close" :size="18" /></button>
          </header>
          <div v-if="choosing" class="em-ways em-full-ways" role="menu">
            <button v-for="w in ways" :key="w.name" type="button" role="menuitem" class="btn tonal sm" @click="go(w.href)">{{ w.name }}<Icon name="external" :size="13" /></button>
          </div>
          <div ref="big" class="em-full-map"></div>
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
.em-big { position: absolute; top: 6px; inset-inline-end: 6px; z-index: 500; background: color-mix(in srgb, var(--bg) 80%, transparent); box-shadow: 0 1px 4px #0003; }
.em-acts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.em-note { margin: 0; color: var(--tx2); font-size: var(--fs-small); }
.em-ways { display: flex; flex-wrap: wrap; gap: 4px; }
.em-full { position: fixed; inset: 0; z-index: calc(var(--z-ask) + 2); display: grid; grid-template-rows: auto auto 1fr; background: var(--bg); }
.em-full-top { display: flex; align-items: center; gap: 10px; padding: calc(var(--st, 0px) + 10px) 14px 10px; border-block-end: 1px solid var(--ol); }
.em-full-top b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
html.frameless .em-full-top { padding-inline-end: calc(14px + var(--winbtns-w, 0px)); -webkit-app-region: drag; }
html.frameless .em-full-top > * { -webkit-app-region: no-drag; }
.em-full-ways { padding: 8px 14px; border-block-end: 1px solid var(--ol); }
.em-full > .em-full-map { position: relative; inset: auto; padding-bottom: var(--sb, 0px); }
</style>
