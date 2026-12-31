import { reactive } from "vue";

// Short pop-ups in the corner: "Couldn't move it", "Removed · Undo". Each goes after `life` ms
// (paused while the page is hidden, so one that came in the background is still there when you look).
// action: { label, run }. toast() returns the pop-up's id. The same words again, with nothing to press, keep the one
// that's showing, for its whole time from now.
export const notes = reactive({ toasts: [] });
const timers = new Map(); // id → { left, started, t }

function arm(id) {
  const k = timers.get(id);
  if (!k || document.hidden) return;
  clearTimeout(k.t);
  k.started = Date.now();
  k.t = setTimeout(() => dismissToast(id), k.left);
}
export function toast(title, { message, action, level = "info", life = 6000 } = {}) {
  const same = !action && notes.toasts.find((t) => !t.action && t.title === title && t.message === message && t.level === level);
  if (same) { clearTimeout(timers.get(same.id)?.t); timers.set(same.id, { left: life, started: 0, t: 0 }); arm(same.id); return same.id; }
  const n = { id: "t-" + crypto.randomUUID(), title, message, action, level, at: Date.now() };
  notes.toasts = [...notes.toasts, n].slice(-5);
  timers.set(n.id, { left: life, started: 0, t: 0 });
  arm(n.id);
  return n.id;
}
export function dismissToast(id) {
  clearTimeout(timers.get(id)?.t);
  timers.delete(id);
  notes.toasts = notes.toasts.filter((t) => t.id !== id);
}
document.addEventListener("visibilitychange", () => {
  for (const [id, k] of timers) {
    if (document.hidden) { clearTimeout(k.t); if (k.started) k.left = Math.max(1500, k.left - (Date.now() - k.started)); k.started = 0; }
    else arm(id);
  }
});
