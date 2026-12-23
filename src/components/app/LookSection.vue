<script setup>
import { ref, computed } from "vue";
import { theme, ATM, BGS, TEXS, SURFS, RADS, FONTS, swatch, resetTheme, photoUrl, PARTS, partOfDay, MOTIONS } from "../../core/theme.js";
import { call } from "../../core/server.js";
import { shrink, asDataUrl } from "../../lib/photo.js";
import Icon from "../Icon.vue";
import TimeField from "../fields/TimeField.vue";
import SelectBox from "../fields/SelectBox.vue";
import { ask } from "../../core/ask.js";
import { zone2, setZone2, zoneShort } from "../../core/zone2.js";
import { hebrewDays, setHebrewDays, weekReviewOn, setWeekReviewOn, dimPast, setDimPast, showTasks, setShowTasks, showDone, setShowDone, doneBy, setDoneBy } from "../../core/viewPrefs.js";
import { setClock } from "../../core/clock.js";
import { areaState, setArea, deviceArea, canOpenAppSettings, openAppSettings, openLocationSettings, areaAuto, setAreaAuto, refreshArea } from "../../core/places.js";
import { zoneChoice, setZone, deviceTimeZone, appZone } from "../../core/zone.js";
const HEB = [["", "Off"], ["en", "In English"], ["he", "בעברית"]];
import { zones, autoWeekStart, weekStartChoice, setWeekStart, clockChoice, clockText } from "../../lib/calendar.js";

// None, or any zone ("New York · EST")
const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneChoices = [["", "None"], ...zones().filter((z) => z !== here).map((z) => [z, `${z.split("/").pop().replace(/_/g, " ")} · ${zoneShort(z)}`])];

// The look: colours, wallpaper, surfaces and shapes, motion. Every change shows at once behind Settings.
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const MODES = [["auto", "Auto", "auto"], ["light", "Light", "sun"], ["dark", "Dark", "moon"], ["schedule", "By the clock", "clock"]];

// Your own photo: made smaller here, then kept on the server so every device can show it. With no server to keep it
// (the apps' own calendar, the demo), it stays on this device.
const busy = ref(false);
const err = ref("");
async function pickPhoto(e, part = null) {
  const f = e.target.files?.[0];
  e.target.value = "";
  if (!f) return;
  busy.value = true; err.value = "";
  try {
    let photo;
    try { photo = (await call("wallpaper", { method: "POST", body: await shrink(f, 2560, 0.85) })).photo; }
    catch (e2) { if (e2.status && e2.status !== 404) throw e2; photo = await asDataUrl(await shrink(f, 1600, 0.8)); }
    if (part) theme.times = { ...theme.times, [part]: { bg: "photo", photo } };
    else Object.assign(theme, { bg: "photo", photo });
  } catch { err.value = "Couldn't use that picture. Try a JPEG or PNG photo."; }
  busy.value = false;
}
function setPart(part, bg) {
  theme.times = { ...theme.times, [part]: bg === "same" ? null : { bg, photo: bg === "photo" ? theme.times?.[part]?.photo ?? theme.photo : null } };
}
const partBg = (part) => theme.times?.[part]?.bg ?? "same";
// One hidden file box for every "photo" button; `pickPart` is the time of day it is for, or null for the wallpaper itself.
const fileEl = ref(null);
let pickPart = null;
function choosePhoto(part = null) { pickPart = part; fileEl.value?.click(); }
async function reset() {
  if (await ask("Go back to the default look?", "Colours, wallpaper, surfaces and motion go back to how the app started.", "Reset")) resetTheme();
}

// Your area, for places on the map (core/places.js): a town typed here, or the device's location
const areaText = ref(""), areaBusy = ref(false), areaErr = ref("");
const areaNow = computed(() => areaState.v ? `Now: ${areaState.v.name || "your location"}.` : "Not set yet, so places are looked for anywhere.");
async function areaTown() {
  const q = areaText.value.trim();
  if (!q) return;
  areaBusy.value = true; areaErr.value = "";
  try {
    const r = await call(`geo?q=${encodeURIComponent(q)}`);
    if (r?.found) { setArea({ lat: r.found.lat, lon: r.found.lon, name: q }); areaText.value = ""; }
    else areaErr.value = r?.error ? "The map service isn't answering just now." : "That town wasn't found. Try its name with the country.";
  } catch { areaErr.value = "The calendar server isn't answering."; }
  finally { areaBusy.value = false; }
}
const areaDenied = ref(false), areaOff = ref(false);
async function areaHere() {
  areaErr.value = ""; areaDenied.value = false; areaOff.value = false;
  try { const d = await deviceArea(); setArea({ lat: d.lat, lon: d.lon, name: d.approx ? "your internet connection's town" : "" }); return true; }
  catch (e) { areaOff.value = !!e.off; areaDenied.value = !!e.denied && canOpenAppSettings(); areaErr.value = areaDenied.value ? `${e.message} Turn it on in app settings, or type your town.` : `${e.message} Type your town instead.`; return false; }
}
// Your location: Automatic (the device's, looked at again when Calendar opens) or a town typed here
const LOCS = [["auto", "Automatic"], ["town", "A town"]];
async function setLoc(v) {
  if (v === "auto") { setAreaAuto(true); if (!(await areaHere())) setAreaAuto(false); else refreshArea({ force: true }).catch(() => {}); }
  else setAreaAuto(false);
}

