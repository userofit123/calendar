<script setup>
import { defaultCal, setDefaultCal } from "../../core/defaultCal.js";
import SelectBox from "../fields/SelectBox.vue";
import { candlesUrl, CANDLE_MINUTES } from "../../lib/candles.js";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { call, api, serverBase, noAnswer, whyNot } from "../../core/server.js";
import Icon from "../Icon.vue";
import { prioreKeys, forgetPrioreKeys, keyLabel, keyProblem } from "../../lib/prioreKeys.js";
import ColorPop from "../fields/ColorPop.vue";
import CertQuestion from "./CertQuestion.vue";
import { PALETTE, PICKS, colorOf, KIND_LABEL as KIND, problemText, netReason, hourOpts } from "../../lib/calendar.js";
import { ask } from "../../core/ask.js";
import { save, saver, sourceSaver } from "../../core/save.js";
import { toast } from "../../stores/notes.js";
import { incoming } from "../../core/incoming.js";

// Your calendars, and where to add more: a CalDAV calendar server, holidays (switched on and off), any calendar link,
// Priore's tasks, and other apps that send their events. Each is set up once and is the same on every device.
const data = ref(null);
const err = ref("");
async function load() {
  err.value = "";
  try { data.value = await call(`calendar/sources?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "")}&lang=${encodeURIComponent(navigator.language ?? "")}`); }
  catch { err.value = "Can't reach the calendar server."; }
}
const list = computed(() => data.value?.sources ?? []);
// where new events go (also Quick add's): the calendars you can write to
const canWrite = computed(() => list.value.filter((s) => s.writable && !s.hidden));
const defaultChoices = computed(() => canWrite.value.map((s) => [s.id, s.name]));
const defaultNow = computed({ get: () => (canWrite.value.some((s) => s.id === defaultCal.value) ? defaultCal.value : canWrite.value[0]?.id ?? ""), set: setDefaultCal });

// was: what the server has, put back when the change isn't saved
const saveSource = sourceSaver(() => list.value);
const patch = (s, body, was) => save(saveSource(s, body, was));
// a calendar always has a name: left empty, the box shows the one it has again
function rename(s, box) {
  const name = box.value.trim();
  box.value = name || s.name;
  if (name && name !== s.name) patch(s, { name });
}
// Remove asks by turning into a bin that the next press uses. It turns back by itself after a while (long
// enough to hear it said by a screen reader, sureText), when the focus leaves it, and when something else is pressed.
const sure = ref(null);
let sureT = 0;
const pressedElsewhere = (e) => { if (!e.target.closest?.(".cs-sure")) unsure(); };
function unsure() { sure.value = null; clearTimeout(sureT); removeEventListener("pointerdown", pressedElsewhere, true); }
function askSure(id) { unsure(); sure.value = id; sureT = setTimeout(unsure, 12_000); addEventListener("pointerdown", pressedElsewhere, true); }
const sureText = computed(() => { const s = list.value.find((x) => x.id === sure.value); return s ? `Remove ${s.name}? Press the button again to remove it.` : ""; });
onBeforeUnmount(unsure);
async function remove(s) {
  // an uploaded file's calendar: asked in a window, since its events go with it and can't come back but by the file
  if (s.kind === "upload") { if (!(await ask(`Remove "${s.name}"?`, "Its events are removed from Calendar. The file you uploaded isn't changed.", "Remove"))) return; }
  else if (sure.value !== s.id) { askSure(s.id); return; }
  unsure();
  // (404: another device removed it already)
  const gone = call(`calendar/sources?id=${encodeURIComponent(s.id)}`, { method: "DELETE" }).catch((e) => { if (e.status !== 404) throw e; });
  if (await save(gone, { title: `Couldn't remove ${s.name}` })) data.value.sources = list.value.filter((x) => x.id !== s.id);
}
const swatch = ref(null); // the calendar whose colours are open
// the calendar whose "any colour" popup is open, its button, and the colour it had: kept on the server once it closes
const own = ref(null);
// pressed again while open, the swatch closes it the way a press outside does: the colour chosen is saved
function openOwn(s, el) { if (own.value?.id === s.id) closeOwn(s, false); else own.value = { id: s.id, el, was: s.color }; }
function closeOwn(s, refocus) {
  const { el, was } = own.value;
  own.value = null;
  if (s.color !== was) patch(s, { color: s.color }, { color: was });
  if (refocus) el.focus();
}

