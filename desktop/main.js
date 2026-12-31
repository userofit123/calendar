// The desktop app (Linux, Windows, Mac): the calendar in a window of its own. It can keep its calendars on this computer
// (its own server, local-server.js) or connect to a Calendar server elsewhere; the page decides (src/core/accounts.js).
const { app, BrowserWindow, ipcMain, nativeTheme, shell, clipboard, Menu, screen, Notification, Tray, nativeImage, globalShortcut, utilityProcess, dialog } = require("electron");
const QUICK_KEY = "CommandOrControl+Alt+N"; // Quick add from anywhere (below)
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const { localServer } = require("./local-server.js");
const linuxInstall = require("./linux-install.js");
const writeWhole = require("./write-whole.js");
const handOver = require("./hand-over.js");
const { where } = require("./where.js");

const NAME = "Calendar";
app.setName(NAME);
if (process.platform === "win32") app.setAppUserModelId("app.calendar.desktop");
// One copy at a time: opening it again brings the open window forward.
const first = app.requestSingleInstanceLock();
if (!first) app.quit();

let win = null;
const startHidden = process.argv.includes("--hidden");

// Opened with an event or a calendar (the system's "open with", an "Add to calendar" download, a webcal:// link):
// an .ics file is read here (a megabyte at most) and its text goes to the page; a webcal:// or calendar:// address
// goes as it is (src/core/incoming.js). They wait until the page asks for them, then come as they arrive.
const waiting = [];
function incomingOf(args) {
  const out = [];
  for (const a of args) {
    if (typeof a !== "string" || a.startsWith("--")) continue;
    if (/^(webcals?|calendar):\/\//i.test(a)) out.push(a.slice(0, 4000));
    else if (/\.ics$/i.test(a) || a.startsWith("file://")) {
      try {
        const f = a.startsWith("file://") ? require("url").fileURLToPath(a) : path.resolve(a);
        if (fs.statSync(f).size <= 1_000_000) out.push({ ics: fs.readFileSync(f, "utf8") });
      } catch { /* not a file we can read */ }
    }
  }
  return out;
}
function deliver(items) {
  if (!items.length) return;
  if (!app.isReady()) return void waiting.push(...items); // (the page asks for them once it's there)
  if (win && !win.isDestroyed() && pageReady) for (const x of items) win.webContents.send("incoming", x);
  else waiting.push(...items);
  showWindow();
}
let pageReady = false;
let lastReload = 0; // when the page was last opened again after a crash (createWindow)
// the system's own way on the Mac: a file or an address opened with the app (before it's ready too)
app.on("open-file", (e, f) => { e.preventDefault(); deliver(incomingOf([f])); });
app.on("open-url", (e, u) => { e.preventDefault(); deliver(incomingOf([u])); });
waiting.push(...incomingOf(process.argv.slice(app.isPackaged ? 1 : 2)));
const INDEX = app.isPackaged ? path.join(process.resourcesPath, "web", "index.html") : path.join(__dirname, "..", "dist", "index.html");
const appIndex = require("url").pathToFileURL(INDEX).href;

// The calendars kept on this computer: the app's own server (local-server.js). The page hears when it is back
// (preload.js), and the person when it stays stopped.
const local = localServer({
  dir: path.join(app.getPath("userData"), "local"),
  base: app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, ".."),
  web: path.dirname(INDEX),
  fork: (file, env) => utilityProcess.fork(path.join(__dirname, "server-process.js"), [file], { serviceName: "Calendar server", stdio: "pipe", env }),
  onUp: (now) => { if (win && !win.isDestroyed()) win.webContents.send("local-server", now); },
  onFailed: () => tellFailed(),
});
// The page answers with "local-trouble" when the calendars on this computer are the ones it shows: someone who only
// uses a server elsewhere isn't asked about it.
function tellFailed() { if (local.trouble() && win && !win.isDestroyed()) win.webContents.send("local-failed"); }
let asking = false, failNotice = null; // (held here: see updateNotice)
async function askFailed() {
  const why = local.trouble();
  if (!why || asking || !win || win.isDestroyed()) return;
  const title = "Calendar can't open the calendars on this computer";
  if (!win.isVisible() || win.isMinimized()) { // out of sight: asked once the window is open (createWindow)
    if (failNotice || !Notification.isSupported()) return;
    failNotice = new Notification({ title, body: "Open Calendar to try again.", icon: path.join(__dirname, "icon.png") });
    failNotice.on("click", showWindow);
    failNotice.show();
    return;
  }
  asking = true;
  try {
    const { response } = await dialog.showMessageBox(win, { type: "warning", title: NAME, message: title, detail: why, buttons: ["Try again", "Show the log", "Not now"], defaultId: 0, cancelId: 2, noLink: true });
    if (response === 1) shell.showItemInFolder(local.log);
    if (response === 0) { failNotice = null; local.again(); }
  } finally { asking = false; }
}

