<script setup>
import { computed, onMounted, ref } from "vue";
import { call, noServer, whyNot } from "../../core/server.js";
import { loadSettings, saveSettings } from "../../core/reminders.js";
import { saveFile, readFile, fileName } from "../../lib/saveFile.js";
import { fileAdder } from "../../lib/addFile.js";
import { colorOf, KIND_LABEL as KIND, problemText } from "../../lib/calendar.js";
import SelectBox from "../fields/SelectBox.vue";
import Icon from "../Icon.vue";

// Settings > Backup: a calendar's events as an .ics file, an .ics file's events into a calendar, and a backup of
// everything (each calendar's events and the settings) that can be put back.
const sources = ref([]);
const msg = ref({}); // per action: { text, bad }
const busy = ref("");
const loadErr = ref("");
const fetchSources = async () => { sources.value = (await call("calendar/sources")).sources ?? []; loadErr.value = ""; };
const load = async () => { try { await fetchSources(); } catch (e) { loadErr.value = `Couldn't load your calendars. ${whyNot(e)}`; } };
onMounted(load);
const exportable = computed(() => sources.value.filter((s) => s.kind !== "focus"));
const writable = computed(() => sources.value.filter((s) => s.writable));
// where a file's events go: a calendar of their own, named after the file (R: on its own switch, removable), unless
// one of the calendars on a calendar server is picked
const target = ref("own");
const backTo = ref("own"); // the same, for a backup's calendars
const known = (id) => (writable.value.some((s) => s.id === id) ? id : "own");
const intoId = computed(() => known(target.value)), backId = computed(() => known(backTo.value));
const intoChoices = computed(() => [["own", "A calendar of its own"], ...writable.value.map((s) => [s.id, s.name])]);
const say = (k, text, bad = false) => { msg.value = { ...msg.value, [k]: { text, bad } }; };
const ERR = { "too-many": "You have as many calendars as Calendar holds (30). Remove one first.", login: "The calendar server refused the password.", "not-calendar": "That file isn't a calendar (.ics) file.", empty: "There are no events in that file.",
  unreachable: "The calendar server isn't answering.", timeout: "The calendar took too long to answer." };
const FILE = ["file-unreadable", "file-empty", "file-gone"]; // (the server's own file of it: problemText says what to do)

async function exportOne(s) {
  busy.value = "x" + s.id; say("x" + s.id, "");
  try {
    const r = await call(`calendar/export?src=${encodeURIComponent(s.id)}`);
    if (await saveFile(fileName(s.name, "ics"), r.ics, "text/calendar")) say("x" + s.id, `${r.count} ${r.count === 1 ? "event" : "events"} saved.`);
  } catch (e) { say("x" + s.id, FILE.includes(e.data?.error) ? problemText(e.data.error, s).fix : ERR[e.data?.error] ?? "Couldn't read that calendar just now.", true); }
  finally { busy.value = ""; }
}

const adder = fileAdder();
async function addEvents(name, file, into) {
  if (loadErr.value) await fetchSources(); // (the adder must know which calendars there were before)
  const r = await adder(name, await readFile(file), into, sources.value.map((s) => s.id));
  if (into === "own") load();
  return r;
}
async function pickImport(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  busy.value = "import"; say("import", "");
  try { const r = await addEvents(file.name, file, intoId.value); say("import", r.text, !!r.failed); }
  catch (e) { say("import", e.big ? "That file is too big (5 MB at most)." : ERR[e.data?.error] ?? `Couldn't add the events. ${whyNot(e)}`, true); }
  finally { busy.value = ""; }
}

