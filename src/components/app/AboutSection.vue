<script setup>
import { onMounted, ref } from "vue";
import { desktopApp, desk } from "../../core/desktopApp.js";
import { noServer } from "../../core/server.js";
import { update, checkUpdate, appBehind, serverBehind, openRelease, setReleaseToken, self, getUpdate, installUpdate, lookForUpdate, auto, setAuto } from "../../core/update.js";
import Icon from "../Icon.vue";

// Settings > About: what Calendar is, the versions of this app and the server, whether a newer Calendar is out, and
// where it comes from (its repository, releases and license).
const inApp = !!(window.calendarApp?.desktop || window.calendarApp?.android);
const REPO = "https://github.com/userofit123/calendar";
const isAndroid = !!window.calendarApp?.android;
onMounted(() => (inApp ? lookForUpdate(true) : checkUpdate()));
const check = () => (inApp ? lookForUpdate(true) : checkUpdate(true));
const pct = () => (self.pct >= 0 ? ` ${Math.round(self.pct * 100)}%` : "");
const token = ref(""), tokenErr = ref("");
async function saveToken() {
  tokenErr.value = "";
  try { await setReleaseToken(token.value); token.value = ""; } catch { tokenErr.value = "That doesn't look like a GitHub token."; }
}
// The licenses of what Calendar passes on with its own code (scripts/licenses.mjs writes them): read when opened.
const others = ref(false), licenses = ref(""), licensesErr = ref("");
async function showOthers() {
  others.value = !others.value; licensesErr.value = "";
  if (!others.value || licenses.value) return;
  try { licenses.value = (await import("../../../public/third-party-licenses.txt?raw")).default; }
  catch { licensesErr.value = "The licenses couldn't be opened. Check your connection and open this again."; }
}
const ERR = { private: "Calendar's releases can't be read without a GitHub token.", token: "GitHub refused the token.", unreachable: "GitHub isn't answering just now." };
</script>