// The time zone the calendar shows: this device's own (Automatic: a phone or computer sets it from where it is), or
// one chosen here, kept on this device (core/zone.js). A new choice starts the app again.
const zoneName = (z) => `${z.split("/").pop().replace(/_/g, " ")} · ${zoneShort(z)}`;
const zonePicks = [["auto", `Automatic (${deviceTimeZone.split("/").pop().replace(/_/g, " ")})`], ...zones().map((z) => [z, zoneName(z)])];
const zoneNow = zoneChoice === "auto" ? "auto" : appZone;

// The week's first day: as the device's region has it, or chosen
const dayName = (n) => new Date(2024, 0, 7 + n).toLocaleDateString(undefined, { weekday: "long" }); // (2024-01-07: a Sunday)
// (short words, the example under them: they fit a phone's width, R)
const WEEK_STARTS = [["auto", "Auto", dayName(autoWeekStart)], ["0", dayName(0)], ["1", dayName(1)], ["6", dayName(6)]];

// The time's form, for every device of the account (core/clock.js): as the device's language has it, or chosen
const autoClock = new Date(2000, 0, 1, 14, 30).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const CLOCKS = [["auto", "Auto", autoClock], ["24", "24-hour", "14:30"], ["12", "12-hour", "2:30 PM"]];
</script>