// ---- Everything: one file ----
async function backup() {
  busy.value = "backup"; say("backup", "");
  const out = { app: "calendar", backup: 1, made: new Date().toISOString(), calendars: [], reminders: null };
  const missed = []; // the calendars whose events couldn't be read
  try {
    await fetchSources(); // (as they are now: a list that didn't load must not make an empty backup)
    const st = await loadSettings();
    if (st) out.reminders = { timed: st.timed, allDay: st.allDay };
    for (const s of sources.value) {
      const c = { name: s.name, kind: s.kind, color: s.color, hidden: s.hidden, ...(s.holiday ? { holiday: s.holiday } : {}) };
      if (s.kind !== "focus" && s.kind !== "holiday") {
        try { c.ics = (await call(`calendar/export?src=${encodeURIComponent(s.id)}`)).ics; } catch { missed.push(s.name); }
      }
      out.calendars.push(c);
    }
    const day = new Date().toISOString().slice(0, 10);
    if (await saveFile(`calendar-backup-${day}.json`, JSON.stringify(out, null, 1), "application/json")) {
      const without = [missed.length && `the events of ${missed.join(", ")}`, !st && "your usual reminders"].filter(Boolean).join(" and ");
      say("backup", without ? `Saved, but without ${without}: they couldn't be read.` : "Saved.", !!without);
    }
  } catch (e) { say("backup", `Couldn't make the backup. ${whyNot(e)}`, true); }
  finally { busy.value = ""; }
}

// Putting a backup back: the usual reminders and the holiday lists at once; each calendar's events into a calendar here.
const restored = ref(null); // the backup read: { calendars, reminders }
async function pickRestore(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  say("restore", "");
  try {
    const b = JSON.parse(await readFile(file, 50_000_000));
    if (b?.app !== "calendar" || !Array.isArray(b.calendars)) throw new Error("not a backup");
    restored.value = { calendars: b.calendars.filter((c) => c && typeof c.name === "string").slice(0, 100), reminders: b.reminders ?? null, done: {} };
  } catch (e) { restored.value = null; say("restore", e.big ? "That file is too big." : "That file isn't a Calendar backup.", true); }
}
const holidays = computed(() => restored.value?.calendars.filter((c) => c.kind === "holiday" && c.holiday) ?? []);
const withEvents = computed(() => restored.value?.calendars.filter((c) => typeof c.ics === "string" && /BEGIN:VEVENT/i.test(c.ics)) ?? []);
async function restoreSettings() {
  busy.value = "restore"; say("restore", "");
  try {
    const r = restored.value.reminders;
    if (r && Array.isArray(r.timed) && Array.isArray(r.allDay)) await saveSettings({ timed: r.timed, allDay: r.allDay });
    if (holidays.value.length) {
      await fetchSources(); // (the lists on now stay on)
      const have = sources.value.filter((s) => s.kind === "holiday").map((s) => s.holiday);
      await call("calendar/holidays", { method: "PUT", body: { ids: [...new Set([...have, ...holidays.value.map((c) => c.holiday)])] } });
      await load();
    }
    say("restore", "The usual reminders and holiday lists are back.");
  } catch (e) { say("restore", `Couldn't put them back. ${whyNot(e)}`, true); }
  finally { busy.value = ""; }
}
async function restoreEvents(c, i) {
  const into = backId.value, b = restored.value, say = (x) => { b.done = { ...b.done, [i]: x }; };
  busy.value = "r" + i;
  // (into: all of them are there. Some couldn't be added: the button stays, those already there are left as they are)
  try { const r = await addEvents(c.name, new Blob([c.ics]), into); say(r.failed ? { text: r.text, bad: true } : { text: r.text, into }); }
  catch (e) { say({ text: e.big ? "It's too big to add (5 MB at most)." : ERR[e.data?.error] ?? `Couldn't add them. ${whyNot(e)}`, bad: true }); }
  finally { busy.value = ""; }
}
const intoName = computed(() => writable.value.find((s) => s.id === backId.value)?.name ?? "");
</script>

