// One Priore task in full, for the popup that opens when a task is pressed (a Priore calendar in
// the Calendar): its description, status, priority, due date, list and folder, tags, who it's given to, when it was
// made and changed, and its link. Read with the key the calendar already has, never one from the browser.
// Priore's API (docs/public-api.md there): GET /api/v1/tasks/:id is the full record (description, tags, repeat);
// GET /api/v1/tasks?q= has the names (status, list, folder, workspace) and the link; GET /api/v1/me says who "me" is.

// Its description is rich text (Tiptap HTML). The popup shows it as plain lines: paragraphs, headings, bullets,
// checklists (with whether each item is ticked) and links as their text. Nothing of the HTML itself is passed on.
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function descriptionText(html) {
  if (typeof html !== "string" || !html.trim()) return null;
  let s = html.slice(0, 200_000)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*data-checked="true"[^>]*>/gi, "\n☑ ")
    .replace(/<li[^>]*data-checked="false"[^>]*>/gi, "\n☐ ")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|div|ul|ol)>/gi, "\n")
    .replace(/<hr[^>]*>/gi, "\n———\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
      return ENT[e.toLowerCase()] ?? m;
    });
  s = s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  // a checklist item's own paragraph leaves "☐ \nText": joined back
  s = s.replace(/^([☑☐•]) *\n+/gm, "$1 ");
  // list items one under the other (each item's own paragraph would leave a blank line between them)
  s = s.replace(/\n+(?=[☑☐•] )/g, "\n");
  return s ? s.slice(0, 20_000) : null;
}

// Whether a description has more than plain paragraphs (lists, checklists, headings, bold, links…): written back
// from Calendar's plain-text box, that would be lost, so the popup says so before it is changed.
export function descriptionRich(html) {
  if (typeof html !== "string") return false;
  return /<(?!\/?(p|br)\b)[a-z]/i.test(html);
}

// Plain text typed in Calendar, as the rich text Priore keeps: each line a paragraph, escaped.
export function textHtml(text) {
  const t = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim().slice(0, 20_000) : "";
  const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return t ? t.split("\n").map((l) => (l.trim() ? `<p>${esc(l)}</p>` : "<p></p>")).join("") : null;
}