<template>
  <section class="grp">
    <h3>Colours</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>Mode</b></span>
        <div class="seg even" role="group" aria-label="Mode">
          <button v-for="[v, l, i] in MODES" :key="v" :class="{ on: theme.mode === v }" :aria-pressed="theme.mode === v" @click="theme.mode = v"><Icon :name="i" :size="16" />{{ l }}</button>
        </div>
        <Transition name="s-row"><p v-if="theme.mode === 'schedule'" class="look-times">Dark from <TimeField v-model="theme.darkFrom" label="Dark from" /> to <TimeField v-model="theme.darkTo" label="Dark until" /></p></Transition>
      </div>
      <div class="srow col">
        <span class="lbl"><b>Colour set</b><small>{{ theme.atm }}</small></span>
        <div class="atms">
          <button v-for="n in Object.keys(ATM)" :key="n" class="atm" :class="{ on: theme.atm === n }" :aria-pressed="theme.atm === n" @click="theme.atm = n">
            <span class="sw" :style="{ '--a': swatch(n)[0], '--b': swatch(n)[1], '--c': swatch(n)[2] }" /><small>{{ n }}</small>
          </button>
        </div>
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>Wallpaper</h3>
    <div class="sbox">
      <div class="srow col">
        <div class="bgs">
          <button type="button" class="bgp photo" :class="{ on: theme.bg === 'photo' }" :aria-pressed="theme.bg === 'photo'" @click="theme.photo && theme.bg !== 'photo' ? (theme.bg = 'photo') : choosePhoto()">
            <span :style="theme.photo ? { background: `center / cover url(${photoUrl(theme.photo)})` } : null"><Icon v-if="!theme.photo" name="plus" :size="20" /></span>
            <small>{{ busy ? "Adding…" : theme.photo ? "Your photo" : "Add a photo" }}</small>
          </button>
          <button v-for="b in BGS" :key="b" class="bgp" :class="{ on: theme.bg === b }" :aria-pressed="theme.bg === b" @click="theme.bg = b">
            <span :style="{ background: `var(--bg-${b})` }" /><small>{{ cap(b) }}</small>
          </button>
        </div>
        <p v-if="err" class="err" role="alert">{{ err }}</p>
        <input ref="fileEl" type="file" accept="image/*" hidden @change="pickPhoto($event, pickPart)" />
      </div>
      <Transition name="s-row"><div v-if="theme.bg === 'photo' && theme.photo" class="srow">
        <div class="look-photo">
          <label class="rng"><span>Dim the photo</span><input type="range" min="0" max="70" v-model.number="theme.pdim" /></label>
          <button type="button" class="btn ghost sm" @click="choosePhoto()">Another photo</button>
        </div>
      </div></Transition>
      <div class="srow"><label class="rng"><span>Glow</span><input type="range" min="0" max="200" v-model.number="theme.gi" /></label></div>
      <label class="srow tog"><span class="lbl"><b>Change it with the time of day</b><small class="wrap">A different wallpaper for morning, day, evening and night.</small></span><input type="checkbox" v-model="theme.byTime" /></label>
      <Transition name="s-row"><div v-if="theme.byTime" class="srow">
        <div class="look-parts">
          <div v-for="[k, label, from] in PARTS" :key="k" class="look-part" :class="{ now: partOfDay() === k }">
            <b>{{ label }}</b><small>from {{ clockText(from * 60) }}{{ partOfDay() === k ? " · now" : "" }}</small>
            <SelectBox class="sel" :model-value="partBg(k)" :options="[['same', 'Same as above'], ...BGS.map((b) => [b, cap(b)]), ['photo', 'A photo']]" :label="`${label} wallpaper`" @update:model-value="setPart(k, $event)" />
            <button v-if="partBg(k) === 'photo'" type="button" class="btn ghost sm" @click="choosePhoto(k)">{{ theme.times?.[k]?.photo ? "Change photo" : "Choose photo" }}</button>
          </div>
        </div>
      </div></Transition>
      <div class="srow">
        <span class="lbl"><b>Texture</b></span>
        <div class="seg wrap"><button v-for="t in TEXS" :key="t" :class="{ on: theme.tex === t }" :aria-pressed="theme.tex === t" @click="theme.tex = t">{{ cap(t) }}</button></div>
      </div>
      <Transition name="s-row"><div v-if="theme.tex !== 'none'" class="srow"><label class="rng"><span>Strength</span><input type="range" min="5" max="100" step="5" v-model.number="theme.toa" /></label></div></Transition>
      <Transition name="s-row"><div v-if="theme.tex !== 'none'" class="srow"><label class="rng"><span>Density</span><input type="range" min="40" max="240" step="10" v-model.number="theme.tsc" /></label></div></Transition>
    </div>
  </section>
  <section class="grp">
    <h3>Surfaces and shapes</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>Surfaces</b><small>What panels and pop-ups are made of</small></span>
        <div class="seg wrap"><button v-for="s in SURFS" :key="s" :class="{ on: theme.surf === s }" :aria-pressed="theme.surf === s" @click="theme.surf = s">{{ cap(s) }}</button></div>
      </div>
      <Transition name="s-row"><div v-if="theme.surf === 'glass'" class="srow"><label class="rng"><span>Blur</span><input type="range" min="0" max="100" v-model.number="theme.gbl" /></label></div></Transition>
      <Transition name="s-row"><div v-if="theme.surf === 'glass'" class="srow"><label class="rng"><span>See-through</span><input type="range" min="0" max="100" :value="100 - theme.gop" @input="theme.gop = 100 - +$event.target.value" /></label></div></Transition>
      <div class="srow">
        <span class="lbl"><b>Corners</b></span>
        <div class="seg"><button v-for="r in RADS" :key="r" :class="{ on: theme.rad === r }" :aria-pressed="theme.rad === r" @click="theme.rad = r">{{ cap(r) }}</button></div>
      </div>
      <div class="srow">
        <span class="lbl"><b>Font</b></span>
        <div class="seg font-seg"><button v-for="f in Object.keys(FONTS)" :key="f" :class="{ on: theme.fnt === f }" :aria-pressed="theme.fnt === f" :style="{ fontFamily: FONTS[f] }" @click="theme.fnt = f"><span aria-hidden="true">Aa</span>{{ cap(f) }}</button></div>
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>Motion</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>Animations</b><small class="wrap">How much things move. Calm mostly fades; Off is still.</small></span>
        <div class="seg" role="radiogroup" aria-label="Animations">
          <button v-for="[v, l] in MOTIONS" :key="v" role="radio" :class="{ on: (theme.motion ?? 'normal') === v }" :aria-checked="(theme.motion ?? 'normal') === v" @click="theme.motion = v">{{ l }}</button>
        </div>
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>Time and place</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>Time format</b><small class="wrap">Automatic follows your device's language and region. On all your devices, and in reminders. Calendar restarts to show the change.</small></span>
        <div class="seg subs" role="radiogroup" aria-label="Time format">
          <button v-for="[v, l, h] in CLOCKS" :key="v" role="radio" :class="{ on: clockChoice === v }" :aria-checked="clockChoice === v" @click="clockChoice !== v && setClock(v)">{{ l }}<small class="seg-sub">{{ h }}</small></button>
        </div>
      </div>
      <div class="srow">
        <span class="lbl"><b>Time zone</b><small class="wrap">Every day and time in Calendar is on this clock. Automatic follows this device, which sets its zone from where it is. Kept on this device. Calendar restarts to show the change.</small></span>
        <SelectBox :model-value="zoneNow" :options="zonePicks" label="Time zone" @update:model-value="(v) => v !== zoneNow && setZone(v)" />
      </div>
      <div class="srow area-row">
        <span class="lbl"><b>Your location</b><small class="wrap">An event's place is looked for near here first, so "the mall" is the one near you. Automatic follows this device's location. Kept on this device. {{ areaNow }}</small></span>
        <div class="seg" role="radiogroup" aria-label="Your location">
          <button v-for="[v, l] in LOCS" :key="v" role="radio" :class="{ on: (areaAuto.on ? 'auto' : 'town') === v }" :aria-checked="(areaAuto.on ? 'auto' : 'town') === v" @click="setLoc(v)">{{ l }}</button>
        </div>
        <form v-if="!areaAuto.on" class="area-set" @submit.prevent="areaTown">
          <input v-model="areaText" placeholder="Your town" aria-label="Your town" maxlength="80" dir="auto" autocomplete="address-level2" />
          <button type="submit" class="btn tonal sm" :disabled="areaBusy || !areaText.trim()">Set</button>
          <button v-if="areaState.v" type="button" class="btn ghost sm" @click="setArea(null)">Clear</button>
        </form>
        <small v-if="areaErr" class="area-err" role="alert">{{ areaErr }}</small>
        <button v-if="areaDenied" type="button" class="btn ghost sm" @click="openAppSettings">Open app settings</button>
        <button v-if="areaOff" type="button" class="btn ghost sm" @click="openLocationSettings">Turn on location</button>
      </div>
      <div class="srow">
        <span class="lbl"><b>Second time zone</b><small class="wrap">Its hours beside yours, in the week and day views.</small></span>
        <SelectBox :model-value="zone2" :options="zoneChoices" label="Second time zone" @update:model-value="setZone2" />
      </div>
    </div>
  </section>
  <section class="grp">
    <h3>Calendar view</h3>
    <div class="sbox">
      <div class="srow">
        <span class="lbl"><b>Hebrew dates</b><small class="wrap">Each day's Hebrew date beside its number.</small></span>
        <div class="seg" role="radiogroup" aria-label="Hebrew dates">
          <button v-for="[v, l] in HEB" :key="v" role="radio" :class="{ on: hebrewDays === v }" :aria-checked="hebrewDays === v" @click="setHebrewDays(v)">{{ l }}</button>
        </div>
      </div>
      <div class="srow">
        <span class="lbl"><b>Start the week on</b><small class="wrap">Automatic follows your device's region. Calendar restarts to show the change.</small></span>
        <div class="seg subs" role="radiogroup" aria-label="Start the week on">
          <button v-for="[v, l, h] in WEEK_STARTS" :key="v" role="radio" :class="{ on: weekStartChoice === v }" :aria-checked="weekStartChoice === v" @click="weekStartChoice !== v && setWeekStart(v)">{{ l }}<small v-if="h" class="seg-sub">{{ h }}</small></button>
        </div>
      </div>
      <label class="srow">
        <span class="lbl"><b>Show tasks</b><small class="wrap">Priore tasks on their days. Off hides every task. On this device.</small></span>
        <input type="checkbox" class="switch" :checked="showTasks" @change="setShowTasks($event.target.checked)" />
      </label>
      <label v-if="showTasks" class="srow">
        <span class="lbl"><b>Show completed tasks</b><small class="wrap">Done Priore tasks show faded and struck through. On this device.</small></span>
        <input type="checkbox" class="switch" :checked="showDone" @change="setShowDone($event.target.checked)" />
      </label>
      <div v-if="showTasks && showDone" class="srow">
        <span class="lbl"><b>Show completed tasks on</b><small class="wrap">Their due date, or the day and time they were done: then every task done in the days on show is there.</small></span>
        <div class="seg" role="radiogroup" aria-label="Show completed tasks on">
          <button role="radio" :class="{ on: doneBy === 'due' }" :aria-checked="doneBy === 'due'" @click="setDoneBy('due')">Due date</button>
          <button role="radio" :class="{ on: doneBy === 'at' }" :aria-checked="doneBy === 'at'" @click="setDoneBy('at')">When done</button>
        </div>
      </div>
      <label class="srow">
        <span class="lbl"><b>Dim past events</b><small class="wrap">Events that have ended show fainter, in every view.</small></span>
        <input type="checkbox" class="switch" :checked="dimPast" @change="setDimPast($event.target.checked)" />
      </label>
      <label class="srow">
        <span class="lbl"><b>Week review at the start of the week</b><small class="wrap">On the first day of your week (Start the week on, above): how much is on, the busiest day, and where events overlap.</small></span>
        <input type="checkbox" class="switch" :checked="weekReviewOn" @change="setWeekReviewOn($event.target.checked)" />
      </label>
    </div>
  </section>
  <div class="arow2"><button class="btn ghost" @click="reset"><Icon name="refresh" :size="15" />Back to the default look</button></div>
</template>
