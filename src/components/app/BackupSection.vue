<script setup>
import { computed, onMounted, ref } from "vue";
import { call, noServer } from "../../core/server.js";
import { loadSettings, saveSettings } from "../../core/reminders.js";
import { saveFile, readFile, fileName } from "../../lib/saveFile.js";
import { colorOf, KIND_LABEL as KIND } from "../../lib/calendar.js";
import SelectBox from "../fields/SelectBox.vue";
import Icon from "../Icon.vue";

// Settings > Backup: a calendar's events as an .ics file, an .ics file's events into a calendar, and a backup of
// everything (each calendar's events and the settings) that can be put back.
const sources = ref([]);
const msg = ref({}); // per action: { text, bad }
const busy = ref("");
const load = async () => { try { sources.value = (await call("calendar/sources")).sources ?? []; } catch { sources.value = []; } };
onMounted(load);
const exportable = computed(() => sources.value.filter((s) => s.kind !== "focus"));
const writable = computed(() => sources.value.filter((s) => s.writable));
// where a file's events go: a calendar of their own, named after the file (R: on its own switch, removable), unless
// one of the calendars on a calendar server is picked
const target = ref("own");
const intoId = computed(() => (writable.value.some((s) => s.id === target.value) ? target.value : "own"));
const intoChoices = computed(() => [["own", "A calendar of its own"], ...writable.value.map((s) => [s.id, s.name])]);
const say = (k, text, bad = false) => { msg.value = { ...msg.value, [k]: { text, bad } }; };
const ERR = { "too-many": "You have as many calendars as Calendar holds (30). Remove one first.", login: "The calendar server refused the password.", "not-calendar": "That file isn't a calendar (.ics) file.", empty: "There are no events in that file.",
  unreachable: "The calendar server isn't answering.", timeout: "The calendar took too long to answer." };

async function exportOne(s) {
  busy.value = "x" + s.id; say("x" + s.id, "");
  try {
    const r = await call(`calendar/export?src=${encodeURIComponent(s.id)}`);
    if (await saveFile(fileName(s.name, "ics"), r.ics, "text/calendar")) say("x" + s.id, `${r.count} ${r.count === 1 ? "event" : "events"} saved.`);
  } catch (e) { say("x" + s.id, ERR[e.data?.error] ?? "Couldn't read that calendar just now.", true); }
  finally { busy.value = ""; }
}

async function importInto(file, into) {
  const text = await readFile(file);
  const r = await call("calendar/import", { method: "POST", body: { src: into, ics: text } });
  return [`${r.added} added`, r.existed ? `${r.existed} already there` : "", r.failed ? `${r.failed} couldn't be added` : "", r.skipped ? `${r.skipped} left out (2000 at most at a time)` : ""].filter(Boolean).join(", ") + ".";
}
async function pickImport(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  busy.value = "import"; say("import", "");
  try {
    if (intoId.value === "own") {
      const r = await call("calendar/upload", { method: "POST", body: { name: file.name, ics: await readFile(file) } });
      say("import", `${r.count} ${r.count === 1 ? "event" : "events"} added as the calendar "${r.source.name}". It's under Uploaded files, with its own switch.`);
      load();
    } else say("import", await importInto(file, intoId.value));
  }
  catch (e) { say("import", e.big ? "That file is too big (5 MB at most)." : ERR[e.data?.error] ?? "Couldn't add the events. Try again.", true); }
  finally { busy.value = ""; }
}

// ---- Everything: one file ----
async function backup() {
  busy.value = "backup"; say("backup", "");
  const out = { app: "calendar", backup: 1, made: new Date().toISOString(), calendars: [], reminders: null };
  let missed = 0;
  try {
    const st = await loadSettings().catch(() => null);
    if (st) out.reminders = { timed: st.timed, allDay: st.allDay };
    for (const s of sources.value) {
      const c = { name: s.name, kind: s.kind, color: s.color, hidden: s.hidden, ...(s.holiday ? { holiday: s.holiday } : {}) };
      if (s.kind !== "focus" && s.kind !== "holiday") {
        try { c.ics = (await call(`calendar/export?src=${encodeURIComponent(s.id)}`)).ics; } catch { missed++; }
      }
      out.calendars.push(c);
    }
    const day = new Date().toISOString().slice(0, 10);
    if (await saveFile(`calendar-backup-${day}.json`, JSON.stringify(out, null, 1), "application/json"))
      say("backup", missed ? `Saved, but ${missed} ${missed === 1 ? "calendar" : "calendars"} couldn't be read, so their events aren't in it.` : "Saved.", !!missed);
  } catch { say("backup", "Couldn't make the backup. Try again.", true); }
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
      const have = sources.value.filter((s) => s.kind === "holiday").map((s) => s.holiday);
      await call("calendar/holidays", { method: "PUT", body: { ids: [...new Set([...have, ...holidays.value.map((c) => c.holiday)])] } });
      await load();
    }
    say("restore", "The usual reminders and holiday lists are back.");
  } catch { say("restore", "Couldn't put them back. Try again.", true); }
  finally { busy.value = ""; }
}
async function restoreEvents(c, i) {
  if (!intoId.value) return;
  busy.value = "r" + i;
  try { restored.value.done = { ...restored.value.done, [i]: { text: await importInto(new Blob([c.ics]), intoId.value) } }; }
  catch (e) { restored.value.done = { ...restored.value.done, [i]: { text: ERR[e.data?.error] ?? "Couldn't add them. Try again.", bad: true } }; }
  finally { busy.value = ""; }
}
const intoName = computed(() => writable.value.find((s) => s.id === intoId.value)?.name ?? "");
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
            <p v-if="!writable.length" class="muted set-note">To put events back, first add a calendar from a calendar server under Calendars.</p>
            <template v-else>
              <p class="muted set-note">Each calendar's events go into {{ writable.length > 1 ? "the calendar picked below" : intoName }}. Events already there are left as they are.</p>
              <div v-for="(c, i) in withEvents" :key="i" class="set-row bk-line">
                <span><i class="bk-dot" :style="{ background: colorOf(c.color) }"></i>{{ c.name }}<small v-if="restored.done[i]" :class="{ err: restored.done[i].bad }">{{ restored.done[i].text }}</small></span>
                <button class="btn ghost sm" :disabled="!!busy" @click="restoreEvents(c, i)">{{ busy === "r" + i ? "Adding…" : "Add its events" }}</button>
              </div>
            </template>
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
        <p v-if="!exportable.length" class="muted set-note">No calendars yet.</p>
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
