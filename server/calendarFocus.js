// Priore's tasks as a calendar (kind "focus"): the ones due or done in a stretch of days, and one task in full, read and
// changed from its popup (prioreTask.js). All with the calendar's own key (prioreAsk.js).
import { bodyJson } from "./net.js";
import { passing } from "./calendarCache.js";
import { str } from "./eventInput.js";
import { askPriore, focusBase } from "./prioreAsk.js";
import { prioreTask, prioreChoices, editBody, prioreSaid, archivedPlaces, inArchived } from "./prioreTask.js";

const PRIORE_TASKS = 10_000, PRIORE_MS = 45_000; // read for one stretch of days, at most
// a task's priority as a rank, so a day's tasks show the urgent ones first (4: none)
const PRI_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

// Focus keeps a due date as Unix seconds: a date-only one is midnight where it was set (older ones: midnight UTC).
// It is made into its day here, in the person's time zone (the device's, sent as ?tz), so it never shifts a day.
const dayIn = (ms, tz) => {
  if (ms % 86400_000 === 0) return new Date(ms).toISOString().slice(0, 10);
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }
  catch { return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(ms); }
};
const nextDay = (d) => new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10);

export function createFocus({ request, store, sourceMs }) {
  // One request about a calendar (src.pub: its address must be on the internet, not on the home network).
  const ask = async (src, path, how) => askPriore(request, focusBase(src.url), path, { ...how, key: store.keyOf(src), time: sourceMs, publicOnly: !!src.pub });
  // The same as prioreTask.js asks: (path, query) → what the answer holds.
  const asker = (src) => async (path, query) => JSON.parse((await ask(src, path, { query })).body.toString("utf8"));

  // byDone: a done task shows when it was done (at that time, as a short item) in place of on its due day: every task
  // done in the range then, whatever its due date (R). Priore can't be asked by when a task was done, so the done ones
  // come newest changed first, page by page, until they changed before the range (a task is done before it last changed).
  async function focusTasks(src, from, to, tz, byDone = false) {
    // the open tasks and the done ones (a done task stays on its day, faded, with when it was done: R)
    const page = async (completed, q) => {
      const r = await ask(src, "/api/v1/tasks", { query: { ...q, completed, archived: "false", limit: 200 } })
        .catch((e) => { throw e.status === 401 || e.status === 403 ? Object.assign(e, { reason: "key" }) : e; });
      let l;
      try { l = JSON.parse(r.body.toString("utf8"))?.data; } catch { l = null; }
      if (!Array.isArray(l)) throw Object.assign(new Error("not Focus"), { reason: "not-focus" });
      return l;
    };
    // Every task asked for, page by page, until a page isn't full (or `past` says the rest isn't needed). There is a limit,
    // in tasks and in time; reaching it is said (cut).
    const until = Date.now() + PRIORE_MS;
    let cut = false;
    const pages = async (completed, q, past = () => false) => {
      const out = new Map();
      for (let offset = 0; ; offset += 200) {
        const l = await page(completed, { ...q, offset }), had = out.size;
        for (const t of l) out.set(t?.id ?? Symbol(), t);
        if (l.length < 200 || out.size === had || past(l[l.length - 1])) break;
        if (offset + 200 >= PRIORE_TASKS || Date.now() > until) { cut = true; break; }
      }
      return [...out.values()];
    };
    const byDue = { due_after: Math.floor(from / 1000) - 1, due_before: Math.ceil(to / 1000), sort: "due_date" };
    const doneByTime = async () => (await pages("true", { sort: "updated_at", dir: "desc" }, (t) => !Number.isFinite(t?.updated_at) || t.updated_at * 1000 < from))
      .filter((t) => Number.isFinite(t?.completed_at) && t.completed_at * 1000 >= from && t.completed_at * 1000 < to);
    // (an older Priore that can't be asked for the done ones this way: the open ones show all the same)
    const [open, finished] = await Promise.all([pages("false", byDue), (byDone ? doneByTime() : pages("true", byDue)).catch((e) => { if (e.reason || passing(e)) throw e; return []; })]);
    const seen = new Set(open.map((t) => t?.id));
    const list = [...open, ...finished.filter((t) => !seen.has(t?.id))];
    // the tasks of an archived list, folder or workspace stay out, as in Priore
    const gone = await archivedPlaces(asker(src));
    const when = (t) => (byDone && t.completed_at ? t.completed_at : t.due_date);
    const tasks = list.filter((t) => Number.isFinite(when(t)) && !inArchived(t, gone)).map((t) => {
      if (byDone && (t.is_done || t.completed_at) && Number.isFinite(t.completed_at)) {
        const at = t.completed_at * 1000, day = dayIn(at, tz);
        const place = { client: t.client_name ? str(t.client_name, 100) : null, workspace: t.workspace_name ? str(t.workspace_name, 100) : null,
          folder: t.folder_name ? str(t.folder_name, 100) : null, list: t.project_name ? str(t.project_name, 100) : null };
        return { title: str(t.title, 200), where: t.project_name ? str(t.project_name, 100) : null, place, at, end: at + 15 * 60_000, allDay: false, day,
          task: true, done: true, doneAt: at, due: Number.isFinite(t.due_date) ? t.due_date * 1000 : null, uid: `focus-${t.id}`, pri: PRI_RANK[t.priority] ?? 4, link: /^https:\/\//.test(t.url ?? "") ? t.url : null };
      }
      const day = dayIn(t.due_date * 1000, tz);
      // where it is in Priore, for the line under its name: client, workspace, folder, list (each may be missing)
      const place = { client: t.client_name ? str(t.client_name, 100) : null, workspace: t.workspace_name ? str(t.workspace_name, 100) : null,
        folder: t.folder_name ? str(t.folder_name, 100) : null, list: t.project_name ? str(t.project_name, 100) : null };
      return { title: str(t.title, 200), where: t.project_name ? str(t.project_name, 100) : null, place, at: t.due_date * 1000, end: t.due_date * 1000,
      allDay: true, day, endDay: nextDay(day), task: true, done: !!(t.is_done || t.completed_at), doneAt: Number.isFinite(t.completed_at) ? t.completed_at * 1000 : null, uid: `focus-${t.id}`, pri: PRI_RANK[t.priority] ?? 4, link: /^https:\/\//.test(t.url ?? "") ? t.url : null };
    });
    tasks.cut = cut;
    return tasks;
  }
  return { ask, asker, focusTasks };
}

export function focusRoutes({ focus, store, homeOk, stale, changed }) {
  const ofPerson = (u, id) => store.exists(u)?.sources.find((x) => x.id === id && x.kind === "focus" && x.key);
  return {
    // One task of a Priore calendar in full, for the popup a press on it opens (prioreTask.js): ?src=<calendar>&id=<task>.
    "GET /api/calendar/priore-task": async (req, res, url, send) => {
      const found = ofPerson(req.user.id, url.searchParams.get("src"));
      if (!found) return send(res, 404, { error: "not-found" });
      const src = { ...found, pub: !homeOk(req.user.id) };
      try { send(res, 200, await prioreTask(focus.asker(src), url.searchParams.get("id"))); }
      catch (e) { send(res, e.reason === "locked" ? 422 : e.status === 404 ? 404 : e.status === 400 ? 400 : 502, { error: e.reason === "locked" ? "locked" : e.status === 404 ? "not-found" : e.status === 401 || e.status === 403 ? "key" : e.blocked ? "blocked" : "unreachable" }); }
    },
    // The statuses a task in one list can be given: ?src=<calendar>&list=<list id>.
    "GET /api/calendar/priore-statuses": async (req, res, url, send) => {
      const found = ofPerson(req.user.id, url.searchParams.get("src"));
      if (!found) return send(res, 404, { error: "not-found" });
      const src = { ...found, pub: !homeOk(req.user.id) };
      try { send(res, 200, await prioreChoices(focus.asker(src), url.searchParams.get("list"))); }
      catch (e) { send(res, e.reason === "locked" ? 422 : e.status === 400 ? 400 : 502, { error: e.reason === "locked" ? "locked" : e.status === 401 || e.status === 403 ? "key" : e.blocked ? "blocked" : "unreachable" }); }
    },
    // A change to one Priore task from its popup: { src, id, title?, description?, due? } (prioreTask.js editBody).
    "PATCH /api/calendar/priore-task": async (req, res, url, send) => {
      const b = await bodyJson(req, 40_000);
      const found = ofPerson(req.user.id, String(b?.src ?? ""));
      if (!found) return send(res, 404, { error: "not-found" });
      const id = String(b?.id ?? "");
      const body = editBody(b);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || !body) return send(res, 400, { error: "bad-request" });
      try {
        await focus.ask({ ...found, pub: !homeOk(req.user.id) }, `/api/v1/tasks/${id}`, { method: "PATCH", body });
        const at = Date.now();
        stale(req.user.id, found.id);
        changed(req.user.id, "priore");
        send(res, 200, { ok: true, at });
      } catch (e) {
        if (e.reason === "locked") return send(res, 422, { error: "locked" });
        send(res, e.status === 401 || e.status === 403 ? 403 : e.status === 404 ? 404 : e.status === 400 ? 400 : 502, { error: e.status === 403 ? "read-only" : e.status === 404 ? "not-found" : e.blocked ? "blocked" : "unreachable", said: e.said ?? prioreSaid(null, e) });
      }
    },
  };
}
