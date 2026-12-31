// Reminders while Calendar is closed: the server sends them by Web Push (server/reminders.js), and this shows them.
// Every kind the server sends: a reminder, the day's summary and the test.
// Loaded into the app's service worker (vite.config.js, workbox importScripts).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* not ours */ }
  if (!["reminder", "summary", "test"].includes(d.kind)) return;
  const title = String(d.title || "Calendar").slice(0, 200), body = String(d.body || "").slice(0, 300);
  // the same tag as the page's own (src/core/reminders.js), so one reminder never shows twice
  e.waitUntil(self.registration.showNotification(title, { body, tag: "reminder-" + String(d.id || "x").slice(0, 60), icon: "icon-192.png", badge: "icon-192.png",
    timestamp: Number(d.start) || Date.now(), data: { start: Number(d.start) || null } }));
});
// Pressed: Calendar comes forward (an open window, or a new one).
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) return open.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
