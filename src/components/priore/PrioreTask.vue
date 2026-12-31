<script setup>
import { computed, ref, watch } from "vue";
import { call, whyNot } from "../../core/server.js";
import { statusOptions, priorityOptions, doneStatus, PRIORITIES, changeTask, dayText, dayAt } from "../../lib/priore.js";
import PrioreMenu from "./PrioreMenu.vue";
import PrioreDue from "./PrioreDue.vue";
import { ago } from "../../lib/when.js";
import { hourOpts, problemText } from "../../lib/calendar.js";
import { leadsOut } from "../../lib/noteText.js";
import Icon from "../Icon.vue";

// One Priore task in full: status, priority, due date, where it is (folder › list), tags, who it's given to, its
// description, and when it was made and changed, with a button to open it in Priore. Read on the server with the
// key the Priore calendar already has (server/prioreTask.js).
// from: { src } (a Priore calendar's id). first: what is already known (the row
// pressed: title, link), shown while the rest loads.
const props = defineProps({ from: Object, id: String, first: Object });
const emit = defineEmits(["changed"]);
const t = ref(null);
const err = ref("");
const stuck = ref(false);
// The saved key can't be opened any more (server/secrets.js): nothing was asked of Priore, and trying again won't help.
const isLocked = (e) => e.data?.error === "locked";
const lockedText = () => { const { title, fix } = problemText("locked", { kind: "focus" }); return `${title}. ${fix}`; };
// the task shown: the one pressed, or a subtask or parent opened from it
const at = ref(props.id);
watch(() => props.id, (v) => (at.value = v));
const go = (id) => { if (id && id !== at.value) { editing.value = false; at.value = id; } };
async function load(soft) {
  if (!soft) t.value = null;
  err.value = "";
  const q = `calendar/priore-task?src=${encodeURIComponent(props.from?.src ?? "")}`;
  const get = () => call(`${q}&id=${encodeURIComponent(at.value)}`);
  // A task made a moment ago, or a server busy restarting: asked once more before saying it failed.
  try { t.value = await get().catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(get)); }
  catch (e) { stuck.value = isLocked(e); err.value = stuck.value ? lockedText() : e.status === 404 ? "This task isn't in Priore any more, or the key can't see it." : e.status === 502 ? "Priore didn't answer. Try again in a moment." : "Couldn't read this task."; }
}
// Read again only when the task or its calendar changes (not each time the panel around it is drawn again).
watch(() => `${at.value}\n${props.from?.src ?? ""}`, () => load(), { immediate: true });

// ---- Changing it. Status, priority and due date change where they show (dropdowns and a date chip), at once;
// title and description in the edit form, which also has the three. Only what changed is sent (PATCH).
const setting = ref(false);
async function patch(body, now = {}) {
  setting.value = true; editErr.value = "";
  const was = t.value && Object.fromEntries(Object.keys(now).map((k) => [k, t.value[k]]));
  if (t.value) Object.assign(t.value, now);
  try {
    await changeTask(props.from, at.value, body);
    emit("changed");
    await load(true);
    return true;
  } catch (err) {
    if (t.value && was) Object.assign(t.value, was);
    editErr.value = isLocked(err) ? lockedText() : err.status === 403 ? "Priore didn't let this key change tasks. It needs a key that can read and change." : err.status === 404 ? "This task isn't in Priore any more." : `Couldn't save. ${err.data?.said ?? whyNot(err)}`;
    return false;
  } finally { setting.value = false; }
}
const loadStatuses = () => statusOptions(props.from, t.value?.listId);
const loadPriorities = () => priorityOptions(props.from, t.value?.listId);
const stNow = (o) => ({ statusId: o.value, status: o.value == null ? null : o.label, statusKind: o.kind, statusColor: o.color ?? null });
const prNow = (o) => ({ priority: o?.value ?? null, priorityName: o?.value == null ? null : o.label, priorityColor: o?.color ?? null });
const setStatus = (o) => patch({ statusId: o.value }, stNow(o));
const setPriority = (o) => patch({ priority: o.value }, prNow(o));
// What the key may do (Priore's permissions for it).
const can = computed(() => ({ change: true, ...(t.value?.can ?? {}) }));
const NOTE = "Priore only shared the statuses this list's tasks are using, so one no task has had yet isn't here.";
// Done: the list's status that completes a task (the first, in Priore's order).
const finishing = ref(false);
async function markDone() {
  finishing.value = true; editErr.value = "";
  let s = null;
  try { s = await doneStatus(props.from, t.value?.listId); } catch { /* said below */ }
  if (s) await patch({ statusId: s.value }, { ...stNow(s), done: true });
  else editErr.value = "This list has no status that completes a task.";
  finishing.value = false;
}
const dueValue = computed(() => (t.value?.due != null ? dayText(new Date(t.value.due)) : ""));
const setDue = (v) => v !== dueValue.value && patch({ due: dayAt(v) }, { due: dayAt(v) });