<template>
  <div class="set-tab">
    <p v-if="noServer()" class="muted">Backups need a Calendar server. Add one under Account.</p>
    <template v-else>
      <section class="set-sec" aria-labelledby="bk-all">
        <h3 id="bk-all">Everything</h3>
        <p class="muted set-note">One file with every calendar's events and your settings. Passwords and keys aren't in it.</p>
        <div class="set-acts">
          <button class="btn tonal sm" :disabled="!!busy" @click="backup"><Icon name="download" :size="15" />{{ busy === "backup" ? "Making the backup…" : "Download a backup" }}</button>
          <label class="btn ghost sm bk-file"><Icon name="upload" :size="15" />Put a backup back<input type="file" accept=".json,application/json" @change="pickRestore" /></label>
        </div>
        <p v-if="msg.backup?.text" :class="msg.backup.bad ? 'err' : 'muted set-note'" role="status">{{ msg.backup.text }}</p>
        <p v-if="msg.restore?.text" :class="msg.restore.bad ? 'err' : 'muted set-note'" role="status">{{ msg.restore.text }}</p>
        <div v-if="restored" class="bk-restore">
          <p v-if="restored.reminders || holidays.length" class="set-row bk-line">
            <span>The usual reminders{{ holidays.length ? ` and ${holidays.length} holiday ${holidays.length === 1 ? "list" : "lists"}` : "" }}</span>
            <button class="btn tonal sm" :disabled="!!busy" @click="restoreSettings">Put back</button>
          </p>
          <template v-if="withEvents.length">
              <label v-if="writable.length" class="set-row">Where the events go
                <SelectBox v-model="backTo" :options="intoChoices" label="Where the events go" />
              </label>
              <p class="muted set-note">{{ backId === "own" ? "Each one comes back as a calendar of its own, under Uploaded files." : `The events go into ${intoName}. Events already there are left as they are.` }}</p>
              <div v-for="(c, i) in withEvents" :key="i" class="set-row bk-line">
                <span><i class="bk-dot" :style="{ background: colorOf(c.color) }"></i>{{ c.name }}<small v-if="restored.done[i]" :class="{ err: restored.done[i].bad }">{{ restored.done[i].text }}</small></span>
                <button class="btn ghost sm" :disabled="!!busy || restored.done[i]?.into === backId" @click="restoreEvents(c, i)">{{ busy === "r" + i ? "Adding…" : restored.done[i]?.into === backId ? "Added" : "Add its events" }}</button>
              </div>
          </template>
          <p v-if="restored.calendars.some((c) => c.kind === 'dav' || c.kind === 'ics' || c.kind === 'focus' || c.kind === 'feed')" class="muted set-note">
            Calendars from servers, links and Priore need their address or password again: add them under Calendars.</p>
        </div>
      </section>

      <section class="set-sec" aria-labelledby="bk-one">
        <h3 id="bk-one">One calendar as a file</h3>
        <p class="muted set-note">An .ics file that other calendar apps can open.</p>
        <div v-for="s in exportable" :key="s.id" class="set-row bk-line">
          <span><i class="bk-dot" :style="{ background: colorOf(s.color) }"></i>{{ s.name }}<small>{{ msg["x" + s.id]?.text || KIND[s.kind] }}</small></span>
          <button class="btn ghost sm" :disabled="!!busy" :aria-label="`Download ${s.name}`" @click="exportOne(s)"><Icon name="download" :size="15" />{{ busy === "x" + s.id ? "Reading…" : "Download" }}</button>
        </div>
        <p v-if="loadErr" class="err err-row" role="alert"><span>{{ loadErr }}</span><button class="btn ghost sm" @click="load">Try again</button></p>
        <p v-else-if="!exportable.length" class="muted set-note">No calendars yet.</p>
      </section>

      <section class="set-sec" aria-labelledby="bk-in">
        <h3 id="bk-in">Add events from a file</h3>
        <p class="muted set-note">The events of an .ics file from another calendar app. On their own, they're a calendar named after the file, with its own switch, that you can remove with all its events. Or put them into a calendar on your calendar server, where they can be changed.</p>
        <div class="set-acts">
          <SelectBox v-if="writable.length" v-model="target" :options="intoChoices" label="Where they go" />
          <label class="btn tonal sm bk-file" :class="{ off: !!busy }"><Icon name="upload" :size="15" />{{ busy === "import" ? "Adding…" : "Choose a file" }}<input type="file" accept=".ics,text/calendar" :disabled="!!busy" @change="pickImport" /></label>
        </div>
        <p v-if="msg.import?.text" :class="msg.import.bad ? 'err' : 'muted set-note'" role="status">{{ msg.import.text }}</p>
      </section>
    </template>
  </div>
</template>
