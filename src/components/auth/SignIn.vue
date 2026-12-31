<script setup>
import { hourOpts } from "../../lib/calendar.js";
import { ref, computed, nextTick } from "vue";
import { session, serverBase, setup, plainHttp } from "../../core/server.js";
import { signIn } from "../../core/session.js";
import { inApp, accounts, activeAccount, switchTo } from "../../core/accounts.js";
import { clockNow } from "../../core/today.js";
import Logo from "../Logo.vue";

// The sign-in screen; on a brand-new server it makes the first account instead.
// A page opened from a file isn't served by a server, so it also asks for the server's address. The apps don't:
// there the address is the open account's (Settings → Accounts), and the other accounts are a press away.
// The time and date sit above it.
const first = computed(() => session.status === "setup");
// A browser's other servers are accounts too: their address is the account's, never asked here.
const needsServer = !inApp && (location.protocol === "file:" || (!!serverBase() && activeAccount()?.kind === "here"));
const acc = inApp || activeAccount()?.kind === "server" ? activeAccount() : null;
const others = computed(() => accounts.list.filter((a) => a.id !== accounts.active));
const server = ref(serverBase());
const name = ref("");
const password = ref("");
const again = ref("");
const error = ref("");
const field = ref(""); // the field the error is about: code, password, again, or "" for the whole form
const busy = ref(false);
const form = ref(null);
async function fail(msg, at = "") {
  error.value = msg; field.value = at;
  await nextTick();
  form.value?.querySelector(at ? `[data-f="${at}"]` : "input")?.focus();
}
async function go() {
  error.value = ""; field.value = "";
  if (first.value && password.value.length < 8) return fail("The password needs at least 8 characters.", "password");
  if (first.value && password.value !== again.value) return fail("The two passwords are not the same.", "again");
  busy.value = true;
  try { await signIn(name.value.trim(), password.value, { first: first.value, server: needsServer ? server.value : undefined }); }
  catch (e) {
    if (first.value && setup.wrong) fail("That setup code isn't right. It's the one set in CALENDAR_SETUP_CODE on the server.", "code");
    else fail(e.message, /match/.test(e.message) ? "password" : "");
  }
  finally { busy.value = false; }
}
const bad = (f) => (field.value === f ? "true" : null);
const time = computed(() => new Date(clockNow.value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...hourOpts }));
const date = computed(() => new Date(clockNow.value).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }));
</script>

<template>
  <div class="gate">
    <div class="gate-clock" aria-hidden="true"><b>{{ time }}</b><span>{{ date }}</span></div>
    <form ref="form" class="gate-card glass-pop" novalidate @submit.prevent="go">
      <header class="gate-head">
        <Logo :size="52" />
        <h1>{{ first ? "Welcome to Calendar" : "Sign in" }}</h1>
        <p class="muted">{{ first ? "Make your account on this server." : acc?.kind === "server" ? `Your calendar at ${acc.name}.` : "Your calendars, on your own server." }}</p>
      </header>
      <label v-if="needsServer" class="fld">Server address<input v-model="server" placeholder="https://calendar.example" inputmode="url" autocomplete="url" /></label>
      <label v-if="first && setup.needed" class="fld">Setup code
        <input v-model="setup.code" data-f="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required aria-describedby="code-hint" :aria-invalid="bad('code')" />
        <small id="code-hint">The code set in <code>CALENDAR_SETUP_CODE</code> on the server.</small>
      </label>
      <label class="fld">Name<input v-model="name" autocomplete="username" autocapitalize="none" required /></label>
      <label class="fld">Password<input v-model="password" data-f="password" type="password" :autocomplete="first ? 'new-password' : 'current-password'" required
        :aria-describedby="first ? 'pw-rule' : null" :aria-invalid="bad('password')" />
        <small v-if="first" id="pw-rule">At least 8 characters.</small>
      </label>
      <label v-if="first" class="fld">Password again<input v-model="again" data-f="again" type="password" autocomplete="new-password" required :aria-invalid="bad('again')" /></label>
      <p v-if="plainHttp()" class="gate-warn">This connection isn't encrypted (http): the password crosses the network as plain text.</p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <button class="btn filled" :disabled="busy">{{ busy ? "One moment…" : first ? "Make my account" : "Sign in" }}</button>
      <div v-if="others.length" class="gate-switch">
        <span class="muted">Or open</span>
        <button v-for="o in others" :key="o.id" type="button" class="btn ghost sm" @click="switchTo(o.id)"><span>{{ o.name }}</span></button>
      </div>
    </form>
  </div>
</template>
