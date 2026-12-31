<script setup>
import { ref, nextTick } from "vue";
import { session, call, plainHttp, whyNot } from "../../core/server.js";
import { signOut } from "../../core/session.js";
import { accounts, inApp, isLocalApp, canAddLocal, thisDevice, addLocal, addServer, switchTo, removeAccount } from "../../core/accounts.js";
import { ask } from "../../core/ask.js";
import { toast } from "../../stores/notes.js";
import Icon from "../Icon.vue";

// Settings > Account: who is signed in, the password, the people who can use it and where the calendar is kept.

// Another server, by its address: checked, then opened (it shows its own sign-in).
const adding = ref(false), addr = ref(""), addErr = ref(""), addBusy = ref(false), addEl = ref(null);
async function openAdd() { adding.value = true; addErr.value = ""; await nextTick(); addEl.value?.focus(); }
async function add() {
  addErr.value = ""; addBusy.value = true;
  try { await addServer(addr.value); } // reloads into that server
  catch (e) { addErr.value = e.message; addBusy.value = false; }
}
async function remove(a) {
  if (await ask(`Remove ${a.name}?`, a.kind === "local" ? `Its calendars stay on ${thisDevice.toLowerCase()}, and come back if you add it again.` : "Its calendars stay on that server. You can add it again later.", "Remove")) removeAccount(a.id);
}

// The password: the old one, then the new one twice.
const pw = ref(null), pwErr = ref(""), pwBusy = ref(false);
function openPw() { pw.value = { old: "", next: "", again: "" }; pwErr.value = ""; }
async function savePw() {
  pwErr.value = "";
  if (pw.value.next.length < 8) return (pwErr.value = "The new password needs at least 8 characters.");
  if (pw.value.next !== pw.value.again) return (pwErr.value = "The two new passwords are not the same.");
  pwBusy.value = true;
  try { await call("auth/password", { method: "POST", body: { old: pw.value.old, password: pw.value.next } }); pw.value = null; toast("Password changed", { message: "Your other devices are signed out." }); }
  catch (e) { pwErr.value = e.status === 401 ? "The current password isn't right." : e.status === 429 ? "Too many tries. Wait a few minutes." : `Couldn't change it. ${whyNot(e)}`; }
  finally { pwBusy.value = false; }
}
async function out(everywhere) {
  if (everywhere && !(await ask("Sign out everywhere?", "Every device signed in to this account will need the password again.", "Sign out everywhere"))) return;
  signOut(everywhere);
}
const canPassword = () => session.status === "in" && session.via === "password" && !isLocalApp();
</script>

<template>
  <div class="set-tab">
        <p v-if="plainHttp()" class="set-warn" role="note"><Icon name="shield" :size="16" /><span><b>This connection isn't encrypted.</b>
          The server is reached over plain http, so passwords and calendars cross the network as plain text. Put it behind a reverse proxy with HTTPS, or give it a certificate (TLS_CERT and TLS_KEY).</span></p>
        <section v-if="session.status === 'in' && !isLocalApp()" class="set-sec" aria-labelledby="set-acc">
          <h3 id="set-acc">Your account</h3>
          <p class="set-who"><Icon name="user" :size="18" /><span>Signed in as <b dir="auto">{{ session.user?.name }}</b></span></p>
          <template v-if="canPassword()">
            <button v-if="!pw" class="btn ghost sm" @click="openPw"><Icon name="key" :size="15" />Change password</button>
            <form v-else class="set-form" novalidate @submit.prevent="savePw">
              <label class="fld">Current password<input v-model="pw.old" type="password" autocomplete="current-password" /></label>
              <label class="fld">New password<input v-model="pw.next" type="password" autocomplete="new-password" /><small>At least 8 characters.</small></label>
              <label class="fld">New password again<input v-model="pw.again" type="password" autocomplete="new-password" /></label>
              <p v-if="pwErr" class="err" role="alert">{{ pwErr }}</p>
              <div class="set-btns"><button type="button" class="btn ghost sm" @click="pw = null">Cancel</button><button class="btn filled sm" :disabled="pwBusy">Change password</button></div>
            </form>
          </template>
          <div v-if="session.via === 'password'" class="set-btns">
            <button class="btn ghost sm" @click="out(false)">Sign out</button>
            <button class="btn ghost sm" @click="out(true)">Sign out everywhere</button>
          </div>
        </section>


        <section class="set-sec" aria-labelledby="set-where">
          <h3 id="set-where">Where your calendar is kept</h3>
          <ul class="set-accts">
            <li v-for="a in accounts.list" :key="a.id" :class="{ on: a.id === accounts.active }">
              <Icon :name="a.kind === 'server' ? 'server' : a.kind === 'local' ? 'desks' : 'calendar'" :size="18" />
              <span class="set-aname"><b dir="auto">{{ a.name }}</b><small v-if="a.url">{{ a.url }}</small><small v-else-if="a.kind === 'local'">On {{ thisDevice.toLowerCase() }}, no server needed</small><small v-else>The server this page came from</small></span>
              <span v-if="a.id === accounts.active" class="set-open">Open</span>
              <button v-else class="btn ghost sm" @click="switchTo(a.id)">Open</button>
              <button v-if="a.kind !== 'here' && accounts.list.length > 1" class="ib sm" :aria-label="`Remove ${a.name}`" @click="remove(a)"><Icon name="trash" :size="16" /></button>
            </li>
          </ul>
          <form v-if="adding" class="set-form" novalidate @submit.prevent="add">
            <label class="fld">Server address<input ref="addEl" v-model="addr" inputmode="url" spellcheck="false" autocapitalize="none" placeholder="calendar.example:8080" /></label>
            <p v-if="addErr" class="err" role="alert">{{ addErr }}</p>
            <div class="set-btns"><button type="button" class="btn ghost sm" :disabled="addBusy" @click="adding = false">Cancel</button><button class="btn filled sm" :disabled="addBusy || !addr.trim()">{{ addBusy ? "Checking…" : "Connect" }}</button></div>
          </form>
          <div v-else class="set-btns">
            <button class="btn ghost sm" @click="openAdd"><Icon name="plus" :size="15" />Add a server</button>
            <button v-if="canAddLocal()" class="btn ghost sm" @click="addLocal"><Icon name="desks" :size="15" />Keep one on {{ thisDevice.toLowerCase() }}</button>
          </div>
          <p v-if="!inApp" class="muted set-note">Switching here changes which server this page talks to. Your sign-in for each one is kept on this device.</p>
        </section>
  </div>
</template>