// ---- Holidays: one switch per list ----
const holidays = computed(() => {
  const h = data.value?.holidays;
  if (!h) return [];
  const short = (n) => n.replace(/^Holidays in /, "");
  const countries = h.countries.map((c) => ({ ...c, label: short(c.name) })).sort((a, b) => (b.id === h.suggested) - (a.id === h.suggested) || a.label.localeCompare(b.label));
  const faiths = h.other.map((c) => ({ ...c, label: c.name, faith: true }));
  const n = countries[0]?.id === h.suggested ? 1 : 0;
  return [...countries.slice(0, n), ...faiths, ...countries.slice(n)];
});
const holidaysNow = () => list.value.filter((s) => s.holiday).map((s) => s.holiday);
const holidaysNext = ref(null); // the ones on, as switched, while that's being saved
const holidayOn = (id) => (holidaysNext.value ?? holidaysNow()).includes(id);
const allCountries = ref(false);
const holFind = ref("");
const shownHolidays = computed(() => {
  const q = holFind.value.trim().toLowerCase();
  if (allCountries.value && q) return holidays.value.filter((h) => h.label.toLowerCase().includes(q));
  return holidays.value.filter((h) => allCountries.value || h.faith || h.id === data.value.holidays.suggested || holidayOn(h.id));
});
const saveHolidays = saver(async (body) => {
  const { sources } = await call("calendar/holidays", { method: "PUT", body });
  const here = new Map(list.value.map((s) => [s.id, s])); // (those already here stay as they are: a change may be on its way)
  data.value.sources = sources.map((s) => here.get(s.id) ?? s);
  return { ids: holidaysNow() };
}, (v, busy) => (holidaysNext.value = busy ? v.ids : null));
const toggleHoliday = (id, on) => save(saveHolidays(({ ids }) => ({ ids: on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id) }), { was: { ids: holidaysNow() } }));

