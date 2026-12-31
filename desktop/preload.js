const { contextBridge, ipcRenderer } = require("electron");

// The calendars kept on this computer (the app's own server, local-server.js). While the page is open its server can come
// back at another address: it is put where the page reads it (src/core/server.js), and "online" makes the page ask again
// at once. A page that asks where to keep calendars offers this computer only when it was there from the start, so that
// one is loaded again (src/core/accounts.js).
const local = ipcRenderer.sendSync("local-server");
let address = local?.url ?? null; // where it is now
if (window === window.top && location.protocol === "file:") {
  const held = () => { try { const a = JSON.parse(localStorage.getItem("calendar:accounts")); return { open: a.list.find((x) => x.id === a.active)?.kind === "local", chosen: a.chosen }; } catch { return {}; } };
  const failed = () => { if (held().open) ipcRenderer.send("local-trouble"); };
  ipcRenderer.on("local-server", (_e, now) => {
    address = now.url;
    const { open, chosen } = held();
    if (!open) return;
    if (!local && !chosen) return location.reload();
    localStorage.setItem("calendar:server", now.url);
    localStorage.setItem("calendar:token", now.token);
    dispatchEvent(new Event("online"));
  });
  ipcRenderer.on("local-failed", failed);
  addEventListener("DOMContentLoaded", failed); // (nothing is asked while it runs: main.js askFailed)
}

// What the page can ask the desktop app (window.calendarApp), only in the app's own page (a file). Nothing else from
// Electron is reachable.
if (window === window.top && location.protocol === "file:") contextBridge.exposeInMainWorld("calendarApp", {
  desktop: true,
  platform: process.platform,
  // The window has no system title bar (desktop/main.js): the page draws its window buttons. win("minimize" |
  // "maximize" (or restore) | "close"); winState() is { max, focused }, and on("win-state") tells each change.
  frameless: true,
  win: (a) => ipcRenderer.send("win", a),
  winState: () => ipcRenderer.sendSync("win-state"),
  // What Calendar was opened with (an .ics file's text, a webcal:// link): what waited, then on("incoming").
  takeIncoming: () => ipcRenderer.sendSync("incoming-take"),
  // The local account's server on this computer: { url, token }, or null (src/core/accounts.js).
  local,
  // Its address now: it changes when the server came back on another port.
  localUrl: () => address,
  // A new key for the local account when its key stopped working: { url, token }, or null.
  localSignIn: () => ipcRenderer.invoke("local-signin"),
  // "dark", "light" or "system": the title bar follows the app's look.
  theme: (t) => ipcRenderer.send("theme", t),
  autostart: (on) => ipcRenderer.invoke("autostart", on),
  version: () => ipcRenderer.invoke("version"),
  // the computer's place from the system's location service, or the internet connection's town: { lat, lon, approx? } or { error }
  where: () => ipcRenderer.invoke("where"),
  // A reminder as the system's own notification: { id, title, body }. Pressed, the window comes forward.
  notify: (n) => ipcRenderer.send("notify", n),
  // Closing the window leaves the app running by the clock (true/false); with nothing, whether it does.
  keepRunning: (on) => ipcRenderer.invoke("keep-running", on),
  // Updates from the project's releases (not on the Mac): download the newer version (resolves with it, or null when
  // there's none), then install it, which restarts the app. Progress comes as on("update-progress", 0-1, or -1).
  update: ipcRenderer.sendSync("update-can") ? {
    download: () => ipcRenderer.invoke("update-download"),
    install: () => ipcRenderer.invoke("update-install"),
  } : null,
  // The icon by the clock: its menu shows the update's state (src/core/tray.js) and its choices come as on("tray",
  // { a, v }).
  trayState: (s) => ipcRenderer.send("tray-state", s),
  on: (what, cb) => {
    if (!["open-failed", "update-progress", "win-state", "incoming", "tray", "update-found"].includes(what)) return;
    ipcRenderer.on(what, (_e, data) => cb(data));
  },
});
