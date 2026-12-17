import { reactive } from "vue";
import { call, noServer } from "./server.js";
import { desk } from "./desktopApp.js";
import { toast } from "../stores/notes.js";

// Is there a newer Calendar? The server reads the newest release on GitHub (server/release.js); this compares it with
// this app (the desktop or Android app's own version) and with the server itself. Settings → This device shows it,
// and the desktop and Android apps say so once per new version.
export const update = reactive({ app: import.meta.env.VITE_APP_VERSION ?? "", server: "", latest: "", url: "", error: null, token: false, canSetToken: false, busy: false });
const isApp = () => !!(window.calendarApp?.desktop || window.calendarApp?.android);
export function newer(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
export const appBehind = () => isApp() && !!update.latest && newer(update.latest, update.app);
export const serverBehind = () => !!update.latest && !!update.server && newer(update.latest, update.server);
// The release page opens in the browser (the apps send links there).
export const openRelease = () => { if (!update.url) return; if (window.calendarApp?.openLink) window.calendarApp.openLink(update.url); else window.open(update.url, "_blank", "noopener"); };

async function appVersion() {
  if (window.calendarApp?.desktop) return desk.version || (await window.calendarApp.version?.()) || update.app;
  if (window.calendarApp?.android) { try { return (await window.Capacitor?.Plugins?.App?.getInfo?.())?.version || update.app; } catch { return update.app; } }
  return update.app;
}

export async function checkUpdate(again = false) {
  if (noServer()) return;
  update.busy = true;
  try {
    update.app = await appVersion();
    Object.assign(update, await call(`app/release${again ? "?again=1" : ""}`));
  } catch {} finally { update.busy = false; }
}
export async function setReleaseToken(token) {
  const r = await call("app/release-token", { method: "PUT", body: { token } });
  await checkUpdate();
  return r;
}

// The apps: a word once for each new version, a little after start.
const SEEN = "calendar:update-told";
export function startUpdateCheck() {
  if (!isApp()) return;
  setTimeout(async () => {
    await checkUpdate();
    if (appBehind() && localStorage.getItem(SEEN) !== update.latest) {
      localStorage.setItem(SEEN, update.latest);
      toast(`Calendar ${update.latest} is out`, { message: `You have ${update.app}.`, action: { label: "Get it", run: openRelease }, life: 15000 });
    }
  }, 8000);
}