// What a task in one list can be given: its statuses (board order, each with its colour and whether it completes the
// task) and its priorities. Priore answers them on GET /projects/:id (and /projects/:id/statuses). An older Priore
// that keeps those from keys leaves only the statuses the list's tasks use, gathered from its tasks (partial: true).
const KINDS = ["not_started", "in_progress", "done"];
const PRIS = ["urgent", "high", "medium", "low"];
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
// "#rrggbb", or one of Priore's palette colours, "pal:<name>:<shade>:<rrggbb>": the colour it shows
const color = (c) => { const m = /^(?:#|pal:[a-z]+:[a-z0-9]+:)([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(c ?? "")); return m ? "#" + m[1].toLowerCase() : null; };
const statusOf = (s) => ({ id: String(s.id), name: String(s.name ?? "").slice(0, 80), kind: KINDS.includes(s.category) ? s.category : null, color: color(s.color), done: !!s.is_completion_state });
export async function prioreChoices(ask, listId) {
  if (!ID_RE.test(String(listId ?? ""))) throw Object.assign(new Error("bad id"), { status: 400 });
  let list = null;
  try { list = (await ask(`/api/v1/projects/${listId}`))?.data ?? null; } catch (e) { if (e.status === 404) throw e; }
  let statuses = Array.isArray(list?.statuses) ? list.statuses : null;
  if (!statuses) try { const r = await ask(`/api/v1/projects/${listId}/statuses`); if (Array.isArray(r?.data)) statuses = r.data; } catch {}
  const priorities = [];
  for (const p of (Array.isArray(list?.priorities) ? list.priorities : []).slice().sort((a, b) => (a?.sort_order ?? 0) - (b?.sort_order ?? 0)))
    if (PRIS.includes(p?.category) && !priorities.some((x) => x.value === p.category)) priorities.push({ value: p.category, label: String(p.name ?? p.category).slice(0, 60), color: color(p.color) });
  if (statuses) return { statuses: statuses.filter((s) => ID_RE.test(String(s?.id ?? ""))).map(statusOf), priorities, partial: false };
  return { statuses: await gathered(ask, listId), priorities, partial: true };
}
export const prioreStatuses = async (ask, listId) => (await prioreChoices(ask, listId)).statuses;
async function gathered(ask, listId) {
  const [own, open, done] = await Promise.all([
    ask(`/api/v1/projects/${listId}/tasks`),
    ask("/api/v1/tasks", { list_id: listId, archived: "any", completed: "false", limit: 200 }),
    ask("/api/v1/tasks", { list_id: listId, archived: "any", completed: "true", limit: 200 }),
  ]);
  const named = new Map();
  for (const t of [...(open?.data ?? []), ...(done?.data ?? [])]) if (t?.id && t.status) named.set(t.id, t);
  const out = new Map();
  for (const t of Array.isArray(own?.data) ? own.data : []) {
    const id = t?.project_status_id, n = named.get(t?.id);
    if (!id || !n || out.has(id) || !ID_RE.test(String(id))) continue;
    out.set(id, { id: String(id), name: String(n.status).slice(0, 80), kind: KINDS.includes(n.status_category) ? n.status_category : null, color: null, done: n.status_category === "done" });
  }
  return [...out.values()].sort((a, b) => (KINDS.indexOf(a.kind) + 4) % 4 - (KINDS.indexOf(b.kind) + 4) % 4 || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// Archived places. Priore's task list leaves out archived tasks, not the tasks of an archived list, folder or
// workspace, which Priore itself no longer shows; so those places are read (ask(path, query) as above) and their tasks
// left out. A place that can't be read hides nothing.
export async function archivedPlaces(ask) {
  const ids = (r) => new Set((Array.isArray(r?.data) ? r.data : []).filter((x) => x?.id && x.is_archived !== false).map((x) => String(x.id)));
  const [lists, folders, workspaces] = await Promise.all([
    ask("/api/v1/projects", { archived: "true", limit: 200 }).then(ids, () => new Set()),
    ask("/api/v1/folders", { archived: "true", limit: 200 }).then(ids, () => new Set()),
    ask("/api/v1/workspaces", { archived: "true" }).then(ids, () => new Set()),
  ]);
  return { lists, folders, workspaces };
}
export const inArchived = (t, a) => !!a && (a.lists.has(String(t?.project_id)) || a.folders.has(String(t?.folder_id)) || a.workspaces.has(String(t?.workspace_id)));

// What the key may do, from GET /me: Priore's permissions ({ tasks: { access, shows, can } }), or the read/write
// scopes an older Priore gave keys. Unknown: everything (Priore still refuses what the key can't).
export function keyCan(me) {
  const p = me?.key?.permissions?.tasks;
  if (p && typeof p === "object") {
    const ch = p.access === "change";
    return { add: ch && !!p.can?.add, change: ch && !!p.can?.change, comment: ch && !!p.can?.comment, archive: ch && !!p.can?.archive, description: p.shows?.description !== false };
  }
  const s = me?.key?.scopes;
  const w = !Array.isArray(s) || s.includes("write");
  return { add: w, change: w, comment: w, archive: w, description: true };
}

// A change to a task from the popup, as Priore's PATCH body: only what was sent. { title, description, due } with
// due in milliseconds (null clears it), description as plain text ("" clears it), statusId one of the list's (null:
// no status), priority urgent/high/medium/low (null: none). null when it isn't usable.
export function editBody(b) {
  const out = {};
  if (b && "title" in b) {
    const title = String(b.title ?? "").replace(/\s+/g, " ").trim();
    if (!title || title.length > 500) return null;
    out.title = title;
  }
  if (b && "description" in b) {
    if (b.description != null && typeof b.description !== "string") return null;
    out.description = textHtml(b.description);
  }
  if (b && "statusId" in b) {
    if (b.statusId === null) out.project_status_id = null; // no status
    else if (/^[A-Za-z0-9_-]{1,80}$/.test(String(b.statusId ?? ""))) out.project_status_id = String(b.statusId);
    else return null;
  }
  if (b && "priority" in b) {
    if (b.priority !== null && !["urgent", "high", "medium", "low"].includes(b.priority)) return null;
    out.priority = b.priority;
  }
  if (b && "due" in b) {
    if (b.due === null) out.due_date = null;
    else if (Number.isFinite(b.due) && b.due >= 0 && b.due < 32503680000000) out.due_date = Math.floor(b.due / 1000);
    else return null;
  }
  return Object.keys(out).length ? out : null;
}

// Why Priore didn't make a change, as one short sentence the popup adds to its message: what Priore
// said when it refused ({ error: "<sentence>", code }), or that it didn't answer. Plain text only.
export function prioreSaid(r, e) {
  if (!r) return /in time/.test(e?.message ?? "") ? "Priore didn't answer in time." : "Couldn't reach Priore.";
  let said = "";
  try { said = JSON.parse(r.body.toString("utf8"))?.error; } catch { /* not Priore's own answer */ }
  said = typeof said === "string" ? said.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return said ? `Priore said: “${said.replace(/[.!]$/, "")}”.` : `Priore answered with error ${r.status}.`;
}

const str = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
const secs = (v) => (Number.isFinite(v) ? v * 1000 : null);
const link = (u) => (/^https?:\/\//i.test(u ?? "") ? String(u).slice(0, 2000) : null);

// ask(path, query) → the parsed JSON answer, throwing { status } when Priore refuses.
export async function prioreTask(ask, id) {
  if (!ID_RE.test(String(id ?? ""))) throw Object.assign(new Error("bad id"), { status: 400 });
  const full = (await ask(`/api/v1/tasks/${id}`))?.data;
  if (!full || typeof full !== "object") throw Object.assign(new Error("not found"), { status: 404 });
  // Priore's full task has the names (list, folder, workspace, status) itself; an older one only had them in the task
  // list, so the same task is found there, by its number (AP-438) or else its title.
  const whole = "status_category" in full;
  const q = whole ? null : full.human_id || String(full.title ?? "").slice(0, 100);
  const [list, me] = await Promise.all([
    q ? ask("/api/v1/tasks", { q, archived: "any", limit: 50 }).then((j) => (Array.isArray(j?.data) ? j.data.find((t) => t?.id === full.id) : null), () => null) : null,
    ask("/api/v1/me").then((j) => j?.data ?? null, () => null),
  ]);
  const t = { ...full, ...(list ?? {}) };
  const myId = me?.user?.id ?? me?.id ?? null;
  const tags = (Array.isArray(full.tag_list) ? full.tag_list : Array.isArray(full.tags) ? full.tags : Array.isArray(t.tags) ? t.tags : [])
    .map((x) => str(typeof x === "string" ? x : x?.name, 60)).filter(Boolean).slice(0, 20);
  const st = full.status_info, pr = full.priority_info;
  const can = keyCan(me);
  const row = (x) => ({ id: str(x?.id, 80), title: str(x?.title, 300) ?? "", ref: str(x?.human_id, 40), status: str(x?.status, 80), done: !!x?.is_done });
  return {
    id: String(full.id),
    ref: str(t.human_id, 40),
    title: str(t.title, 500) ?? "",
    description: descriptionText(full.description),
    rich: descriptionRich(full.description),
    // a key that may not see descriptions gets none at all (not an empty one): it can't be changed from here either
    describable: !whole || "description" in full,
    status: str(st?.name ?? t.status, 80),
    statusId: str(st?.id ?? full.project_status_id, 80),
    statusColor: color(st?.color),
    listId: str(full.project_id ?? full.list?.id, 80),
    statusKind: KINDS.includes(st?.category ?? t.status_category) ? st?.category ?? t.status_category : null,
    done: !!(t.is_done || t.completed_at),
    completedAt: secs(t.completed_at),
    priority: PRIS.includes(t.priority) ? t.priority : null,
    priorityName: str(pr?.name, 60),
    priorityColor: color(pr?.color),
    due: secs(t.due_date),
    repeats: !!full.recurring_rule,
    list: str(full.list?.name ?? t.project_name, 120),
    folder: str(full.folder?.name ?? t.folder_name, 120),
    workspace: str(full.workspace?.name ?? t.workspace_name, 120),
    client: str(full.client?.name ?? t.client_name, 120),
    tags,
    assigned: !t.assignee_id ? "nobody" : myId && t.assignee_id === myId ? "me" : "someone",
    assignee: str(full.assignee?.name, 120),
    subtask: !!full.parent_task_id,
    parent: full.parent?.id ? row(full.parent) : null,
    subtasks: (Array.isArray(full.subtasks) ? full.subtasks : []).slice(0, 50).map(row).filter((x) => x.id),
    comments: (Array.isArray(full.comments) ? full.comments : []).slice(-50).map((c) => ({ id: str(c?.id, 80), text: descriptionText(c?.content) ?? "", who: str(c?.author?.name, 120), at: secs(c?.created_at) })).filter((c) => c.text),
    commentsShown: Array.isArray(full.comments),
    timeSpent: Number.isFinite(full.time?.total_seconds) && full.time.total_seconds > 0 ? full.time.total_seconds : null,
    can,
    archived: !!(t.is_archived),
    createdAt: secs(t.created_at),
    updatedAt: secs(t.updated_at),
    url: link(t.url),
  };
}
