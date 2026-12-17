<script setup>
import { onMounted, ref } from "vue";
import { desktopApp, desk, setAutostart } from "../../core/desktopApp.js";
import { noServer } from "../../core/server.js";
import { update, checkUpdate, appBehind, serverBehind, openRelease, setReleaseToken } from "../../core/update.js";
import Icon from "../Icon.vue";

// Settings > This device: what only this device keeps (starting with the computer), the versions, and whether a newer
// Calendar is out.
const inApp = !!(window.calendarApp?.desktop || window.calendarApp?.android);
onMounted(() => checkUpdate());
const token = ref(""), tokenErr = ref("");
async function saveToken() {
  tokenErr.value = "";
  try { await setReleaseToken(token.value); token.value = ""; } catch { tokenErr.value = "That doesn't look like a GitHub token."; }
}
const ERR = { private: "Calendar's releases can't be read without a GitHub token.", token: "GitHub refused the token.", unreachable: "GitHub isn't answering just now." };
</script>

<template>
  <div class="set-tab">
    <section v-if="desktopApp" class="set-sec" aria-labelledby="set-pc">
      <h3 id="set-pc">This computer</h3>
      <label class="set-row">Start Calendar when the computer starts
        <input type="checkbox" class="switch" :checked="desk.autostart" @change="setAutostart($event.target.checked)" />
      </label>
    </section>
    <section class="set-sec" aria-labelledby="set-ver">
      <h3 id="set-ver">Version</h3>
      <p class="set-row">{{ inApp ? "This app" : "Calendar" }} <b>{{ update.app || desk.version }}</b></p>
      <p v-if="update.server && (inApp || update.server !== update.app)" class="set-row">The server <b>{{ update.server }}</b></p>
      <template v-if="!noServer()">
        <p v-if="appBehind()" class="set-warn"><Icon name="download" :size="16" /><span><b>Calendar {{ update.latest }} is out.</b> Download it from the release page and install it over this one; your settings stay.</span></p>
        <p v-if="serverBehind()" class="muted set-note">The server can be updated to {{ update.latest }}: in its folder, run <code>git pull</code> and <code>docker compose up -d --build</code>.</p>
        <p v-else-if="update.latest && !appBehind()" class="muted set-note">Up to date: {{ update.latest }} is the newest.</p>
        <p v-if="update.error" class="muted set-note">{{ ERR[update.error] }}</p>
        <div class="set-acts">
          <button v-if="update.url && (appBehind() || serverBehind())" class="btn tonal sm" @click="openRelease"><Icon name="external" :size="15" />Release page</button>
          <button class="btn ghost sm" :disabled="update.busy" @click="checkUpdate(true)"><Icon name="refresh" :size="15" />{{ update.busy ? "Checking…" : "Check now" }}</button>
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
  </div>
</template>
