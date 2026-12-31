// What this device keeps of a choice (localStorage), where being refused or full must not stop anything: reading gives what
// was kept, else `or`; keeping null or "" takes it away. What has to be sure it was kept (the sign-in's key, the
// accounts, the saved copy of the events) writes by itself, so that it hears of it.
export function kept(key, or = "") {
  try { return localStorage.getItem(key) ?? or; } catch { return or; }
}
export function keptJson(key, or = null) {
  try { return JSON.parse(localStorage.getItem(key)) ?? or; } catch { return or; }
}
export function keep(key, value) {
  try { if (value == null || value === "") localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {}
}