const editing = ref(false);
const saving = ref(false);
const editErr = ref("");
const ed = ref({ title: "", note: "", day: "", status: null, priority: null });
function startEdit() {
  const x = t.value;
  ed.value = { title: x.title, note: x.description ?? "", day: dueValue.value,
    status: { value: x.statusId ?? null, label: x.status ?? "No status", kind: x.statusKind, color: x.statusColor },
    priority: { value: x.priority ?? null, label: x.priorityName ?? PRIORITIES.find((p) => p.value === (x.priority ?? null))?.label ?? "No priority", kind: x.priority, color: x.priorityColor } };
  editErr.value = ""; editing.value = true;
}
async function saveEdit() {
  const x = t.value, e = ed.value, body = {}, now = {};
  if (e.title.trim() !== x.title) body.title = now.title = e.title.trim();
  if (x.describable && e.note.trim() !== (x.description ?? "").trim()) body.description = e.note;
  if (e.day !== dueValue.value) body.due = now.due = dayAt(e.day);
  if ((e.status.value ?? null) !== (x.statusId ?? null)) { body.statusId = e.status.value; Object.assign(now, stNow(e.status)); }
  if ((e.priority?.value ?? null) !== (x.priority ?? null)) { body.priority = e.priority?.value ?? null; Object.assign(now, prNow(e.priority)); }
  if (!Object.keys(body).length) { editing.value = false; return; }
  saving.value = true;
  if (await patch(body, now)) editing.value = false;
  saving.value = false;
}