// ---- The calendar server here ----
const servers = ref(null);
const serversErr = ref(""); // why they couldn't be asked for
const docker = ref(""); // why the server couldn't look for them (server/index.js, dockerGet)
const ADDRESS = "You can still add a calendar server by its address, below.";
const DOCKER = {
  denied: `Docker doesn't let Calendar see which calendar servers run here. To allow it, open docker-compose.yml, remove the # in front of the socket-proxy lines and of DOCKER_HOST, then run docker compose up -d. ${ADDRESS}`,
  "denied-host": `Calendar can't see which calendar servers run here, because the account it runs under isn't allowed to use Docker. ${ADDRESS}`,
  proxy: `The Docker socket proxy doesn't let Calendar see which calendar servers run here. To allow it, set CONTAINERS: 1 for socket-proxy in docker-compose.yml, then run docker compose up -d. ${ADDRESS}`,
  away: `Docker isn't answering, so Calendar can't see which calendar servers run here. Check that Docker is running, and socket-proxy if you use it. ${ADDRESS}`,
  "ask-admin": `Calendar couldn't look for calendar servers here. An admin can see why on this page. ${ADDRESS}`,
};
const browse = reactive({}); // server id → { state, calendars, user, pass }
async function loadServers() {
  servers.value = null; serversErr.value = "";
  try { const r = await call("calendar/servers"); docker.value = r.docker ?? ""; servers.value = r.servers; }
  catch (e) { servers.value = []; serversErr.value = `Couldn't look for calendar servers. ${whyNot(e)}`; return; }
  for (const s of servers.value) if (s.state !== "unreachable") showCalendars(s);
}
async function showCalendars(s, signIn = false) {
  browse[s.id] ??= { state: "wait", calendars: [], user: "", pass: "", why: "" };
  const b = browse[s.id];
  b.state = "wait";
  try {
    const r = await call("calendar/browse", { method: "POST", body: { ...(s.address ? { address: s.address } : { server: s.id }), trust: b.trust || undefined, ...(signIn ? { user: b.user, pass: b.pass } : {}) } });
    Object.assign(b, { state: "ok", calendars: r.calendars });
  } catch (e) {
    const code = e.data?.error;
    if (code === "cert") { Object.assign(b, { state: "cert", cert: e.data }); return; }
    b.state = code === "too-many" ? "slow" : code === "login" ? (signIn ? "bad" : "login") : "unreachable";
    const said = `${s.product} answered with an error${e.data?.status ? ` (${e.data.status})` : ""}, not like a calendar server. Check that the address goes to the CalDAV server itself (Radicale's own address and port), not a page in front of it.`;
    b.why = { blocked: "That address can't be used.", address: "That isn't a web address.", "not-caldav": "That address doesn't answer like a calendar server. Try the address of Radicale itself, like https://radicale.example/.",
      answered: said }[code] ?? (e.data?.detail ? `${s.product} isn't answering. ${netReason(e.data.detail)}` : "");
  }
}
// ---- A calendar server somewhere else, by its address (Radicale on another machine, Nextcloud, Baïkal) ----
// The ones already used by a calendar come back here, so more of their calendars can be added.
const typed = ref([]);
const addressOf = (v) => { try { const u = new URL(v.trim()); if (!/^https?:$/.test(u.protocol)) return null; u.hash = ""; u.search = ""; return u.href.replace(/\/?$/, "/"); } catch { return null; } };
const byAddress = (a) => ({ id: `addr:${a}`, address: a, product: "CalDAV server", name: new URL(a).host });
const remote = computed(() => {
  const ids = new Set([...typed.value, ...list.value.filter((x) => x.server?.startsWith("addr:")).map((x) => x.server.slice(5))]);
  return [...ids].map(byAddress);
});
const allServers = computed(() => (servers.value ? [...servers.value, ...remote.value] : null));
const other = reactive({ url: "", err: "" });
// A server with its own certificate (a home server's): trusted once you've seen its fingerprint; nothing is sent before.
// The calendars already here from that server are put right with it.
function trustCert(s) {
  const b = browse[s.id], x = list.value.find((c) => c.server === s.id && c.problem === "cert-changed");
  b.trust = b.cert.fingerprint;
  showCalendars(s);
  nextTick(() => boxes[s.id]?.focus({ preventScroll: true })); // (the question is gone: the focus stays with its server, whose calendars come next)
  if (x) newCert(x, b.trust, false);
}
// A calendar whose server has another certificate now: first the question, then (trust: the fingerprint seen) the new one
// is kept, for every calendar of that server. Its list of calendars below is asked for again with it.
const boxes = {}; // a server's or a calendar's id → its element
const certs = reactive({}); // calendar id → { cert, busy, err }
async function newCert(s, trust, below = true) {
  certs[s.id] ??= { cert: null, busy: false, err: "" };
  const c = certs[s.id]; // (read back: the one the page watches)
  if (c.busy) return;
  Object.assign(c, { busy: true, err: "" });
  try {
    const { ids } = await call(`calendar/sources/cert?id=${encodeURIComponent(s.id)}`, { method: "POST", body: { trust } });
    for (const x of list.value) if (ids.includes(x.id)) { delete x.problem; delete certs[x.id]; }
    const server = below && allServers.value?.find((x) => x.id === s.server);
    // (the question is gone: the focus goes to its calendar's switch)
    if (below) nextTick(() => { if (document.activeElement === document.body) boxes[s.id]?.querySelector(".switch")?.focus({ preventScroll: true }); });
    if (server) { if (browse[server.id]) browse[server.id].trust = trust; showCalendars(server); }
  } catch (e) {
    if (e.data?.error === "cert") c.cert = e.data;
    else c.err = `Couldn't check the certificate. ${e.data?.detail ? netReason(e.data.detail) : whyNot(e)}`;
  } finally { c.busy = false; }
}
function connect() {
  const a = addressOf(other.url);
  other.err = a ? "" : "Type the server's address, starting with https:// or http://.";
  if (!a) return;
  if (!typed.value.includes(a)) typed.value = [...typed.value, a];
  other.url = "";
  showCalendars(byAddress(a));
}
// A server by address already in use is asked for its calendars with the login kept (server side).
watch(remote, (l) => l.forEach((s) => { if (!browse[s.id]) showCalendars(s); }), { immediate: true });
const added = (server, x) => list.value.some((s) => s.kind === "dav" && s.server === server && s.name === x.name);
// Every calendar of that account not added yet, one after another (each is checked by the server as it goes in).
const notAdded = (s) => (browse[s.id]?.calendars ?? []).filter((x) => !added(s.id, x));
async function addAll(s) { for (const x of notAdded(s)) if (!(await addDav(s, x))) break; }
async function addDav(s, x) {
  if (added(s.id, x)) return true;
  const b = browse[s.id];
  addingTo.value = s.id;
  return add({ kind: "dav", name: x.name, dav: { ...(s.address ? { address: s.address } : { server: s.id }), trust: b.trust || undefined, url: x.url, ...(b.user ? { user: b.user, pass: b.pass } : {}) } });
}

