import { test } from "node:test";
import assert from "node:assert/strict";
import { descriptionText, prioreTask, prioreStatuses, prioreChoices, keyCan, editBody, descriptionRich } from "../server/prioreTask.js";

test("a description's rich text becomes plain lines: paragraphs, bullets, checklists, no HTML", () => {
  const html = `<p>Call <b>Casey</b> &amp; ask</p><ul><li><p>one</p></li><li><p>two</p></li></ul>
    <ul data-type="taskList"><li data-checked="true"><label><input type="checkbox"></label><div><p>sent</p></div></li><li data-checked="false"><div><p>paid</p></div></li></ul><script>alert(1)</script>`;
  assert.equal(descriptionText(html), "Call Casey & ask\n• one\n• two\n☑ sent\n☐ paid");
  assert.equal(descriptionText("<p></p>"), null);
  assert.equal(descriptionText(null), null);
});

test("a task in full: the record, the names from the list, and whether it's yours", async () => {
  const ask = async (p, q) => {
    if (p === "/api/v1/tasks/t1") return { data: { id: "t1", human_id: "E-3", title: "Send it", description: "<p>Hi</p>", due_date: 100, priority: "high", recurring_rule: "x", tags: [{ name: "money" }], assignee_id: "u1", created_at: 1, updated_at: 2 } };
    if (p === "/api/v1/tasks") { assert.equal(q.q, "E-3"); return { data: [{ id: "t1", status: "Waiting", status_category: "not_started", project_name: "Mail", folder_name: "Or", workspace_name: "Clients", assignee_id: "u1", url: "https://app.priore.app/x?task=t1" }] }; }
    if (p === "/api/v1/me") return { data: { id: "u1" } };
  };
  const t = await prioreTask(ask, "t1");
  assert.deepEqual([t.ref, t.status, t.list, t.folder, t.assigned, t.repeats, t.due, t.description, t.tags], ["E-3", "Waiting", "Mail", "Or", "me", true, 100_000, "Hi", ["money"]]);
  await assert.rejects(prioreTask(ask, "../x"), { status: 400 });
});

test("a change from the popup: only what was sent, as Priore takes it", () => {
  assert.deepEqual(editBody({ title: "  New   name " }), { title: "New name" });
  assert.deepEqual(editBody({ description: "a <b>\nb" }), { description: "<p>a &lt;b&gt;</p><p>b</p>" });
  assert.deepEqual(editBody({ description: "" }), { description: null });
  assert.deepEqual(editBody({ due: 86_400_000 }), { due_date: 86_400 });
  assert.deepEqual(editBody({ due: null }), { due_date: null });
  assert.equal(editBody({ title: "  " }), null);
  assert.equal(editBody({ due: "soon" }), null);
  assert.equal(editBody({}), null);
  assert.equal(descriptionRich("<p>a</p><p>b<br>c</p>"), false);
  assert.equal(descriptionRich("<ul><li><p>a</p></li></ul>"), true);
  assert.equal(descriptionRich("<p><strong>a</strong></p>"), true);
});

test("a list's statuses, gathered from its tasks: id from the list, name and kind from the task list", async () => {
  const ask = async (p, q) => {
    if (p === "/api/v1/projects/L1/tasks") return { data: [{ id: "a", project_status_id: "s1" }, { id: "b", project_status_id: "s2" }, { id: "c", project_status_id: "s1" }, { id: "d", project_status_id: null }] };
    if (p === "/api/v1/tasks" && q.completed === "false") return { data: [{ id: "a", status: "To Do", status_category: "not_started" }] };
    if (p === "/api/v1/tasks" && q.completed === "true") return { data: [{ id: "b", status: "Done", status_category: "done" }] };
  };
  assert.deepEqual(await prioreStatuses(ask, "L1"), [{ id: "s1", name: "To Do", kind: "not_started", color: null, done: false }, { id: "s2", name: "Done", kind: "done", color: null, done: true }]);
  assert.equal((await prioreChoices(ask, "L1")).partial, true);
  await assert.rejects(prioreStatuses(ask, "../x"));
  assert.deepEqual(editBody({ statusId: "s2" }), { project_status_id: "s2" });
  assert.equal(editBody({ statusId: "a/b" }), null);
  assert.deepEqual(editBody({ statusId: null, priority: "high" }), { project_status_id: null, priority: "high" });
  assert.deepEqual(editBody({ priority: null }), { priority: null });
  assert.equal(editBody({ priority: "huge" }), null);
});