const title = computed(() => t.value?.title ?? (at.value === props.id ? props.first?.title : "") ?? "");
const link = computed(() => { const u = t.value?.url ?? (at.value === props.id ? props.first?.url : null); return u && leadsOut(u) ? u : null; });
const PRI = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };
const dueText = computed(() => {
  const at = t.value?.due;
  if (at == null) return null;
  const d = new Date(at), n = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400_000);
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  return { text: n === 0 ? `Today · ${day}` : n === 1 ? `Tomorrow · ${day}` : n === -1 ? `Yesterday · ${day}` : day, late: n < 0 && !t.value.done, when: n < 0 ? `${-n} ${-n === 1 ? "day" : "days"} late` : null };
});
// where it is: workspace › folder › list, each with its icon (the client is one of its properties, below)
const where = computed(() => [["building", t.value?.workspace, "Workspace"], ["folder", t.value?.folder, "Folder"], ["list", t.value?.list, "List"]].filter((w) => w[1]));
const who = computed(() => (t.value?.assigned === "me" ? "You" : t.value?.assigned === "someone" ? t.value.assignee ?? "Someone else" : t.value?.assigned === "nobody" ? "Nobody yet" : null));
const spent = computed(() => { const s = t.value?.timeSpent; if (!s) return null; const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h${m ? ` ${m} min` : ""}` : `${Math.max(1, m)} min`; });
const subsDone = computed(() => (t.value?.subtasks ?? []).filter((x) => x.done).length);
function open(e) {
  if (!link.value) return;
  if (window.calendarApp?.android) { e.preventDefault(); window.open(link.value, "_blank"); }
}
// when it was done, on the task's own line (a done task stays on its due day in the calendar: R)
const doneWhen = (t) => new Date(t).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...hourOpts });
</script>

<template>
  <div class="pt">
    <!-- changing it -->
    <form v-if="editing && t" class="pt-edit" @submit.prevent="saveEdit">
      <h2 class="pt-h">Edit task</h2>
      <label class="pt-f"><span>Title</span><input v-model="ed.title" maxlength="500" required dir="auto" autofocus /></label>
      <div class="pt-row3">
        <div class="pt-f"><span>Status</span><PrioreMenu :value="ed.status.value" :label="ed.status.label" :kind="ed.status.kind" :color="ed.status.color" aria="Status" :note="NOTE" :load="loadStatuses" @pick="ed.status = $event" /></div>
        <div class="pt-f"><span>Priority</span><PrioreMenu :value="ed.priority?.value ?? null" :label="ed.priority?.label ?? 'No priority'" :kind="ed.priority?.kind" :color="ed.priority?.color" aria="Priority" :load="loadPriorities" @pick="ed.priority = $event" /></div>
        <div class="pt-f"><span>Due</span><PrioreDue :value="ed.day" clearable @pick="ed.day = $event" /></div>
      </div>
      <label v-if="t.describable" class="pt-f"><span>Description</span><textarea v-model="ed.note" rows="8" maxlength="20000" dir="auto" placeholder="Add a description" /></label>
      <p v-if="t.describable && t.rich" class="pt-warn"><Icon name="info" :size="14" />This description has formatting (lists, checklists, bold). If you change it here, it's saved as plain text.</p>
      <p v-if="editErr" class="srv-err" role="alert">{{ editErr }}</p>
      <div class="pt-foot pt-efoot">
        <button type="button" class="btn ghost sm" :disabled="saving" @click="editing = false">Cancel</button>
        <button class="btn filled sm" :disabled="saving || !ed.title.trim()">{{ saving ? "Saving…" : "Save" }}</button>
      </div>
    </form>

    <!-- reading it -->
    <template v-else>
      <header class="pt-top">
        <p class="pt-where">
          <template v-for="(w, i) in where" :key="w[0]"><Icon v-if="i" name="chevron" :size="11" class="pt-sep" /><span :title="w[2]" dir="auto"><Icon :name="w[0]" :size="13" />{{ w[1] }}</span></template>
          <small v-if="t?.ref">{{ t.ref }}</small>
        </p>
        <button v-if="t?.parent" type="button" class="pt-parent" @click="go(t.parent.id)"><Icon name="chevronl" :size="12" />Subtask of <b dir="auto">{{ t.parent.title || "(No title)" }}</b></button>
        <h2 class="pt-title" dir="auto">{{ title || "(No title)" }}</h2>
      </header>

      <div v-if="!t && !err" class="w-loading pt-wait" aria-label="Loading"><i class="sk" /><i class="sk short" /><i class="sk" /></div>
      <p v-if="err" class="srv-err" role="alert">{{ err }} <button v-if="!stuck" class="btn ghost sm" @click="load()">Try again</button></p>

      <template v-if="t">
        <dl class="pt-props">
          <div v-if="t.client"><dt>Client</dt><dd class="pt-plain" dir="auto"><Icon name="briefcase" :size="14" />{{ t.client }}</dd></div>
          <div><dt>Status</dt><dd><PrioreMenu :value="t.statusId ?? null" :label="t.status ?? 'No status'" :kind="t.statusKind" :color="t.statusColor" aria="Status" :note="NOTE" :load="loadStatuses" :busy="setting" :locked="!can.change || !t.listId" @pick="setStatus" /></dd></div>
          <div><dt>Priority</dt><dd><PrioreMenu :value="t.priority ?? null" :label="t.priorityName ?? PRI[t.priority] ?? 'No priority'" :kind="t.priority" :color="t.priorityColor" aria="Priority" :load="loadPriorities" :busy="setting" :locked="!can.change" @pick="setPriority" /></dd></div>
          <div><dt>Due</dt><dd><PrioreDue :value="dueValue" clearable :done="t.done" :busy="setting" :locked="!can.change" @pick="setDue" /><small v-if="t.repeats" class="pt-note">Repeats</small></dd></div>
          <div v-if="t.done && t.completedAt"><dt>Done</dt><dd class="pt-plain"><Icon name="check" :size="14" />{{ doneWhen(t.completedAt) }}</dd></div>
          <div v-if="who"><dt>Assigned</dt><dd class="pt-plain"><Icon name="user" :size="14" />{{ who }}</dd></div>
          <div v-if="spent"><dt>Time spent</dt><dd class="pt-plain"><Icon name="clock" :size="14" />{{ spent }}</dd></div>
          <div v-if="t.tags.length"><dt>Tags</dt><dd class="pt-tags"><span v-for="g in t.tags" :key="g" dir="auto">{{ g }}</span></dd></div>
        </dl>

        <section v-if="t.describable && (t.description || can.change)" class="pt-desc" :class="{ empty: !t.description }" dir="auto">
          <template v-if="t.description">{{ t.description }}</template>
          <button v-else type="button" class="pt-add-desc" @click="startEdit"><Icon name="edit" :size="14" />Add a description</button>
        </section>

        <section v-if="t.subtasks?.length" class="pt-sec">
          <h3>Subtasks <small>{{ subsDone }} of {{ t.subtasks.length }} done</small></h3>
          <ul class="pt-subs">
            <li v-for="x in t.subtasks" :key="x.id">
              <button type="button" :class="{ done: x.done }" @click="go(x.id)">
                <i class="pt-box" aria-hidden="true"><Icon v-if="x.done" name="check" :size="10" /></i><span dir="auto">{{ x.title || "(No title)" }}</span><small v-if="x.status && !x.done">{{ x.status }}</small>
              </button>
            </li>
          </ul>
        </section>

        <section v-if="t.comments?.length" class="pt-sec">
          <h3>Comments <small>{{ t.comments.length }}</small></h3>
          <ul class="pt-comments">
            <li v-for="c in t.comments" :key="c.id"><p class="pt-c-who"><b dir="auto">{{ c.who ?? "Someone" }}</b><small v-if="c.at">{{ ago(c.at) }}</small></p><p class="pt-c-text" dir="auto">{{ c.text }}</p></li>
          </ul>
        </section>
        <p v-if="editErr" class="srv-err" role="alert">{{ editErr }}</p>
      </template>

      <!-- when it was made (quiet, its own line), then the actions on one line: Priore as an icon at the start, Mark done and Edit at the end -->
      <footer class="pt-foot">
        <small v-if="t" class="pt-made">Made {{ ago(t.createdAt).toLowerCase() }}<template v-if="t.updatedAt && t.updatedAt - t.createdAt > 60_000"> · changed {{ ago(t.updatedAt).toLowerCase() }}</template></small>
        <div class="pt-acts">
          <a v-if="link" class="ib sm" :href="link" target="_blank" rel="noopener" aria-label="Open in Priore" data-tip="Open in Priore" @click="open"><Icon name="external" :size="16" /></a>
          <span class="pt-gap"></span>
          <button v-if="t && can.change && t.listId && !t.done" class="btn ghost sm pt-done" :disabled="finishing || setting" @click="markDone"><Icon name="check" :size="15" />{{ finishing ? "Marking done…" : "Mark done" }}</button>
          <button v-if="t && can.change" class="btn tonal sm" @click="startEdit"><Icon name="edit" :size="15" />Edit</button>
        </div>
      </footer>
    </template>
  </div>
</template>

<style>
.pt { display: grid; gap: 18px; min-width: 0; }
.pt-top { display: grid; gap: 8px; }
.pt-where { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; font-size: var(--fs-small); color: var(--tx2); min-width: 0; }
.pt-where span { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.pt-where .pt-sep { color: var(--tx3); }
.pt-where small { margin-inline-start: 8px; color: var(--tx3); font-variant-numeric: tabular-nums; }
.pt .pt-title { margin: 0; font-size: var(--fs-h2); font-weight: var(--fw-medium); line-height: 1.3; overflow-wrap: anywhere; text-wrap: pretty; }
.pt .pt-h { margin: 0; font-size: var(--fs-title); font-weight: var(--fw-medium); }
/* loading: three thin lines the size of text */
.pt-wait { display: grid; gap: 10px; }
.pt-wait.w-loading .sk { height: 12px; border-radius: 6px; }
.pt-wait.w-loading .sk.short { width: 45%; }

/* the properties: a label column and the value, each changed where it shows */
.pt-props { margin: 0; display: grid; gap: 6px; }
.pt-props > div { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: 12px; min-height: 34px; }
.pt-props dt { font-size: var(--fs-small); color: var(--tx2); }
.pt-props dd { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.pt-plain { font-size: var(--fs-small); gap: 6px !important; color: var(--tx); }
.pt-note { font-size: var(--fs-small); color: var(--tx2); }
.pt-tags span { padding: 3px 10px; border-radius: 999px; font-size: var(--fs-small); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tx) 16%, transparent); color: var(--tx2); }

.pt-parent { all: unset; justify-self: start; display: inline-flex; align-items: center; gap: 5px; max-width: 100%; font-size: var(--fs-small); color: var(--tx2); cursor: pointer; }
.pt-parent b { font-weight: var(--fw-medium); color: var(--tx); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (hover: hover) and (pointer: fine) { .pt-parent:hover b { color: var(--acc); } }
html.kbd .pt-parent:focus-visible { box-shadow: 0 0 0 2px var(--acc); border-radius: 4px; }
.pt-sec { display: grid; gap: 8px; }
.pt-sec h3 { margin: 0; font-size: var(--fs-small); font-weight: var(--fw-medium); color: var(--tx2); display: flex; gap: 8px; align-items: baseline; }
.pt-sec h3 small { color: var(--tx3); font-weight: var(--fw-regular); }
.pt-subs, .pt-comments { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.pt-subs button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100%; min-height: 34px; padding: 0 8px; border-radius: var(--r-sm); cursor: pointer; font-size: var(--fs-body); }
@media (hover: hover) and (pointer: fine) { .pt-subs button:hover { background: var(--hover); } }
html.kbd .pt-subs button:focus-visible { box-shadow: inset 0 0 0 2px var(--acc); }
.pt-subs span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pt-subs small { flex: none; font-size: var(--fs-label); color: var(--tx3); }
.pt-subs .done span { color: var(--tx2); text-decoration: line-through; }
.pt-box { flex: none; display: grid; place-items: center; width: 15px; height: 15px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--tx) 30%, transparent); }
.done .pt-box { background: var(--up); box-shadow: none; color: var(--bg, #000); }
.pt-comments { gap: 12px; max-height: 40vh; overflow-y: auto; }
.pt-comments li { display: grid; gap: 3px; }
.pt-c-who { margin: 0; display: flex; gap: 8px; align-items: baseline; font-size: var(--fs-small); }
.pt-c-who b { font-weight: var(--fw-medium); }
.pt-c-who small { color: var(--tx3); }
.pt-c-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-body); line-height: 1.4; }
.pt-desc { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-body); line-height: 1.6; padding: 14px 16px; border-radius: var(--r-md);
  background: color-mix(in srgb, var(--tx) 5%, transparent); max-height: 45vh; overflow-y: auto; }
.pt-desc.empty { padding: 0; background: none; }
.pt-add-desc { all: unset; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: var(--fs-small); color: var(--tx2); padding: 4px 0; }
@media (hover: hover) and (pointer: fine) { .pt-add-desc:hover { color: var(--acc); } }

.pt-foot { display: grid; gap: 10px; padding-top: 14px; border-top: 1px solid var(--ol); }
.pt-made { color: var(--tx2); font-size: var(--fs-small); }
.pt-acts { display: flex; align-items: center; gap: 4px; }
.pt-gap { flex: 1; }
/* the edit form's buttons: on one line at the end, Cancel then Save, at their own size (the reading footer's grid
   stacked them full width) */
.pt-efoot { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }

/* editing */
.pt-edit { display: grid; gap: 16px; }
.pt-f { display: grid; gap: 6px; align-content: start; min-width: 0; }
.pt-f > span:first-child { font-size: var(--fs-small); color: var(--tx2); }
.pt-f > .pm, .pt-f > .pd { justify-self: start; }
/* status, priority and due side by side, each as wide as it needs */
.pt-row3 { display: flex; flex-wrap: wrap; gap: 12px 20px; }
.pt-edit :is(input, textarea):not(.pd-in) { font: inherit; font-size: var(--fs-body); color: var(--tx); color-scheme: light dark; padding: 9px 11px; border-radius: var(--r-sm);
  border: 1px solid color-mix(in srgb, var(--tx) 16%, transparent); background: color-mix(in srgb, var(--tx) 4%, transparent); }
.pt-edit textarea { resize: vertical; min-height: 140px; max-height: 45vh; line-height: 1.4; }
.pt-edit :is(input, textarea):not(.pd-in):focus-visible { outline: none; border-color: var(--acc); }
.pt-warn { margin: -8px 0 0; display: flex; gap: 6px; align-items: flex-start; font-size: var(--fs-small); color: var(--soon); }

/* a popup: room to read, not the whole screen */
.ask.pt-pop { width: min(720px, 100%); padding: 24px 28px 18px; position: relative; }
.pt-pop > .pt-x { position: absolute; top: 14px; inset-inline-end: 14px; }
.pt-pop .pt-where, .pt-pop .pt-h { padding-inline-end: 40px; }
</style>
