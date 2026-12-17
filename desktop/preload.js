const { contextBridge, ipcRenderer } = require("electron");

// What the page can ask the desktop app (window.calendarApp), only in the app's own page (a file). Nothing else from
// Electron is reachable.
if (window === window.top && location.protocol === "file:") contextBridge.exposeInMainWorld("calendarApp", {
  desktop: true,
  platform: process.platform,
  // The local account's server on this computer: { url, token }, or null (src/core/accounts.js).
  local: ipcRenderer.sendSync("local-server"),
  // A new key for the local account when its key stopped working: { url, token }, or null.
  localSignIn: () => ipcRenderer.invoke("local-signin"),
  // "dark", "light" or "system": the title bar follows the app's look.
  theme: (t) => ipcRenderer.send("theme", t),
  autostart: (on) => ipcRenderer.invoke("autostart", on),
  version: () => ipcRenderer.invoke("version"),
  // A reminder as the system's own notification: { id, title, body }. Pressed, the window comes forward.
  notify: (n) => ipcRenderer.send("notify", n),
  // Closing the window leaves the app running by the clock (true/false); with nothing, whether it does.
  keepRunning: (on) => ipcRenderer.invoke("keep-running", on),
  on: (what, cb) => {
    if (!["open-failed"].includes(what)) return;
    ipcRenderer.on(what, (_e, data) => cb(data));
  },
});