// Where the window was, so it opens there again.
const BOUNDS = () => path.join(app.getPath("userData"), "window.json");
function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(BOUNDS(), "utf8"));
    const on = screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width && b.x + b.width > d.workArea.x && b.y < d.workArea.y + d.workArea.height && b.y + b.height > d.workArea.y);
    return on ? b : { width: b.width, height: b.height, maximized: b.maximized };
  } catch { return { width: 1200, height: 800 }; }
}
function keepBounds() {
  if (!win || win.isDestroyed()) return;
  try { writeWhole(BOUNDS(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
}

// Links to other sites open in the system's browser, never inside the app. When nothing takes the address, it is copied
// and the page says so.
async function openOutside(url) {
  if (!/^(https?|mailto):/i.test(url)) return;
  try { return await shell.openExternal(url); } catch { /* the ways below */ }
  if (process.platform === "linux") {
    for (const [cmd, ...args] of [["xdg-open", url], ["gio", "open", url]]) {
      const opened = await new Promise((done) => {
        const p = spawn(cmd, args, { detached: true, stdio: "ignore" });
        p.on("error", () => done(false));
        p.on("exit", (code) => done(code === 0));
      });
      if (opened) return;
    }
  }
  clipboard.writeText(url);
  if (win && !win.isDestroyed()) win.webContents.send("open-failed", url);
}

function createWindow() {
  const b = savedBounds();
  win = new BrowserWindow({
    ...b, minWidth: 380, minHeight: 500, show: false, title: NAME,
    icon: path.join(__dirname, "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#111218" : "#faf7ff",
    autoHideMenuBar: true,
    // No system title bar: the app's own top bar is the window's bar (dragged to move it, its window buttons at the
    // end, src/components/app/WindowButtons.vue), like the other apps it sits beside.
    frame: false,
    // backgroundThrottling off: a hidden window's timers still fire on time (the reminders are set in the page)
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: false },
  });
  if (b.maximized) win.maximize();
  // started with the computer: out of the way (only by the clock when it keeps running there)
  win.once("ready-to-show", () => { if (!startHidden) win.show(); else if (!tray) win.minimize(); });
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  // The page never leaves the app's own file: anything else opens in the browser.
  win.webContents.on("will-navigate", (e, url) => { if (url.split(/[?#]/)[0] !== appIndex) { e.preventDefault(); openOutside(url); } });
  for (const ev of ["resize", "move", "maximize", "unmaximize"]) win.on(ev, keepBounds);
  // the page's window buttons show maximise or restore, and dim with the window
  const tell = () => { if (win && !win.isDestroyed()) win.webContents.send("win-state", { max: win.isMaximized() || win.isFullScreen(), focused: win.isFocused() }); };
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "focus", "blur"]) win.on(ev, tell);
  // Kept running: closing the window only hides it (Quit is in the icon's menu by the clock).
  win.on("close", (e) => { if (settings().keepRunning && tray && !quitting) { e.preventDefault(); win.hide(); } });
  win.on("closed", () => { win = null; pageReady = false; });
  for (const ev of ["show", "restore"]) win.on(ev, tellFailed);
  // a page that is loading (again) isn't ready for what Calendar is opened with: it waits until the page asks
  win.webContents.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) pageReady = false; });
  // The page's own process ended (a crash, no memory left): it is opened again, once in 10 seconds at most.
  win.webContents.on("render-process-gone", (_e, d) => {
    if (d.reason === "clean-exit" || quitting) return;
    pageReady = false;
    const wait = Math.max(0, lastReload + 10_000 - Date.now());
    lastReload = Date.now() + wait;
    setTimeout(() => { if (win && !win.isDestroyed() && !quitting) win.webContents.reload(); }, wait);
  });
  win.loadFile(INDEX);
}

// Start with the computer. Windows and Mac: the system's login items. Linux: a file in ~/.config/autostart.
const linuxAutostart = path.join(os.homedir(), ".config", "autostart", "calendar.desktop");
function getAutostart() {
  if (process.platform === "linux") return fs.existsSync(linuxAutostart);
  return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
}
function setAutostart(on) {
  if (process.platform === "linux") {
    if (!on) { fs.rmSync(linuxAutostart, { force: true }); return getAutostart(); }
    const exec = process.env.APPIMAGE ?? process.execPath;
    fs.mkdirSync(path.dirname(linuxAutostart), { recursive: true });
    fs.writeFileSync(linuxAutostart, `[Desktop Entry]\nType=Application\nName=${NAME}\nExec="${exec}" --hidden\nIcon=calendar\nX-GNOME-Autostart-enabled=true\n`);
  } else app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
  return getAutostart();
}

// This app's own settings on this computer (settings.json): keepRunning.
const SETTINGS = () => path.join(app.getPath("userData"), "settings.json");
function settings() { try { return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) ?? {}; } catch { return {}; } }
function saveSettings(s) { try { writeWhole(SETTINGS(), JSON.stringify({ ...settings(), ...s })); } catch {} }
let quitting = false;
app.on("before-quit", () => { quitting = true; });

// Kept running: an icon by the clock (the tray). Its menu opens the app, a new event or Settings, handles updates
// (the page tells their state: "tray-state") and quits.
let tray = null;
function showWindow() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
// { version, latest, behind, busy, can, state, next, pct, auto: { check, download } } from src/core/tray.js
let trayInfo = {};
// A menu choice for the page; open (a new event, Settings) brings the window forward first.
function toPage(a, v, open = false) {
  if (open || !win) showWindow();
  const send = () => win?.webContents.send("tray", { a, v });
  if (win?.webContents.isLoading()) win.webContents.once("did-finish-load", send); else send();
}
function trayMenu() {
  const u = trayInfo, auto = u.auto ?? {};
  const pct = u.pct >= 0 ? ` ${Math.round(u.pct * 100)}%` : "…";
  const upd = u.state === "ready" ? { label: `Install ${u.next || "the update"} and restart`, click: () => toPage("install") }
    : u.state === "downloading" ? { label: `Downloading ${u.next || "the update"}${pct}`, enabled: false }
    : u.busy ? { label: "Checking for updates…", enabled: false }
    : u.state === "failed" ? { label: "The download failed: try again", click: () => toPage("download") }
    : u.behind && u.can ? { label: `Download ${u.latest}`, click: () => toPage("download") }
    : u.behind ? { label: `Get ${u.latest} from its page`, click: () => toPage("get") }
    : { label: "Check for updates", click: () => toPage("check") };
  return [
    { label: `Open ${NAME}`, click: showWindow },
    { label: "New event", accelerator: QUICK_KEY, registerAccelerator: false, click: () => toPage("new", null, true) },
    { label: "Your week ahead", click: () => toPage("week", null, true) },
    { label: "Settings", click: () => toPage("settings", null, true) },
    { type: "separator" },
    { label: `${NAME} ${u.version || app.getVersion()}${u.latest && !u.behind && !u.state ? " (up to date)" : ""}`, enabled: false },
    upd,
    { label: "Auto check for updates", type: "checkbox", checked: auto.check !== false, click: (m) => toPage("auto-check", m.checked) },
    ...(u.can ? [{ label: "Auto download updates", type: "checkbox", checked: auto.download !== false, click: (m) => toPage("auto-download", m.checked) }] : []),
    { label: "Update settings…", click: () => toPage("about", null, true) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } },
  ];
}
const setTrayMenu = () => tray?.setContextMenu(Menu.buildFromTemplate(trayMenu()));
ipcMain.on("tray-state", (e, s) => { if (!fromApp(e) || !s || typeof s !== "object") return; trayInfo = s; setTrayMenu(); });
function setTray(on) {
  if (!on) { tray?.destroy(); tray = null; return; }
  if (tray) return;
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.png")).resize({ width: 18, height: 18 }));
    tray.setToolTip(NAME);
    setTrayMenu();
    tray.on("click", showWindow);
  } catch { tray = null; } // a desktop with no tray: the window then closes as usual (keepRunning needs somewhere to come back from)
}

