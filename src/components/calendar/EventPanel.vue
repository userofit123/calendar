<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { call, noAnswer, whyNot } from "../../core/server.js";
import { tellChanged } from "../../core/live.js";
import { eventMaker, notSaved, sendChange } from "../../lib/createEvent.js";
import { fillForm, formHand, setStart } from "../../lib/eventForm.js";
import PrioreTask from "../priore/PrioreTask.vue";
import EventMap from "./EventMap.vue";
import { quickAdd, dateOrder } from "../../lib/quickAdd.js";
import { motusInfo } from "../../lib/motus.js";
import { ask as askSure } from "../../core/ask.js";
import Icon from "../Icon.vue";
import DateField from "../fields/DateField.vue";
import TimeField from "../fields/TimeField.vue";
import SelectBox from "../fields/SelectBox.vue";
import { noteParts, callLink, leadsOut } from "../../lib/noteText.js";
import { colorOf, whenText, relText, dayKey, fromKey, addDays, span, atTime, KIND_LABEL as KIND,
  EVENT_COLORS, TIMED_REMINDERS, DAY_REMINDERS, reminderText, inZone, atZone, zones, clockText } from "../../lib/calendar.js";
import { remind } from "../../core/reminders.js";

// One event: what it is, and for a calendar on a CalDAV server, changing or removing it. Also the form for a new one.
// On a computer it is a panel at the side of the view; on a narrow window a sheet from the bottom.
// draft: a form closed before it was saved, opened again as it was (lib/createEvent.js notSaved).
const props = defineProps({ ev: Object, mode: String, draft: Object, sources: Array, now: Number });
const emit = defineEmits(["close", "update:mode", "copy"]);
const src = computed(() => props.sources.find((s) => s.id === props.ev.src));
// A Priore task: shown in full (its description, status, list...), read from Priore with the calendar's key.
const prioreId = computed(() => (props.ev.task && src.value?.kind === "focus" ? /^focus-(.+)$/.exec(props.ev.uid ?? "")?.[1] ?? null : null));
// kept as the same objects while the event is the same, so the task isn't read again when the calendar is drawn again
const prioreFrom = computed(() => ({ src: props.ev.src }));
const prioreFirst = computed(() => ({ title: props.ev.title, url: props.ev.link }));
const editable = computed(() => !!src.value?.writable && !!props.ev.ref);
// A repeating event is changed or deleted for this time, this and the ones after, or every time (asked on save/delete).
// From its first time on is every time, so that choice isn't offered there.
const isFirst = computed(() => props.ev.first != null && String(props.ev.first) === String(props.ev.rid));
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const writable = computed(() => props.sources.filter((s) => s.writable));
// ---- Quick add (new events): the words fill what the person hasn't changed (lib/eventForm.js) ----
const quick = ref(""), quickEl = ref(null);
let hand = null; // which fields the person changed
function quickFill() {
  if (f.value) fillForm(f.value, hand, quickAdd(quick.value, { now: Date.now(), calendars: writable.value, order: dateOrder() }));
}
// what's in the box now, read from the box itself: a phone's keyboard can hold back the word being typed, and the
// form must never be saved from words it hasn't read
function quickRead(e) { quick.value = e.target.value; quickFill(); }
function quickEnter(e) {
  quick.value = e.target.value;
  if (!quick.value.trim()) return;
  quickFill();
  save();
}
// its keys: N in the calendar; in the installed app also Ctrl+N, and Ctrl+Alt+N from any app
const mac = /Mac/.test(navigator.platform);
const quickKey = window.calendarApp?.desktop ? (mac ? "⌘N, or ⌘⌥N from any app" : "Ctrl+N, or Ctrl+Alt+N from any app") : "N";
// "#" being typed: the calendars it could mean, to pick with a press
const quickCals = computed(() => {
  const m = quick.value.match(/#([\p{L}\p{N}_-]*)$/u);
  if (!m || writable.value.length < 2) return [];
  const w = m[1].toLowerCase();
  return writable.value.filter((s) => s.name.toLowerCase().replace(/\s+/g, "").includes(w)).slice(0, 6);
});
function quickCal(c) {
  quick.value = quick.value.replace(/#[\p{L}\p{N}_-]*$/u, "#" + c.name.replace(/\s+/g, "") + " ");
  quickFill();
  quickEl.value?.focus();
}

// ---- The form ----
const pad = (n) => String(n).padStart(2, "0");
const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const f = ref(null);
const err = ref("");
const busy = ref(false);
const ask = ref(null); // a repeating event: "save" or "delete" waits for which times
// How it repeats, said with its day: "Every week on Tuesday"
// How a series repeats, in words ("Every year on April 17"), from a day of it (the weekday, the day of the month)
function repeatWords(kind, every, d) {
  const n = (many) => (every > 1 ? `Every ${every} ${many}` : null);
  return { none: "Doesn't repeat", daily: n("days") ?? "Every day", weekdays: "Every weekday (Monday to Friday)",
    weekly: `${n("weeks") ?? "Every week"} on ${d.toLocaleDateString(undefined, { weekday: "long" })}`,
    monthly: `${n("months") ?? "Every month"} on day ${d.getDate()}`,
    yearly: `${n("years") ?? "Every year"} on ${d.toLocaleDateString(undefined, { month: "long", day: "numeric" })}` }[kind] ?? null;
}
// shown under its time (R): how it repeats, not only that it does
const repeatShown = computed(() => {
  if (!props.ev.rep) return null;
  const r = props.ev.repeat;
  const d = new Date(props.ev.allDay ? fromKey(props.ev.day) ?? props.ev.at : props.ev.at);
  return (r && repeatWords(r.kind, r.every ?? 1, d)) || "Repeats";
});
const repeats = computed(() => {
  const d = new Date(fromKey(f.value?.day) ?? Date.now()), every = props.ev.repeat?.every ?? 1;
  const w = (kind) => repeatWords(kind, props.ev.repeat?.kind === kind ? every : 1, d);
  const list = ["none", "daily", "weekdays", "weekly", "monthly", "yearly"].map((k) => [k, w(k)]);
  if (props.ev.repeat?.kind === "custom") list.push(["custom", "As it repeats now (set in another app)"]);
  return list;
});
const repeatChanged = computed(() => f.value && f.value.repeat !== (props.ev.repeat?.kind ?? "none"));
// The times a change can apply to: one time can't stop or change how the series repeats.
// a change that also puts it in another calendar (the whole event moves: every time of a series)
const moving = computed(() => props.mode === "edit" && !!f.value && f.value.src !== props.ev.src);
const scopes = computed(() => {
  const all = [["one", "This event"], ["following", "This and following events"], ["all", "All events"]];
  return all.filter(([k]) => !(isFirst.value && k === "following") && !(ask.value === "save" && repeatChanged.value && k === "one"));
});
// ---- Reminders, colour, link, guests, time zone ----
// alarms: null = the usual ones (Settings → Notifications), [] = none, else minutes before
const usual = (allDay) => remind.settings?.[allDay ? "allDay" : "timed"] ?? (allDay ? [900] : [10]);
const usualText = (allDay) => { const u = usual(allDay); return u.length ? u.map((m) => reminderText(m, allDay)).join(", ") : "none"; };
const reminderChoices = computed(() => {
  const all = f.value?.allDay, have = f.value?.alarms ?? [];
  return (all ? DAY_REMINDERS : TIMED_REMINDERS).filter((m) => !have.includes(m)).map((m) => [m, reminderText(m, all)]);
});
const remindKind = computed({
  get: () => (f.value.alarms === null ? "usual" : f.value.alarms.length ? "own" : "none"),
  set: (k) => { f.value.alarms = k === "usual" ? null : k === "none" ? [] : ownStart(f.value.allDay); },
});
// its own reminders start as the usual ones (or one, if the usual are none)
const ownStart = (allDay) => { const u = usual(allDay); return u.length ? [...u] : [allDay ? 900 : 10]; };
// a whole-day event's reminders mean something else than a timed one's: switching, its own ones start again
watch(() => f.value?.allDay, (now, was) => { if (was !== undefined && now !== was && f.value.alarms?.length) f.value.alarms = ownStart(now); });
function addAlarm(m) { if (m == null || f.value.alarms.includes(+m) || f.value.alarms.length >= 5) return; f.value.alarms = [...f.value.alarms, +m].sort((a, b) => a - b); }
const dropAlarm = (m) => { f.value.alarms = f.value.alarms.filter((x) => x !== m); };
const guestText = ref("");
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
function addGuest() {
  const v = guestText.value.trim().replace(/^mailto:/i, "");
  if (!v) return;
  if (!EMAIL.test(v)) { err.value = "That isn't an email address."; return; }
  if (!f.value.guests.some((g) => g.email.toLowerCase() === v.toLowerCase())) f.value.guests = [...f.value.guests, { email: v, name: null, status: "needs-action" }];
  guestText.value = ""; err.value = "";
}
const dropGuest = (g) => { f.value.guests = f.value.guests.filter((x) => x !== g); };
const allZones = zones();
const STATUS = { accepted: "Going", declined: "Not going", tentative: "Maybe", "needs-action": "" };
const more = ref(false); // link, guests and time zone, folded away until asked for (or the event has them)
// shown: its own reminders, or the usual ones (only while this device or another gets them)
const shownAlarms = computed(() => (props.ev.alarms ? props.ev.alarms.map((m) => reminderText(m, props.ev.allDay)).join(", ") || null
  : props.ev.alarms === undefined && !props.ev.task && remind.settings && !remind.settings.off?.includes(props.ev.src) ? `Usual: ${usualText(props.ev.allDay)}` : null));
const otherZone = computed(() => (props.ev.zone && !props.ev.allDay && props.ev.zone !== tz ? props.ev.zone : null));
const zoneTimes = computed(() => {
  if (!otherZone.value) return "";
  const { s, e } = span(props.ev), a = inZone(s, otherZone.value), b = inZone(e, otherZone.value);
  return `${a.hm} to ${b.hm} in ${otherZone.value.replace(/_/g, " ")}`;
});
const urlOk = (u) => /^https?:\/\/\S+$/i.test(u ?? "");

function startEdit() {
  if (props.mode === "show") return emit("update:mode", "edit"); // (the form is a panel of its own: it starts below)
  if (props.draft) {
    const d = props.draft;
    f.value = d.f; first = d.first; hand = d.hand; add = d.add; unsure = d.unsure; opened = d.opened;
    quick.value = d.quick; guestText.value = d.guest; more.value = d.more;
    return nextTick(() => box.value?.focus({ preventScroll: true }));
  }
  const e = props.ev, { s, e: end } = span(e), zone = !e.allDay && e.zone ? e.zone : tz;
  const ws = zone === tz ? { day: dayKey(s), hm: hm(s) } : inZone(s, zone), we = zone === tz ? { day: dayKey(e.allDay ? addDays(end, -1) : end), hm: hm(end) } : inZone(end, zone);
  f.value = { src: e.src, title: e.title ?? "", where: e.where ?? "", notes: e.notes ?? "", allDay: !!e.allDay,
    day: ws.day, endDay: e.allDay ? dayKey(addDays(end, -1)) : we.day, // (a whole-day event has no times: the ones it gets when All day is switched off)
    from: e.allDay ? "09:00" : ws.hm, to: e.allDay ? "10:00" : we.hm,
    repeat: props.mode === "new" ? "none" : e.repeat?.kind ?? "none",
    alarms: e.alarms ? [...e.alarms] : null, color: e.ownColor ?? "", url: e.url ?? "",
    guests: (e.guests ?? []).map((g) => ({ ...g })), zone };
  first = JSON.stringify(extras(f.value));
  more.value = !!(e.url || e.guests?.length || (e.zone && e.zone !== tz));
  hand = formHand(f.value);
  add = eventMaker();
  opened = typed();
  if (props.mode === "new") nextTick(() => quickEl.value?.focus({ preventScroll: true }));
}
// Closed in any way (Escape, a drag down, Cancel, another event) with something typed that isn't saved: nothing is asked,
// a pop-up offers the form again.
let opened = "", gone = false, saved = false;
const typed = () => JSON.stringify([f.value, guestText.value.trim(), quick.value.trim()]);
const draft = () => ({ mode: props.mode, ev: props.ev, f: f.value, first, hand, add, unsure, opened, quick: quick.value, guest: guestText.value, more: more.value });
onBeforeUnmount(() => {
  if (!f.value) return;
  // (a word a phone's keyboard still holds back, or a time being typed, is in the form once its field is left)
  if (box.value?.contains(document.activeElement)) document.activeElement.blur();
  gone = true;
  if (!saved && !busy.value && typed() !== opened) notSaved(draft(), unsure); // (being saved: save() says how it went)
});
// Shown: the panel takes the focus, so Tab goes on from it and a screen reader reads the event.
const box = ref(null);
onMounted(() => { if (props.mode !== "show") startEdit(); else nextTick(() => box.value?.focus({ preventScroll: true })); });
const soon = computed(() => relText(props.ev, props.now ?? Date.now()));
// A place that is a web address (a video call) opens; any other place can be looked up on a map.
const whereLink = computed(() => {
  const w = props.ev.where?.trim();
  if (!w) return null;
  if (/^https?:\/\/\S+$/i.test(w)) return leadsOut(w) ? { href: w, label: "Join" } : null;
  return { href: `https://www.openstreetmap.org/search?query=${encodeURIComponent(w)}`, label: "Map" };
});
// The notes as text and links (HTML from Google and others is never shown as code); a call link in them gets a Join button.
// Motus's events say what they were in their notes: shown as tiles instead (lib/motus.js)
const motus = computed(() => motusInfo(props.ev));
const notes = computed(() => (motus.value ? [] : noteParts(props.ev.notes)));
const join = computed(() => (whereLink.value?.label === "Join" ? null : callLink(notes.value)));
// Copy what it says (name, when, where, notes) as plain text, to paste into a message.
const copied = ref(false);
async function copyText() {
  const e = props.ev, text = [e.title || "(No title)", whenText(e), e.where, notes.value.map((n) => n.href ?? n.text).join("")].filter(Boolean).join("\n");
  try { await navigator.clipboard.writeText(text); copied.value = true; setTimeout(() => (copied.value = false), 1600); } catch { err.value = "Couldn't copy it."; }
}
// What went wrong is said at the end of the panel, by the buttons: scrolled to, or a tall form would hide it.
watch(err, (v) => { if (v) nextTick(() => box.value?.scrollTo({ top: box.value.scrollHeight })); });
defineExpose({ startEdit, get canEdit() { return editable.value; } });
const at = (day, time, zone) => (zone && zone !== tz ? atZone(day, time, zone) : atTime(day, time)); // on the clock, so a day the clocks change keeps its times
// What the form says of the event's extras; only what changed is sent, so what another app wrote stays as it was.
const extras = (x) => ({ alarms: x.alarms, color: x.color || "", url: x.url.trim(), guests: x.guests, zone: x.allDay ? "" : x.zone });
let first = "", add = null; // add: this form's new event, however often Save is pressed (lib/createEvent.js)
let unsure = null; // a try that got no answer: it may be saved all the same
async function save(scope) {
  if (busy.value || saved) return; // (Enter in quick add comes here past the button)
  const x = f.value;
  if (!x.title.trim()) { err.value = "Give it a name."; return; }
  if (x.url.trim() && !urlOk(x.url.trim())) { err.value = "The link has to start with https:// or http://."; return; }
  if (guestText.value.trim()) { addGuest(); if (err.value) return; }
  if (!x.allDay && x.zone !== tz && !allZones.includes(x.zone) && !(() => { try { return new Intl.DateTimeFormat("en", { timeZone: x.zone }), true; } catch { return false; } })()) { err.value = "Pick a time zone from the list."; return; }
  if (!x.allDay && !x.zone) x.zone = tz;
  const body = { src: x.src, title: x.title, where: x.where, notes: x.notes, allDay: x.allDay };
  if (x.allDay) Object.assign(body, { day: x.day, endDay: dayKey(addDays(fromKey(x.endDay < x.day ? x.day : x.endDay), 1)) });
  else {
    Object.assign(body, { at: at(x.day, x.from, x.zone), end: at(x.endDay, x.to, x.zone) });
    if (body.end < body.at) { err.value = "It ends before it starts."; return; }
  }
  body.repeat = x.repeat === "custom" ? "keep" : x.repeat;
  body.tz = tz;
  // the extras: all of them for a new event, only the changed ones for a change
  const now = extras(x), was = props.mode === "new" ? {} : JSON.parse(first || "{}");
  for (const k of Object.keys(now)) {
    if (props.mode !== "new" && JSON.stringify(now[k]) === JSON.stringify(was[k])) continue;
    if (k === "alarms") { if (now.alarms !== null || props.mode !== "new") body.alarms = now.alarms; }
    else if (k === "zone") { if (now.zone && (now.zone !== tz || props.mode !== "new")) body.zone = now.zone; }
    else if (props.mode !== "new" || (k === "guests" ? now.guests.length : now[k])) body[k] = now[k];
  }
  if (props.mode === "new" && props.ev.copy) body.copy = props.ev.copy;
  if (props.mode === "edit") {
    Object.assign(body, { ref: props.ev.ref, uid: props.ev.uid, rid: props.ev.rid });
    // moved: sent from the calendar it is in, to the one picked (server: the whole event moves with its changes)
    if (moving.value) { body.src = props.ev.src; body.to = x.src; scope = "all"; }
    if (props.ev.rep && typeof scope !== "string") {
      // asked only when there is a choice (from its first time on, after changing how it repeats, it's every time)
      if (scopes.value.length > 1) { ask.value = "save"; return; }
      scope = "all";
    }
    body.scope = props.ev.rep ? scope : "all";
  }
  ask.value = null;
  busy.value = true; err.value = "";
  try {
    const r = props.mode === "edit" ? await sendChange(body) : await add(body);
    const start = body.at ?? fromKey(body.day);
    saved = true;
    if (gone) tellChanged("calendar");
    else if (props.mode === "new") emit("close", true, r?.uid ? { uid: r.uid, at: start } : null);
    // a change: the event stays open, as it is now (R), right away from the form, then as the calendar reads it back
    else emit("close", true, { uid: r?.uid ?? props.ev.uid, at: start, src: body.to ?? x.src, kept: true,
      ev: { ...props.ev, uid: r?.uid ?? props.ev.uid, title: x.title, where: x.where, notes: x.notes, allDay: x.allDay, src: body.to ?? x.src, at: start,
        end: body.end ?? fromKey(body.endDay), color: x.color || props.ev.color } });
  }
  catch (e) { if (noAnswer(e)) unsure = e; if (gone) notSaved(draft(), e, msgOf(e, "save")); else err.value = msgOf(e, "save"); if (noAnswer(e)) tellChanged("calendar"); } // (it may be done: the calendar looks)
  finally { busy.value = false; }
}
async function remove(scope) {
  if (busy.value) return;
  if (props.ev.rep && typeof scope !== "string") { ask.value = "delete"; return; }
  // asked first, always (R): what goes and from which calendar; a repeating one says which of its times
  const name = props.ev.title?.trim() ? `"${props.ev.title.trim()}"` : "this event";
  const which = !props.ev.rep ? "" : scope === "one" ? "This time only. " : scope === "following" ? "This time and the ones after it. " : "Every time it happens. ";
  if (!(await askSure(`Delete ${name}?`, `${which}It's removed from ${src.value?.name ?? "its calendar"} for good.`, "Delete"))) return;
  ask.value = null;
  busy.value = true;
  try { await call("calendar/event", { method: "DELETE", body: { src: props.ev.src, ref: props.ev.ref, uid: props.ev.uid, rid: props.ev.rid, scope: props.ev.rep ? scope : "all" } }); emit("close", true); }
  catch (e) { err.value = msgOf(e, "delete"); if (noAnswer(e)) tellChanged("calendar"); }
  finally { busy.value = false; }
}
// A text so long that only its beginning came along (the event's `cut`): shown, but not changed here, or its end would be lost.
const cut = (k) => !!props.ev.cut?.includes(k);
const cutId = useId(), cutBy = (k) => (cut(k) ? `${cutId}-${k}` : null); // (its field says so to a screen reader too)
const CUT = { title: "This name is too long to change here. It stays as it is.", where: "This place is too long to change here. It stays as it is.", notes: "These notes are too long to change here. They stay as they are." };
// what went wrong, in words; the server's own answer by its number when it refused (so the reason can be looked up)
const msgOf = (e, verb) => whyOf(e, verb) + (e.data?.at ? ` ${whereNow(e.data.at)}` : "");
// an event that couldn't be moved to another calendar: where it is now; a series that may have been split only halfway
const whereNow = (at) => { const from = src.value?.name ?? "its old calendar", to = props.sources.find((s) => s.id === f.value?.src)?.name ?? "the new calendar";
  return at === "twice" ? "The times from this one on may show twice." : at === "old" ? `It's still in ${from}.`
    : at === "maybe" ? `It's still in ${from}, and may be in ${to} too. Save again to finish moving it.` : `It's in ${to}, but may still be in ${from} too. Save again to finish moving it.`; };
const whyOf = (e, verb) => (e.data?.tried ? MSG.tried : MSG[e.data?.error]) ?? (e.data?.error === "refused" && e.data?.status
  ? `The calendar server refused to ${verb} it (it answered ${e.data.status}).` : `Couldn't ${verb} it. ${whyNot(e)}`);
const MSG = {
  changed: "It was changed somewhere else since you opened it. Close it and open it again.",
  tried: "It was changed since you opened it, perhaps by your own earlier try, which may have been saved. Close it and open it again.",
  twice: "This change isn't saved: an earlier try left the event there twice, and one of them was changed since. Close it, then delete the one you don't want.",
  "not-found": "It isn't there any more. Close it; the calendar shows what is there now.",
  login: "The calendar server refused the password. Check it under Add or change calendars.",
  unreachable: "The calendar server isn't answering.",
  timeout: "The calendar server took too long to answer. It may still have done it: the calendar shows what is there now.",
  "read-only": "That calendar can't be changed from here.",
  exists: "That calendar already has this event.",
  "too-long": "That's too long to save. A name, a place or notes can have up to 4,000 characters.",
  repeats: "It repeats on days Calendar can't move, like the second Tuesday of a month. Choose “This event” to move just this one.",
};
</script>

<template>
  <aside ref="box" class="cal-panel" tabindex="-1" :aria-label="mode === 'new' ? 'New event' : ev.title || 'Event'" @keydown.esc.stop="emit('close')">
    <!-- showing an event, its title is the heading: the close button sits beside it instead of on an empty line above -->
    <header :class="{ bare: mode === 'show' }">
      <h3 v-if="mode !== 'show'">{{ mode === "new" ? "New event" : "Change event" }}</h3>
      <button class="ib sm" aria-label="Close" data-tip="Shortcut: Esc" @click="emit('close')"><Icon name="close" :size="16" /></button>
    </header>

    <div v-if="mode === 'show' && prioreId" class="cp-show">
      <PrioreTask :from="prioreFrom" :id="prioreId" :first="prioreFirst" />
    </div>
    <div v-else-if="mode === 'show'" class="cp-show">
      <h2 :class="{ none: !ev.title }"><i :style="{ background: colorOf(ev.color) }"></i><span dir="auto">{{ ev.title || "(No title)" }}</span></h2>
      <p class="cp-row"><Icon name="clock" :size="16" /><span>{{ ev.task ? "Due " : "" }}{{ whenText(ev) }}<small>{{ soon }}{{ repeatShown ? ` · ${repeatShown}` : "" }}</small></span></p>
      <p v-if="ev.where" class="cp-row"><Icon name="pin" :size="16" /><span dir="auto">{{ ev.where }}</span>
        <a v-if="whereLink?.label === 'Join'" class="btn ghost sm cp-go" :href="whereLink.href" target="_blank" rel="noopener noreferrer">{{ whereLink.label }}<Icon name="external" :size="13" /></a></p>
      <!-- a place that isn't a web address: on a small map, with Enlarge and Navigate -->
      <EventMap v-if="whereLink && whereLink.label !== 'Join'" :key="ev.where" :place="ev.where.trim()" />
      <!-- from Motus: how long, the sets or the steps, as tiles; a plan says so (lib/motus.js) -->
      <div v-if="motus && motus.kind !== 'plan'" class="cp-stats" role="group" :aria-label="motus.kind === 'workout' ? 'Workout' : 'Activity'">
        <span v-if="motus.length" class="cp-stat"><Icon name="clock" :size="15" /><b>{{ motus.length }}</b><small>{{ motus.going ? "So far" : "Lasted" }}</small></span>
        <span v-if="motus.sets" class="cp-stat"><Icon name="stack" :size="15" /><b>{{ motus.sets }}</b><small>{{ motus.sets === 1 ? "Set" : "Sets" }}</small></span>
        <span v-if="motus.steps" class="cp-stat"><Icon name="pulse" :size="15" /><b>{{ motus.steps.toLocaleString() }}</b><small>Steps</small></span>
        <span v-if="motus.going" class="cp-stat-badge">In progress</span>
      </div>
      <p v-if="motus?.kind === 'plan'" class="cp-row"><Icon name="calendar" :size="16" /><span>Planned in Motus<small>{{ ev.alarms?.length ? `It reminds you ${reminderText(ev.alarms[0], ev.allDay)}` : "No reminder set in Motus" }}</small></span></p>
      <p v-if="zoneTimes" class="cp-row"><Icon name="auto" :size="16" /><span>{{ zoneTimes }}<small>Its own time zone</small></span></p>
      <p v-if="src" class="cp-row"><Icon name="calendar" :size="16" /><span>{{ src.name }}<small>{{ KIND[src.kind] }}</small></span></p>
      <p v-if="shownAlarms" class="cp-row"><Icon name="bell" :size="16" /><span>{{ shownAlarms }}<small v-if="!remind.on">Reminders are off on this device</small></span></p>
      <p v-if="ev.url && urlOk(ev.url)" class="cp-row"><Icon name="link" :size="16" /><span><a v-if="leadsOut(ev.url)" class="cp-link" :href="ev.url" target="_blank" rel="noopener noreferrer">{{ ev.url }}</a><template v-else>{{ ev.url }}</template></span></p>
      <div v-if="ev.guests?.length || ev.organizer" class="cp-row"><Icon name="user" :size="16" />
        <ul class="cp-guests">
          <li v-if="ev.organizer">{{ ev.organizer.name || ev.organizer.email }}<small>Organiser</small></li>
          <li v-for="g in ev.guests" :key="g.email">{{ g.name || g.email }}<small v-if="STATUS[g.status]">{{ STATUS[g.status] }}</small></li>
        </ul>
      </div>
      <a v-if="join" class="btn tonal sm" :href="join" target="_blank" rel="noopener noreferrer"><Icon name="video" :size="15" />Join the call</a>
      <p v-if="notes.length" class="cp-notes" dir="auto"><template v-for="(n, i) in notes" :key="i"><a v-if="n.href" :href="n.href" :title="n.href" target="_blank" rel="noopener noreferrer">{{ n.text }}</a><template v-else>{{ n.text }}</template></template></p>
      <a v-if="ev.link && leadsOut(ev.link)" class="btn tonal sm" :href="ev.link" target="_blank" rel="noopener"><Icon name="external" :size="15" />Open in Priore</a>
      <p v-if="src && !src.writable" class="cp-hint">{{ src.kind === "focus" ? "Change the task in Priore." : "Read only. Change it where it comes from." }}</p>
      <p v-if="err" class="srv-err" role="alert">{{ err }}</p>
      <div v-if="ask === 'delete'" class="cp-which" role="group" aria-label="Delete which?">
        <p>Delete which?</p>
        <button v-for="[k, label] in scopes" :key="k" class="btn ghost sm danger" :disabled="busy" @click="remove(k)">{{ label }}</button>
        <button class="btn plain sm" @click="ask = null">Cancel</button>
      </div>
      <!-- the small actions as icons at the start, the main one (Change, or Copy to my calendar) at the end: one line -->
      <div v-else class="cp-btns cp-acts">
        <button v-if="editable" class="ib sm cp-del" aria-label="Delete" data-tip="Delete" :disabled="busy" @click="remove"><Icon name="trash" :size="16" /></button>
        <button class="ib sm" :aria-label="copied ? 'Copied' : 'Copy as text'" :data-tip="copied ? 'Copied' : 'Copy as text'" @click="copyText"><Icon :name="copied ? 'check' : 'stack'" :size="16" /></button>
        <button v-if="editable && !ev.task" class="ib sm" aria-label="Duplicate" data-tip="Duplicate" @click="emit('copy', ev)"><Icon name="dup" :size="16" /></button>
        <button v-if="editable" class="btn tonal sm cp-main" data-tip="Shortcut: E" @click="startEdit"><Icon name="edit" :size="15" />Change</button>
        <button v-else-if="writable.length && !ev.task" class="btn tonal sm cp-main" @click="emit('copy', ev)"><Icon name="plus" :size="15" />Copy to my calendar</button>
      </div>
    </div>

    <form v-else-if="f" class="cp-form" @submit.prevent="save">
      <!-- a new event: typed in plain words, it fills the form as you go (lib/quickAdd.js), to check before Add -->
      <label v-if="mode === 'new'" class="cp-quick"><Icon name="plus" :size="15" />
        <input ref="quickEl" :value="quick" :placeholder="`Quick add: dentist tomorrow at ${clockText(1140)} #family`" aria-label="Quick add, in plain words" :data-tip="`Quick add (${quickKey})`" maxlength="300" dir="auto" autocomplete="off"
          @input="quickRead" @compositionend="quickRead" @keydown.enter.prevent="quickEnter" />
      </label>
      <p v-if="mode === 'new' && quickCals.length" class="cp-quick-cals" role="listbox" aria-label="Calendars">
        <button v-for="c in quickCals" :key="c.id" type="button" role="option" class="chip" @mousedown.prevent @click="quickCal(c)"><i :style="{ background: colorOf(c.color) }"></i>{{ c.name }}</button>
      </p>
      <input v-model="f.title" class="cp-name" placeholder="Name" aria-label="Name" maxlength="200" :readonly="cut('title')" :aria-describedby="cutBy('title')" :autofocus="mode !== 'new'" dir="auto" />
      <p v-if="cut('title')" :id="cutBy('title')" class="cp-hint">{{ CUT.title }}</p>
      <!-- where it goes: on top for a new event, preset to your default (Settings > Calendars) -->
      <!-- a change can move it to another of your calendars too (R): only ones that can be written to -->
      <label v-if="(mode === 'new' || (mode === 'edit' && !ev.task)) && writable.length > 1"><span>Calendar</span>
        <SelectBox v-model="f.src" :options="writable.map((s) => [s.id, s.name])" label="Calendar" />
      </label>
      <p v-if="moving && ev.rep" class="cp-hint">Every time it repeats moves with it.</p>

      <label class="tog cp-allday"><span>All day</span><input v-model="f.allDay" type="checkbox" class="switch" /></label>
      <div class="cp-when">
        <!-- not labels: a label sends a press anywhere in it (the time's frame, the name) to its first field, the day -->
        <div role="group" aria-label="Starts"><span aria-hidden="true">Starts</span><DateField :model-value="f.day" label="Start day" @update:model-value="setStart(f, hand, { day: $event })" /><TimeField v-if="!f.allDay" :model-value="f.from" label="Start time" @update:model-value="setStart(f, hand, { from: $event })" /></div>
        <div role="group" aria-label="Ends"><span aria-hidden="true">Ends</span><DateField v-model="f.endDay" :min="f.day" label="End day" /><TimeField v-if="!f.allDay" v-model="f.to" label="End time" /></div>
      </div>
      <label><span>Repeats</span>
        <SelectBox v-model="f.repeat" :options="repeats" label="Repeats" />
      </label>
      <p v-if="mode === 'edit' && ev.changed && repeatChanged && f.repeat === 'none'" class="cp-hint" role="status">Days you changed on their own are removed too.</p>
      <label><span>Where</span><input v-model="f.where" placeholder="Optional" maxlength="200" :readonly="cut('where')" :aria-describedby="cutBy('where')" dir="auto" /></label>
      <p v-if="cut('where')" :id="cutBy('where')" class="cp-hint">{{ CUT.where }}</p>
      <div class="cp-field" role="group" aria-label="Reminders"><span aria-hidden="true">Reminders</span>
        <SelectBox v-model="remindKind" :options="[['usual', `Usual (${usualText(f.allDay)})`], ['own', 'Its own'], ['none', 'None']]" label="Reminders" />
        <ul v-if="f.alarms?.length" class="cp-chips">
          <li v-for="m in f.alarms" :key="m">{{ reminderText(m, f.allDay) }}<button type="button" class="ib xs" :aria-label="`Remove ${reminderText(m, f.allDay)}`" @click="dropAlarm(m)"><Icon name="close" :size="12" /></button></li>
        </ul>
        <SelectBox v-if="f.alarms?.length && f.alarms.length < 5 && reminderChoices.length" :model-value="null" :options="reminderChoices" placeholder="Add a reminder" label="Add a reminder" class="cp-add" @update:model-value="addAlarm" />
      </div>
      <div class="cp-field" role="radiogroup" aria-label="Colour"><span aria-hidden="true">Colour</span>
        <div class="cp-colors">
          <button type="button" role="radio" class="cp-sw own" :aria-checked="!f.color" aria-label="The calendar's colour" data-tip="The calendar's colour"
            :style="{ background: colorOf(sources.find((s) => s.id === f.src)?.color) }" @click="f.color = ''"></button>
          <button v-for="c in EVENT_COLORS" :key="c" type="button" role="radio" class="cp-sw" :aria-checked="f.color === c" :aria-label="c" :data-tip="c"
            :style="{ background: colorOf(c) }" @click="f.color = c"></button>
        </div>
      </div>
      <button v-if="!more" type="button" class="btn plain sm cp-more" @click="more = true"><Icon name="plus" :size="14" />Link, guests, time zone</button>
      <template v-else>
        <label><span>Link</span><input v-model="f.url" type="url" inputmode="url" placeholder="https://" maxlength="1000" /></label>
        <div class="cp-field" role="group" aria-label="Guests"><span aria-hidden="true">Guests</span>
          <ul v-if="f.guests.length" class="cp-chips">
            <li v-for="g in f.guests" :key="g.email">{{ g.name || g.email }}<button type="button" class="ib xs" :aria-label="`Remove ${g.email}`" @click="dropGuest(g)"><Icon name="close" :size="12" /></button></li>
          </ul>
          <div class="cp-guest-add">
            <input v-model="guestText" type="email" inputmode="email" placeholder="Email address" aria-label="Guest's email address" maxlength="250" @keydown.enter.prevent="addGuest" />
            <button type="button" class="btn tonal sm" @click="addGuest">Add</button>
          </div>
          <small class="cp-hint">Listed on the event. Nobody is emailed from here.</small>
        </div>
        <label v-if="!f.allDay"><span>Time zone</span>
          <span class="cp-zone"><input v-model="f.zone" list="cp-zones" maxlength="64" autocomplete="off" spellcheck="false" /><Icon name="chevron" :size="16" /></span>
          <datalist id="cp-zones"><option v-for="z in allZones" :key="z" :value="z" /></datalist>
          <small v-if="f.zone !== tz" class="cp-hint">The times above are on this zone's clock.</small>
        </label>
      </template>
      <label><span>Notes</span><textarea v-model="f.notes" rows="4" maxlength="4000" :readonly="cut('notes')" :aria-describedby="cutBy('notes')" dir="auto"></textarea></label>
      <p v-if="cut('notes')" :id="cutBy('notes')" class="cp-hint">{{ CUT.notes }}</p>
      <p v-if="err" class="srv-err" role="alert">{{ err }}</p>
      <div v-if="ask === 'save'" class="cp-which" role="group" aria-label="Change which?">
        <p>Change which?</p>
        <button v-for="[k, label] in scopes" :key="k" type="button" class="btn tonal sm" :disabled="busy" @click="save(k)">{{ label }}</button>
        <button type="button" class="btn plain sm" @click="ask = null">Cancel</button>
      </div>
      <div v-else class="cp-btns">
        <button type="button" class="btn ghost sm" @click="mode === 'new' ? emit('close') : emit('update:mode', 'show')">Cancel</button>
        <button class="btn filled sm" :disabled="busy">{{ mode === "new" ? "Add" : "Save" }}</button>
      </div>
    </form>
  </aside>
</template>