<template>
  <div class="set-tab">
    <section class="set-sec" aria-labelledby="ab-cal">
      <h3 id="ab-cal">Calendar</h3>
      <p class="muted set-note">A calendar for your own server: your CalDAV calendars, holidays, web links and Priore, in one place on all your devices.</p>
      <p class="set-row">{{ inApp ? "This app" : "Calendar" }} <b>{{ update.app || desk.version }}</b></p>
      <p v-if="update.server && (inApp || update.server !== update.app)" class="set-row">The server <b>{{ update.server }}</b></p>
    </section>
    <section class="set-sec" aria-labelledby="set-ver">
      <h3 id="set-ver">Updates</h3>
      <template v-if="inApp">
        <label class="set-row">Auto check for updates
          <input type="checkbox" class="switch" :checked="auto.check" @change="setAuto('check', $event.target.checked)" />
        </label>
        <label v-if="self.can" class="set-row">Auto download updates
          <input type="checkbox" class="switch" :checked="auto.download" @change="setAuto('download', $event.target.checked)" />
        </label>
        <label class="set-row">Use mobile data for updates
          <input type="checkbox" class="switch" :checked="auto.data" @change="setAuto('data', $event.target.checked)" />
        </label>
        <p class="muted set-note">Off: Calendar checks and downloads by itself only on Wi-Fi. Check now always works.</p>
      </template>
      <template v-if="!noServer()">
        <template v-if="self.can">
          <p v-if="self.state === 'ready'" class="set-warn"><Icon name="download" :size="16" /><span><b>Calendar {{ self.version }} is ready.</b> {{ desktopApp ? "The app restarts to finish; your calendars and settings stay." : "Android asks you to confirm; your calendars and settings stay." }}</span></p>
          <p v-else-if="self.state === 'downloading'" class="muted set-note">Downloading Calendar {{ self.version }}…{{ pct() }}</p>
          <p v-else-if="self.state === 'checking'" class="muted set-note">Checking for a newer version…</p>
          <p v-else-if="self.state === 'failed'" class="muted set-note">The update didn't download: {{ self.error }}</p>
          <p v-else-if="appBehind()" class="set-warn"><Icon name="download" :size="16" /><span><b>Calendar {{ update.latest }} is out.</b> It downloads automatically, or now with Download.</span></p>
        </template>
        <p v-else-if="appBehind()" class="set-warn"><Icon name="download" :size="16" /><span><b>Calendar {{ update.latest }} is out.</b> Download it from the release page and install it over this one; your settings stay.</span></p>
        <p v-if="serverBehind()" class="muted set-note">The server can be updated to {{ update.latest }}: in its folder, run <code>git pull</code> and <code>docker compose up -d --build</code>.</p>
        <p v-else-if="(self.current || (update.latest && !appBehind())) && !['ready', 'downloading', 'checking', 'installing'].includes(self.state)" class="muted set-note">You're up to date ({{ update.app || update.latest }}).</p>
        <p v-if="update.error" class="muted set-note">{{ ERR[update.error] }}</p>
        <div class="set-acts">
          <button v-if="self.state === 'ready'" class="btn filled sm" @click="installUpdate"><Icon name="download" :size="15" />{{ desktopApp ? "Restart to update" : "Install" }}</button>
          <button v-else-if="self.can && appBehind() && (self.state === '' || self.state === 'failed')" class="btn tonal sm" @click="getUpdate"><Icon name="download" :size="15" />{{ self.state === "failed" ? "Try again" : "Download" }}</button>
          <button v-if="update.url && ((appBehind() && !self.can) || serverBehind())" class="btn tonal sm" @click="openRelease"><Icon name="external" :size="15" />Release page</button>
          <button class="btn ghost sm" :disabled="update.busy || ['checking', 'downloading'].includes(self.state)" @click="check"><Icon name="refresh" :size="15" />{{ update.busy || self.state === "checking" ? "Checking…" : "Check now" }}</button>
        </div>
        <form v-if="update.canSetToken && (update.error === 'private' || update.error === 'token' || update.token)" class="set-form" @submit.prevent="saveToken">
          <label class="fld">GitHub token (admins)
            <input v-model="token" type="password" autocomplete="off" spellcheck="false" :placeholder="update.token ? 'A token is set' : 'github_pat_…'" />
            <small>A fine-grained token that can only read this repository's contents. It stays on the server.</small>
          </label>
          <p v-if="tokenErr" class="err" role="alert">{{ tokenErr }}</p>
          <div class="set-btns">
            <button v-if="update.token" type="button" class="btn ghost sm" @click="token = ''; saveToken()">Remove</button>
            <button class="btn filled sm" :disabled="!token">Save</button>
          </div>
        </form>
      </template>
    </section>
    <section class="set-sec" aria-labelledby="ab-src">
      <h3 id="ab-src">Source and license</h3>
      <ul class="ab-links">
        <li><a :href="REPO" target="_blank" rel="noopener"><Icon name="external" :size="15" />The code on GitHub</a><small>userofit123/calendar</small></li>
        <li><a :href="update.url || REPO + '/releases'" target="_blank" rel="noopener"><Icon name="external" :size="15" />What's new</a><small>Release notes for every version</small></li>
        <li><a :href="REPO + '/blob/main/LICENSE'" target="_blank" rel="noopener"><Icon name="external" :size="15" />License</a><small>PolyForm Noncommercial 1.0.0: free to use, change and share, not to sell</small></li>
        <li>
          <button type="button" class="ab-more" :aria-expanded="others" aria-controls="ab-others" @click="showOthers"><Icon name="chevron" :size="15" />Other people's work in Calendar</button>
          <small>The font, the map and everything else Calendar is built with, and their licenses</small>
          <pre v-if="others" id="ab-others" class="ab-text" tabindex="0" dir="ltr" aria-label="Other people's work in Calendar">{{ licenses || licensesErr || "Opening…" }}</pre>
        </li>
      </ul>
    </section>
  </div>
</template>

<style>
.ab-links { list-style: none; margin: 0; padding: 0; display: grid; }
.ab-links li { display: grid; gap: 1px; padding: 10px 0; }
.ab-links li + li { border-top: 1px solid var(--ol); }
.ab-links a, .ab-more { display: inline-flex; align-items: center; gap: 8px; width: max-content; color: var(--acc); font-weight: var(--fw-medium); text-decoration: none; }
.ab-more { padding: 0; border: 0; background: none; font: inherit; font-weight: var(--fw-medium); cursor: pointer; }
.ab-more svg { transform: rotate(90deg); transition: transform var(--dur-1) var(--ease-out); }
.ab-more[aria-expanded="true"] svg { transform: rotate(-90deg); }
.ab-links a:hover, .ab-more:hover { text-decoration: underline; }
.ab-links small { color: var(--tx2); font-size: var(--fs-small); padding-inline-start: 23px; }
.ab-text { max-height: min(420px, 60vh); margin: 10px 0 0; padding: 12px; overflow: auto; overscroll-behavior: contain; border-radius: var(--r-md); background: var(--fill); color: var(--tx2); font: inherit; font-size: var(--fs-small); white-space: pre-wrap; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .ab-more svg { transition: none; } }
</style>