// A reminder, as the system's own notification. The ones still on screen are kept, so pressing one works.
const shown = new Map();
function notify(n) {
  if (!Notification.isSupported()) return;
  const title = String(n?.title ?? NAME).slice(0, 200), body = String(n?.body ?? "").slice(0, 300), id = String(n?.id ?? "").slice(0, 60);
  shown.get(id)?.close();
  const x = new Notification({ title, body, icon: path.join(__dirname, "icon.png") });
  x.on("click", () => { showWindow(); shown.delete(id); });
  x.on("close", () => shown.delete(id));
  shown.set(id, x);
  x.show();
}

// Only the app's own page may ask these.
const fromApp = (e) => e.senderFrame?.url?.split(/[?#]/)[0] === appIndex;
// the app's own window buttons (frame: false above)
ipcMain.on("win", (e, a) => {
  const w = fromApp(e) ? BrowserWindow.fromWebContents(e.sender) : null;
  if (!w) return;
  if (a === "minimize") w.minimize();
  else if (a === "maximize") { if (w.isFullScreen()) w.setFullScreen(false); else if (w.isMaximized()) w.unmaximize(); else w.maximize(); }
  else if (a === "close") w.close();
});
ipcMain.on("win-state", (e) => { const w = fromApp(e) ? BrowserWindow.fromWebContents(e.sender) : null; e.returnValue = w ? { max: w.isMaximized() || w.isFullScreen(), focused: w.isFocused() } : null; });
// the page is ready for what Calendar was opened with: what waited, then each as it comes
ipcMain.on("incoming-take", (e) => { if (!fromApp(e)) return (e.returnValue = []); pageReady = true; e.returnValue = waiting.splice(0); });
ipcMain.on("local-server", (e) => { e.returnValue = fromApp(e) ? local.now() : null; });
ipcMain.on("local-trouble", (e) => { if (fromApp(e)) askFailed(); });
ipcMain.handle("local-signin", async (e) => { if (!fromApp(e)) return null; try { return await local.signIn(); } catch { return null; } });
ipcMain.on("theme", (e, t) => { if (fromApp(e) && ["dark", "light", "system"].includes(t)) nativeTheme.themeSource = t; });
ipcMain.handle("autostart", (e, on) => (!fromApp(e) ? false : on === undefined ? getAutostart() : setAutostart(!!on)));
ipcMain.handle("version", () => app.getVersion());
// the computer's place, when the page's own geolocation failed (desktop/where.js)
ipcMain.handle("where", (e) => (fromApp(e) ? where() : null));
ipcMain.on("notify", (e, n) => { if (fromApp(e)) notify(n); });
ipcMain.handle("keep-running", (e, on) => {
  if (!fromApp(e)) return false;
  if (on !== undefined) { saveSettings({ keepRunning: !!on }); setTray(!!on); }
  return !!settings().keepRunning;
});

// ----- updates from the project's GitHub releases (electron-updater) -----
// The page decides when (src/core/appUpdate.js): it asks for the download once a newer version is out, and the
// person's "Restart to update" installs it. Never on its own at quit: on Linux's deb and rpm the system asks for the
// password then, which nobody expects on closing an app. The Mac app isn't signed, so it can't replace itself there:
// the page offers the release page instead.
const canUpdate = app.isPackaged && process.platform !== "darwin";
let updater = null;
function getUpdater() {
  if (!canUpdate) return null;
  if (!updater) {
    ({ autoUpdater: updater } = require("electron-updater"));
    updater.autoDownload = false;
    updater.logger = { info: (m) => updateLog(m), warn: (m) => updateLog(`warn: ${m}`), error: (m) => updateLog(`error: ${m}`), debug: () => {} };
    updater.autoInstallOnAppQuit = false;
    updater.on("download-progress", (p) => {
      win?.setProgressBar(p.total > 0 ? p.percent / 100 : -1);
      win?.webContents.send("update-progress", p.total > 0 ? p.percent / 100 : -1);
    });
  }
  return updater;
}
// What the updater did, kept in update.log beside the app's settings (the last 200 lines), to see why an update failed.
function updateLog(line) {
  try {
    const f = path.join(app.getPath("userData"), "update.log");
    const old = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").slice(-199) : [];
    fs.writeFileSync(f, [...old, `${new Date().toISOString()} ${String(line).slice(0, 500)}`].join("\n"));
  } catch {}
}
// held here: a notification that is garbage-collected loses its click
let updateNotice = null;
function updateReady(version) {
  win?.setProgressBar(-1);
  // only when the window is out of sight (closed to the icon, or minimised): open, its update bar says it
  if (!Notification.isSupported() || (win && win.isVisible() && !win.isMinimized())) return;
  updateNotice = new Notification({ title: `${NAME} ${version} is ready`, body: "Open Calendar and choose Restart to update.", icon: path.join(__dirname, "icon.png") });
  updateNotice.on("click", showWindow);
  updateNotice.show();
}
// Starts Calendar again once this copy has gone. On Linux not with app.relaunch(): it starts the app with no_new_privs,
// and the next update's password prompt then refuses (linux-install.js: noNewPrivs).
function startAnew(argv) {
  if (process.platform !== "linux") return app.relaunch({ args: argv });
  const [prog, args] = linuxInstall.relaunchCmd({ exe: process.env.APPIMAGE ?? process.execPath, args: argv, pid: process.pid });
  updateLog(`starting Calendar again: ${prog} ${args.join(" ")}`);
  try { spawn(prog, args, { detached: true, stdio: "ignore" }).unref(); } catch (err) { updateLog(`couldn't start it again: ${err?.message ?? err}`); }
}
ipcMain.on("update-can", (e) => { e.returnValue = fromApp(e) && canUpdate; });
ipcMain.handle("update-download", async (e) => {
  const u = fromApp(e) ? getUpdater() : null;
  if (!u) return null;
  try {
    const r = await u.checkForUpdates();
    const v = r?.updateInfo?.version ?? null;
    if (!v || !r.isUpdateAvailable) return null;
    win?.webContents.send("update-found", v); // the page says "Downloading" only now
    await u.downloadUpdate();
    updateReady(v);
    return v;
  } catch (err) { win?.setProgressBar(-1); throw new Error(String(err?.message ?? err).slice(0, 200)); }
});
// "Restart to update": one press installs it and starts the new version. The old one lets go of everything that
// could hold it (the one-window lock, so the new one isn't turned away as a second copy; the icon by the clock) and,
// once the installer has run, leaves for sure. If the install can't run (the system's password prompt was closed, the
// file is gone), it says why and stays as it was.
let installing = null; // (pressed twice, in the page and the icon's menu: one install)
ipcMain.handle("update-install", (e) => {
  const u = fromApp(e) ? getUpdater() : null;
  if (!u) return { ok: false, error: "This copy of Calendar can't update itself." };
  return (installing ??= installUpdate(u).finally(() => { installing = null; }));
});
async function installUpdate(u) {
  // Linux .rpm or .deb: installed here, like the person's other apps (R): the system's password prompt, the package
  // manager, then the new version starts. A closed prompt changes nothing (the update stays ready); only a real failure
  // hands the file to the system's software installer, saying why.
  const pkg = process.platform === "linux" ? u.downloadedUpdateHelper?.file : null;
  if (pkg && /\.(rpm|deb)$/i.test(pkg)) {
    local.hold(true);
    const r = await linuxInstall.install(pkg, { log: updateLog });
    if (!r.ok) local.hold(false);
    if (r.ok) {
      updateLog("installed, starting the new version");
      quitting = true;
      setTray(false);
      await handOver({ app, local, install: () => startAnew(process.argv.slice(1)) });
      setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.exit(0); }, 100);
      return { ok: true };
    }
    if (r.cancelled) { updateLog("install cancelled at the password prompt"); return { ok: false, cancelled: true }; }
    if (r.restart) { updateLog(`install refused: ${r.error}`); return { ok: false, error: r.error }; }
    updateLog(`install failed: ${r.error}`);
    const opened = fs.existsSync(pkg) ? await shell.openPath(pkg).catch((err) => String(err?.message ?? err)) : "gone";
    if (!opened) { updateLog(`handed to the software installer: ${pkg}`); return { ok: false, handed: true, error: r.error }; }
    return { ok: false, error: r.error };
  }
  quitting = true;
  const hadTray = !!tray;
  setTray(false);
  const r = await handOver({ app, local, install: () => {
    let failed = null;
    const onError = (err) => { failed = err; };
    u.on("error", onError);
    try { u.quitAndInstall(false, true); } finally { u.removeListener("error", onError); }
    if (failed || !u.quitAndInstallCalled) throw failed ?? new Error("The installer didn't start.");
  } });
  if (!r.ok) {
    const error = String(r.error?.message ?? r.error).replace(/^Error: /, "").slice(0, 200);
    updateLog(`install failed: ${error}${r.taken ? " (Calendar was opened again meanwhile: this copy quits)" : ""}`);
    if (r.taken) app.quit();
    else { quitting = false; if (hadTray) setTray(true); }
    return { ok: false, error };
  }
  updateLog("installing, restarting");
  // the updater quits the app itself; whatever might still hold it, it goes now
  setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.destroy(); app.exit(0); }, 1500);
  return { ok: true };
}