test("a list's statuses and priorities from Priore's list (every status, in board order, also those no task uses)", async () => {
  const ask = async (p) => {
    if (p === "/api/v1/projects/L1") return { data: { id: "L1", statuses: [
      { id: "s3", name: "Planning", color: "pal:purple:base:9B5DE5", category: "not_started", is_completion_state: false, sort_order: 0 },
      { id: "s1", name: "In Progress", color: "#10b981", category: "in_progress", is_completion_state: false, sort_order: 1 },
      { id: "s2", name: "Done", color: "#22c55e", category: "done", is_completion_state: true, sort_order: 2 },
      { id: "../x", name: "Bad" }],
      priorities: [{ id: "p2", name: "Soon", color: "red", category: "high", sort_order: 1 }, { id: "p1", name: "Fire", color: "#f00", category: "urgent", sort_order: 0 }, { id: "p3", name: "Also fire", category: "urgent", sort_order: 2 }] } };
    throw Object.assign(new Error("no"), { status: 500 });
  };
  const c = await prioreChoices(ask, "L1");
  assert.equal(c.partial, false);
  assert.deepEqual(c.statuses.map((s) => [s.id, s.name, s.kind, s.color, s.done]), [["s3", "Planning", "not_started", "#9b5de5", false], ["s1", "In Progress", "in_progress", "#10b981", false], ["s2", "Done", "done", "#22c55e", true]]);
  assert.deepEqual(c.priorities, [{ value: "urgent", label: "Fire", color: "#f00" }, { value: "high", label: "Soon", color: null }]);
});

test("what a key may do: Priore's permissions, or the old read/write scopes", () => {
  assert.deepEqual(keyCan({ key: { permissions: { tasks: { access: "change", shows: { description: false }, can: { add: true, change: false, comment: true, archive: false } } } } }),
    { add: true, change: false, comment: true, archive: false, description: false });
  assert.deepEqual(keyCan({ key: { permissions: { tasks: { access: "see", shows: { description: true }, can: { add: true, change: true } } } } }),
    { add: false, change: false, comment: false, archive: false, description: true });
  assert.equal(keyCan({ key: { scopes: ["read"] } }).change, false);
  assert.equal(keyCan({ key: { scopes: ["read", "write"] } }).change, true);
  assert.equal(keyCan(null).add, true);
});

test("a task in full from Priore's task detail: names, colours, client, subtasks, comments and time in one answer", async () => {
  const asked = [];
  const ask = async (p) => {
    asked.push(p);
    if (p === "/api/v1/tasks/t1") return { data: { id: "t1", human_id: "E-3", title: "Send it", status: "Waiting", project_status_id: "s1", status_category: "not_started", project_id: "L1", project_name: "Mail",
      assignee_id: "u2", tags: ["money"], tag_list: [{ id: "g", name: "money", color: "#fff" }], client_name: "Acme", client: { id: "c", name: "Acme" },
      status_info: { id: "s1", name: "Waiting", color: "#2f2fd0", category: "not_started" }, priority: "high", priority_info: { id: "p", name: "Soon", color: "#f80", category: "high" },
      assignee: { id: "u2", name: "Casey" }, subtasks: [{ id: "k1", title: "Part", is_done: true }], parent: null,
      comments: [{ id: "m1", content: "<p>ok</p>", author: { id: "u2", name: "Casey" }, created_at: 5 }], time: { total_seconds: 3900, entries: [] } } };
    if (p === "/api/v1/me") return { data: { id: "u1", key: { permissions: { tasks: { access: "change", shows: { description: false }, can: { add: true, change: true } } } } } };
  };
  const t = await prioreTask(ask, "t1");
  assert.ok(!asked.includes("/api/v1/tasks"), "the task list isn't searched");
  assert.deepEqual([t.status, t.statusColor, t.priorityName, t.client, t.assigned, t.assignee, t.timeSpent, t.describable, t.can.change, t.can.description],
    ["Waiting", "#2f2fd0", "Soon", "Acme", "someone", "Casey", 3900, false, true, false]);
  assert.deepEqual(t.subtasks, [{ id: "k1", title: "Part", ref: null, status: null, done: true }]);
  assert.deepEqual(t.comments, [{ id: "m1", text: "ok", who: "Casey", at: 5000 }]);
});