// ---- Adding: a link, Priore, a feed ----
const link = reactive({ name: "", url: "" });
// a webcal:// link Calendar was opened with (core/incoming.js): the Web link tab, with it filled in
onMounted(() => { if (incoming.link) { tab.value = "link"; link.url = incoming.link; incoming.link = ""; } });
const feed = reactive({ name: "", key: "", copied: false });
const busy = ref(false);
// why a calendar couldn't be added: said in the form (or under the server) it was sent from, where it was pressed
const addErr = ref(""), addingTo = ref(null); // (addingTo: the server whose calendar was pressed)
const focus = reactive({ url: "https://app.priore.app", key: "" });
const ERR = { "bad-key": "Priore said no to that key. Check it, and that it can read.", key: "Paste the API key.", blocked: "That address can't be used.", "home-only": "Only an admin can add an address on the home network.", name: "Give it a name.", exists: "That calendar is already in your list.", "too-many": "You can have up to 30 calendars.", slow: "Too many tries. Wait a minute, then add it again.", login: "The server didn't accept that name or password.", address: "That calendar isn't on this server any more.",
  timeout: "The calendar server took too long to answer. If the calendar isn't in your list, add it again." };
async function add(body) {
  busy.value = true; addErr.value = "";
  try {
    const r = await call("calendar/sources", { method: "POST", body });
    data.value.sources = [...list.value, r.source];
    return r;
  } catch (e) {
    if (noAnswer(e)) load(); // (it may be in the list all the same)
    addErr.value = (ERR[e.data?.error] ?? `Couldn't add it. ${whyNot(e)}`) + (e.data?.detail ? ` ${netReason(e.data.detail)}` : "");
    return null;
  }
  finally { busy.value = false; }
}
// Candle-lighting for a place: found on the map service (server/geo.js), then Hebcal's link for it (lib/candles.js),
// in your own time zone
const candles = reactive({ place: "", minutes: 18 });
async function addCandles() {
  addErr.value = "";
  const place = candles.place.trim();
  if (!place) return;
  let r;
  try { r = await call(`geo?q=${encodeURIComponent(place)}`); }
  catch (e) { addErr.value = `Couldn't look up “${place}”. ${whyNot(e)}`; return; }
  if (r.error) { addErr.value = `Couldn't look up “${place}”. The map service isn't answering. Try again later.`; return; }
  const found = r.found;
  if (!found) { addErr.value = `Couldn't find “${place}”. Try the city's name, or the city and country.`; return; }
  const tzid = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const url = candlesUrl({ lat: found.lat, lon: found.lon, tzid, minutes: candles.minutes });
  if (await add({ kind: "ics", name: `Candle-lighting · ${place}`.slice(0, 60), url })) candles.place = "";
}
async function addLink() { if (await add({ kind: "ics", name: link.name, url: link.url.trim() })) Object.assign(link, { name: "", url: "" }); }
async function addFocus() { if (await add({ kind: "focus", url: focus.url.trim(), key: focus.key.trim() })) { focus.key = ""; loadKeys(); } }
// Priore keys typed before: one press adds that account's tasks. Several accounts are fine.
const keys = ref(null);
const keysErr = ref("");
async function loadKeys() {
  forgetPrioreKeys(); keysErr.value = "";
  try { keys.value = await prioreKeys(true); }
  catch (e) { if (e.status !== 404) keysErr.value = `Couldn't load your saved Priore keys. ${whyNot(e)}`; } // (404: an older server, which keeps none)
}
const inCalendar = (k) => k.used?.some((x) => x.calendar);
async function addKept(k) { if (await add({ kind: "focus", keyId: k.id })) loadKeys(); }
async function addFeed() { const r = await add({ kind: "feed", name: feed.name.trim() }); if (r) Object.assign(feed, { name: "", key: r.key, copied: false }); }
// A new key stops the app's current one, so it asks first.
async function newKey(s) {
  if (!(await ask(`New key for ${s.name}?`, "The key the app has now stops working. You'll need to give the app the new one.", "Make new key"))) return;
  tab.value = "apps";
  await save(call(`calendar/sources/key?id=${encodeURIComponent(s.id)}`, { method: "POST" }).then((r) => Object.assign(feed, { key: r.key, copied: false })), { title: "Couldn't make a new key" });
}
const feedUrl = computed(() => new URL(api("calendar/feed"), location.href).href);
async function copy(text) { try { await navigator.clipboard.writeText(text); feed.copied = true; } catch { toast("Couldn't copy the key", { message: "Select it and copy it yourself.", level: "warn" }); } }
const tab = ref("server");
watch(tab, () => (addErr.value = ""));
// Other apps send events to a server's address: the phone's own account has none they can reach.
const onPhone = !!window.calendarPhone && serverBase() === window.calendarPhone.url;
const TABS = [{ id: "server", label: "Calendar server" }, { id: "holidays", label: "Holidays" }, { id: "link", label: "Web link" }, { id: "focus", label: "Priore" },
  ...(onPhone ? [] : [{ id: "apps", label: "Other apps" }])];