// opened again while it runs (Linux, Windows): its arguments are what it was opened with
app.on("second-instance", (_e, argv) => { if (leaving) { again = argv.slice(1); return; } const items = incomingOf(argv.slice(1)); if (items.length) deliver(items); else showWindow(); });
app.on("activate", () => { if (!win) createWindow(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin" && !(settings().keepRunning && tray)) app.quit(); });
// Quitting: the windows are closed, then the local server finishes what it is saving (9 seconds at most) and the app ends.
// Opened again meanwhile: it starts anew once this one has gone.
let leaving = false, left = false, again = null;
app.on("will-quit", (e) => {
  try { globalShortcut.unregisterAll(); } catch {}
  if (left) return;
  e.preventDefault();
  if (leaving) return;
  leaving = true;
  local.stop().finally(() => {
    left = true;
    if (again) startAnew(again);
    setImmediate(() => app.quit()); // (not from inside this same event, when nothing had to stop: Electron ignores it there)
  });
});

app.whenReady().then(async () => {
  if (!first) return; // (a second copy, on its way out: it must not start a second server on the same calendars)
  // The event map's tiles (EventMap.vue, core/places.js): OpenStreetMap turns away tile requests that say where they
  // come from by nothing (this app's page is a file, so it sends no Referer). They name the app's home page.
  require("electron").session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["https://tile.openstreetmap.org/*"] }, (d, cb) => {
    d.requestHeaders.Referer = "https://github.com/userofit123/calendar";
    cb({ requestHeaders: d.requestHeaders });
  });
  if (process.platform !== "darwin") Menu.setApplicationMenu(null);
  // Quick add from anywhere: Ctrl+Alt+N (Command+Option+N on a Mac) brings Calendar up on a new event, its Quick add
  // ready to type in. (If another app holds that key, the icon menu's New event still does it.)
  try { if (!globalShortcut.register(QUICK_KEY, () => toPage("new", null, true))) console.error(`${NAME}: ${QUICK_KEY} is taken by another app`); }
  catch (e) { console.error(`${NAME}: no ${QUICK_KEY}: ${e.message}`); }
  // The local server first, so the page finds it ready. When it isn't, it is tried again while the window is open.
  await local.start();
  setTray(!!settings().keepRunning);
  createWindow();
});
