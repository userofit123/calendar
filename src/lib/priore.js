import { call } from "../core/server.js";

// What the Priore pieces share: a list's statuses and priorities (read on the server, kept two minutes), how a change
// is sent, and the days. from: { src } (a Priore calendar).
const kept = new Map();
function choices(from, list) {
  const k = `${from?.src ?? ""}|${list}`;
  if (kept.has(k) && Date.now() - kept.get(k).at > 2 * 60_000) kept.delete(k); // read again after two minutes
  if (!kept.has(k)) {
    const q = `calendar/priore-statuses?src=${encodeURIComponent(from?.src ?? "")}`;
    kept.set(k, { at: Date.now(), p: call(`${q}&list=${encodeURIComponent(list)}`).then((r) => ({ statuses: r.statuses ?? [], priorities: r.priorities ?? [], partial: !!r.partial }), (e) => { kept.delete(k); throw e; }) });
  }
  return kept.get(k).p;
}
// [{ value, label, kind, color, done }], then "No status". partial: Priore only gave the statuses the list's tasks use.
export async function statusOptions(from, list) {
  const none = { value: null, label: "No status", kind: null };
  if (!list) return [none];
  const c = await choices(from, list);
  return Object.assign([...c.statuses.map((s) => ({ value: s.id, label: s.name, kind: s.kind, color: s.color, done: s.done })), none], { partial: c.partial });
}
// The status that completes a task in that list (the first, in board order), or null.
export async function doneStatus(from, list) {
  if (!list) return null;
  return (await statusOptions(from, list)).find((o) => o.done) ?? null;
}
export const forgetStatuses = () => kept.clear();

export const PRIORITIES = [
  { value: "urgent", label: "Urgent", kind: "urgent" },
  { value: "high", label: "High", kind: "high" },
  { value: "medium", label: "Medium", kind: "medium" },
  { value: "low", label: "Low", kind: "low" },
  { value: null, label: "No priority", kind: null },
];
// The list's own priorities (their names and colours), else the four.
export async function priorityOptions(from, list) {
  const c = list ? await choices(from, list).catch(() => null) : null;
  if (!c?.priorities?.length) return PRIORITIES;
  return [...c.priorities.map((p) => ({ value: p.value, label: p.label, kind: p.value, color: p.color })), PRIORITIES.at(-1)];
}

export async function changeTask(from, id, body) {
  const r = await call("calendar/priore-task", { method: "PATCH", body: { src: from?.src, id, ...body } });
  window.dispatchEvent(new Event("calendar:priore")); // the calendar follows at once (core/live.js useChanges)
  return r;
}

export const dayText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function dayAt(v) { const [y, m, d] = String(v ?? "").split("-").map(Number); return y ? new Date(y, m - 1, d).getTime() : null; }
export function dayWords(v, empty = "No due date") {
  const at = dayAt(v);
  if (at == null) return empty;
  const day = new Date(at), n = Math.round((at - new Date().setHours(0, 0, 0, 0)) / 86400_000);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : day.toLocaleDateString(undefined, { weekday: n > 1 && n < 7 ? "short" : undefined, month: "short", day: "numeric", year: day.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

// A calendar event that is a Priore task: its task (for the task popup), else null. sources: the calendars' list.
export function prioreTaskOf(ev, sources) {
  const id = ev?.task && /^focus-(.+)$/.exec(ev.uid ?? "")?.[1];
  if (!id || !sources?.some((s) => s.id === ev.src && s.kind === "focus")) return null;
  return { id, title: ev.title, url: ev.link, src: ev.src };
}
// A calendar event that is a Priore task (its mark shows before it).
export const isPrioreEvent = (e) => !!e?.task && /^focus-/.test(e?.uid ?? "");