// The calendar servers' addresses as other devices reach them: on the server's own name, or else the one this page reached
// Calendar by. "localhost" is every device itself, so then the name is left open ("…") and the text says what goes there.
const serverHost = new URL(api("calendar/sources"), location.href).hostname, nameless = !serverHost || /^(localhost|127\.[\d.]+|\[::1\])$/.test(serverHost);
// (called: what it is, or its own name where that says nothing or two are the same)
const devices = computed(() => (data.value?.devices ?? []).map((d, i, all) => {
  const host = d.host ? (d.host.includes(":") ? `[${d.host}]` : d.host) : nameless ? null : serverHost;
  const called = d.product === "CalDAV" || all.some((x) => x !== d && x.product === d.product) ? d.name : d.product;
  return { called, https: d.https, open: !host, url: `${d.https ? "https" : "http"}://${host ?? "…"}:${d.port}${d.path}` };
}));
const sent = (t) => (t ? `last sent ${new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...hourOpts })}` : "nothing sent yet");
onMounted(() => { load(); loadServers(); loadKeys(); });
</script>

<template>
  <div class="cs-embed">
    <div class="cs-body">
      <p v-if="err" class="srv-err err-row" role="alert"><span>{{ err }}</span><button class="btn ghost sm" @click="load">Try again</button></p>
      <section class="cs-sec" aria-labelledby="cs-yours">
        <h3 id="cs-yours">Your calendars</h3>
        <p class="sr-only" role="status">{{ sureText }}</p>
        <p class="cs-hint">Every calendar here shows on all your devices.</p>
        <div v-if="!data && !err" class="w-loading"><i class="sk" /><i class="sk" /></div>
        <p v-else-if="data && !list.length" class="cs-hint">None yet. Add one below.</p>

        <div v-for="s in list" :key="s.id" :ref="(el) => (boxes[s.id] = el)" class="cs-row">
          <button class="cs-color" :style="{ '--c': colorOf(s.color) }" :aria-label="`Colour of ${s.name}`" :aria-expanded="swatch === s.id" @click="swatch = swatch === s.id ? null : s.id"></button>
          <span class="cs-name">
            <input :value="s.name" :aria-label="`Name of ${s.name}`" maxlength="60" dir="auto" @change="rename(s, $event.target)" />
            <small>{{ KIND[s.kind] }}<template v-if="s.host"> · {{ s.host }}</template><template v-if="s.kind === 'feed'"> · {{ sent(s.received) }}</template></small>
          </span>
          <button v-if="s.kind === 'feed'" class="btn ghost sm" @click="newKey(s)">New key</button>
          <label class="tog cs-show"><span>Show</span><input type="checkbox" class="switch" :aria-label="`Show ${s.name}`" :checked="!s.hidden" @change="patch(s, { hidden: !$event.target.checked })" /></label>
          <button class="ib sm" :class="{ 'danger cs-sure': sure === s.id }" @blur="sure === s.id && unsure()" :aria-label="sure === s.id ? `Remove ${s.name} for good` : `Remove ${s.name}`" :data-tip="sure === s.id ? 'Click again to remove' : 'Remove'" @click="remove(s)"><Icon :name="sure === s.id ? 'trash' : 'close'" :size="15" /></button>
          <!-- under the row, on a line of its own (it spans every column) -->
          <p v-if="(s.problem || s.skipped) && !s.hidden" class="cs-problem" role="note"><Icon name="info" :size="15" /><span><b>{{ problemText(s.problem ?? "skipped", s).title }}.</b> {{ problemText(s.problem ?? "skipped", s).fix }}</span></p>
          <template v-if="s.problem === 'cert-changed' && !s.hidden">
            <CertQuestion v-if="certs[s.id]?.cert" changed :name="s.host || s.name" :cert="certs[s.id].cert" :busy="certs[s.id].busy" @trust="newCert(s, certs[s.id].cert.fingerprint)" />
            <button v-else class="btn tonal sm cs-newcert" :aria-disabled="certs[s.id]?.busy || null" @click="newCert(s)">See the new certificate</button>
            <p v-if="certs[s.id]?.err" class="srv-err cs-newcert" role="alert">{{ certs[s.id].err }}</p>
          </template>
          <div v-if="swatch === s.id" class="cs-swatches" role="radiogroup" :aria-label="`Colour of ${s.name}`">
            <button v-for="(i, n) in PICKS" :key="i" role="radio" :aria-checked="s.color === i" :aria-label="`Colour ${n + 1}`" :class="{ on: s.color === i }" :style="{ '--c': PALETTE[i] }" @click="patch(s, { color: i }); swatch = null"></button>
            <!-- any colour: the app's colour popup; the calendar shows it as you move, and keeps it when the popup closes -->
            <button class="cs-own" :class="{ on: typeof s.color === 'string' }" :style="{ '--c': typeof s.color === 'string' ? s.color : null }" data-tip="Any colour"
              aria-label="Choose any colour" aria-haspopup="dialog" :aria-expanded="own?.id === s.id" @click="openOwn(s, $event.currentTarget)">
              <Icon v-if="typeof s.color !== 'string'" name="plus" :size="14" />
            </button>
            <ColorPop v-if="own?.id === s.id" :anchor="own.el" :model-value="typeof s.color === 'string' ? s.color : null" :label="`Any colour for ${s.name}`" @update:model-value="s.color = $event" @close="closeOwn(s, $event)" />
          </div>
        </div>
        <!-- where new events go: its own row under the list, named, on this device -->
        <div v-if="canWrite.length > 1" class="cs-default">
          <span><b>Default calendar for new events</b><small>New events and Quick add go here on this device. You can still pick another in the form.</small></span>
          <SelectBox v-model="defaultNow" :options="defaultChoices" label="Default calendar for new events" />
        </div>
      </section>

      <section class="cs-sec" aria-labelledby="cs-add">
        <h3 id="cs-add">Add a calendar</h3>
        <nav class="seg wrap" role="tablist" aria-label="From">
          <button v-for="t in TABS" :key="t.id" role="tab" :class="{ on: tab === t.id }" :aria-selected="tab === t.id" @click="tab = t.id">{{ t.label }}</button>
        </nav>

        <div v-if="tab === 'server'" class="cs-pane">
          <div v-if="!servers" class="w-loading"><i class="sk" /><i class="sk" /></div>
          <p v-else-if="serversErr" class="srv-err err-row" role="alert"><span>{{ serversErr }}</span><button class="btn ghost sm" @click="loadServers">Try again</button></p>
          <p v-else-if="docker" class="cs-hint">{{ DOCKER[docker] ?? DOCKER.away }}</p>
          <p v-else-if="!servers.length" class="cs-hint">No calendar server is running on this server. Radicale, Baïkal, Nextcloud and other CalDAV servers running in Docker show up here by themselves; one somewhere else can be added by its address, below.</p>
          <div v-for="s in allServers ?? []" :key="s.id" :ref="(el) => (boxes[s.id] = el)" class="cw-src" role="group" tabindex="-1" :aria-label="s.name === s.product ? s.product : `${s.product}, ${s.name}`">
            <h5><Icon name="server" :size="14" />{{ s.product }}<small v-if="s.name !== s.product">{{ s.name }}</small></h5>
            <div v-if="browse[s.id]?.state === 'unreachable' || (s.state === 'unreachable' && !browse[s.id])" class="cw-retry">
              <p class="cs-hint">{{ browse[s.id]?.why || `${s.product} isn't answering.` }}</p>
              <button class="btn ghost sm" @click="showCalendars(s)">Try again</button>
            </div>
            <CertQuestion v-else-if="browse[s.id]?.state === 'cert'" :name="s.name" :cert="browse[s.id].cert" @trust="trustCert(s)" />
            <form v-else-if="['login', 'bad', 'slow'].includes(browse[s.id]?.state)" class="cw-login" @submit.prevent="showCalendars(s, true)">
              <input v-model="browse[s.id].user" placeholder="User name" aria-label="User name" autocomplete="username" />
              <input v-model="browse[s.id].pass" type="password" placeholder="Password" aria-label="Password" autocomplete="current-password" />
              <button class="btn tonal sm" :disabled="!browse[s.id].user">Sign in</button>
              <p v-if="browse[s.id].state === 'bad'" class="srv-err" role="alert">That name or password isn't right.</p>
              <p v-else-if="browse[s.id].state === 'slow'" class="srv-err" role="alert">Too many tries. Wait a minute, then sign in again.</p>
            </form>
            <div v-else-if="browse[s.id]?.state === 'wait' || !browse[s.id]" class="chips w-loading" aria-label="Loading"><i class="sk" /><i class="sk" /></div>
            <p v-else-if="!browse[s.id].calendars.length" class="cs-hint">No calendars on {{ s.product }} yet.</p>
            <div v-else class="chips">
              <button v-if="notAdded(s).length > 1" class="btn tonal sm cs-all" :disabled="busy" @click="addAll(s)"><Icon name="plus" :size="14" />{{ notAdded(s).length < browse[s.id].calendars.length ? `Add the other ${notAdded(s).length}` : `Add all ${notAdded(s).length}` }}</button>
              <button v-for="x in browse[s.id].calendars" :key="x.url" class="chip" :class="{ on: added(s.id, x) }" :aria-pressed="added(s.id, x)" :disabled="busy" @click="addDav(s, x)">
                <Icon :name="added(s.id, x) ? 'check' : 'plus'" :size="13" /><span dir="auto">{{ x.name }}</span>
              </button>
            </div>
            <p v-if="addErr && addingTo === s.id" class="srv-err" role="alert">{{ addErr }}</p>
          </div>
          <form class="cs-other" @submit.prevent="connect">
            <h5><Icon name="link" :size="14" />A calendar server by its address</h5>
            <p class="cs-hint">Radicale, Nextcloud, Baïkal or any CalDAV server, on this network or elsewhere. Its address, then your user name and password for it: every calendar on that account is listed to add. For iCloud: https://caldav.icloud.com, your Apple Account's email and an app-specific password from account.apple.com.</p>
            <div class="cs-inline">
              <label><span class="sr-only">Server address</span><input v-model="other.url" placeholder="https://radicale.example/" inputmode="url" autocomplete="url" /></label>
              <button class="btn tonal sm" :disabled="!other.url.trim()">Connect</button>
            </div>
            <p v-if="other.err" class="srv-err" role="alert">{{ other.err }}</p>
          </form>
          <div v-if="devices.length" class="cs-devices">
            <h5><Icon name="sync" :size="14" />Use on your devices</h5>
            <p class="cs-hint">Other calendar apps can use the calendars on {{ devices.length > 1 ? "these servers" : devices[0].called }} too, and stay in step with this one. Give the app the address, then your user name and password there.</p>
            <div v-for="d in devices" :key="d.url">
              <b v-if="devices.length > 1" class="cs-hint" dir="auto">{{ d.called }}</b>
              <code dir="ltr">{{ d.url }}</code>
            </div>
            <p v-if="devices.some((d) => d.open)" class="cs-hint">In place of “…”, put this server's name or address on your network.</p>
            <p v-if="devices.some((d) => d.https)" class="cs-hint">If the server has a certificate of its own, the app asks whether you trust it.</p>
            <ul class="cs-hint">
              <li><b>Android:</b> install DAVx⁵, add an account with “URL and user name”, and paste the address.</li>
              <li><b>Linux and Windows:</b> Thunderbird (New Calendar → On the Network). On Linux also GNOME (Settings → Online Accounts → Calendar, Contacts and Files).</li>
              <li><b>iPhone:</b> Settings → Apps → Calendar → Calendar Accounts → Add Account → Other → Add CalDAV Account.</li>
              <li><b>Mac:</b> System Settings → Internet Accounts → Add Account → Add Other Account → CalDAV account.</li>
            </ul>
          </div>
        </div>

        <div v-else-if="tab === 'holidays'" class="cs-pane">
          <p class="cs-hint">Turn on the holidays you want to see.</p>
          <input v-if="allCountries" v-model="holFind" class="cs-holfind" type="search" placeholder="Find a country" aria-label="Find a country" />
          <div class="cs-hol">
            <label v-for="h in shownHolidays" :key="h.id" class="tog cs-holrow"><span>{{ h.label }}<small v-if="h.id === data?.holidays.suggested">Where you are</small></span><input type="checkbox" :checked="holidayOn(h.id)" @change="toggleHoliday(h.id, $event.target.checked)" /></label>
          </div>
          <p v-if="allCountries && !shownHolidays.length" class="cs-hint">No country by that name.</p>
          <button v-if="!allCountries" class="btn ghost sm" @click="allCountries = true"><Icon name="plus" :size="14" />Other countries</button>
          <form class="cs-candles cs-form" @submit.prevent="addCandles">
            <b>Shabbat and holiday candle-lighting</b>
            <p class="cs-hint">Candle-lighting and Havdalah times for a city, in your time zone. Times from Hebcal.com.</p>
            <label><span>City</span><input v-model="candles.place" placeholder="Like London" maxlength="80" autocomplete="off" /></label>
            <label><span>Minutes before sunset</span><SelectBox v-model="candles.minutes" :options="CANDLE_MINUTES.map((m) => [m, `${m} minutes`])" label="Minutes before sunset" /></label>
            <p v-if="addErr" class="srv-err" role="alert">{{ addErr }}</p>
            <button class="btn filled sm" :disabled="busy || !candles.place.trim()">Add</button>
          </form>
        </div>

        <form v-else-if="tab === 'link'" class="cs-pane cs-form" @submit.prevent="addLink">
          <p class="cs-hint">Paste a link that ends in .ics or starts with webcal://. For Google Calendar: Settings → your calendar → “Secret address in iCal format”. For Outlook: Settings → Calendar → Shared calendars → Publish.</p>
          <label><span>Name</span><input v-model="link.name" placeholder="Like Work" maxlength="60" /></label>
          <label><span>Link</span><input v-model="link.url" placeholder="https://… .ics" inputmode="url" required /></label>
          <p v-if="addErr" class="srv-err" role="alert">{{ addErr }}</p>
          <button class="btn filled sm" :disabled="busy || !link.url.trim()">Add</button>
        </form>

        <form v-else-if="tab === 'focus'" class="cs-pane cs-form" @submit.prevent="addFocus">
          <p class="cs-hint">Show your Priore tasks on the days they are due. Add as many Priore accounts as you like, each with its own key.</p>
          <p v-if="keysErr" class="srv-err err-row" role="alert"><span>{{ keysErr }}</span><button type="button" class="btn ghost sm" @click="loadKeys">Try again</button></p>
          <div v-if="keys?.length" class="cs-keys">
            <h5><Icon name="key" :size="14" />Your saved Priore keys</h5>
            <div class="chips">
              <button v-for="k in keys" :key="k.id" type="button" class="chip" :class="{ on: inCalendar(k) }" :aria-pressed="inCalendar(k)" :disabled="busy || inCalendar(k)" :data-tip="keyProblem(k) || (inCalendar(k) ? 'Already in your calendars' : 'Add its tasks')" @click="addKept(k)">
                <Icon :name="inCalendar(k) ? 'check' : 'plus'" :size="13" /><span dir="auto">{{ keyLabel(k) }}</span>
              </button>
            </div>
            <h5>Or a new key</h5>
          </div>
          <p class="cs-hint">In Priore, open Settings → API keys and make a key that can read. It is kept on the calendar server, to pick again for other calendars.</p>
          <label><span>Priore address</span><input v-model="focus.url" inputmode="url" required /></label>
          <label><span>API key</span><input v-model="focus.key" placeholder="fcs_…" autocomplete="off" required /></label>
          <p v-if="addErr" class="srv-err" role="alert">{{ addErr }}</p>
          <button class="btn filled sm" :disabled="busy || !focus.key.trim()">Add</button>
        </form>

        <div v-else class="cs-pane">
          <p class="cs-hint">Other apps and scripts can send their own events here (bills, workouts, reminders). Add a calendar for the app, then give the app its address and key.</p>
          <form class="cs-form cs-inline" @submit.prevent="addFeed">
            <label><span>Name</span><input v-model="feed.name" placeholder="Like Bills" maxlength="60" required /></label>
            <button class="btn filled sm" :disabled="busy || !feed.name.trim()">Add calendar</button>
          </form>
          <p v-if="addErr" class="srv-err" role="alert">{{ addErr }}</p>
          <div v-if="feed.key" class="cs-key" role="status">
            <p><b>Give these to the app.</b> The key is shown only now.</p>
            <code>POST {{ feedUrl }}</code>
            <code>Authorization: Bearer {{ feed.key }}</code>
            <button class="btn tonal sm" @click="copy(feed.key)"><Icon :name="feed.copied ? 'check' : 'stack'" :size="14" />{{ feed.copied ? "Copied" : "Copy key" }}</button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
