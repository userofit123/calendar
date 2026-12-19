import { watch } from "vue";
import { call, noServer, session } from "./server.js";
import { remind } from "./reminders.js";

// What this device is, for Settings > Devices (server/devices.js): the app or a browser, its system and version, and
// whether it shows reminders. Said to the server when the person is signed in, and again when reminders go on or off.
const ua = navigator.userAgent;
export function platformOf() {
  const p = window.calendarApp?.platform;
  if (p) return { win32: "windows", darwin: "mac", linux: "linux" }[p] ?? (window.calendarApp?.android ? "android" : "other");
  if (window.calendarApp?.android || /Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Windows/i.test(ua)) return "windows";
  if (/CrOS/i.test(ua)) return "chromeos";
  if (/Mac OS X|Macintosh/i.test(ua)) return "mac";
  if (/Linux/i.test(ua)) return "linux";
  return "other";
}
const browserOf = () => (/Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "");
export const SYSTEM = { android: "Android", ios: "iPhone or iPad", windows: "Windows", mac: "Mac", linux: "Linux", chromeos: "ChromeOS", other: "" };
const KIND = { android: "Android phone", ios: "iPhone or iPad", windows: "Windows computer", mac: "Mac", linux: "Linux computer", chromeos: "Chromebook", other: "Computer" };

export function deviceInfo() {
  const platform = platformOf(), app = window.calendarApp?.desktop ? "desktop" : window.calendarApp?.android ? "android" : null;
  const browser = app ? "" : browserOf();
  return { platform, app, browser, kind: app ? "app" : "browser",
    name: app ? KIND[platform] : browser ? `${browser} on ${SYSTEM[platform] || "this computer"}` : `A browser on ${SYSTEM[platform] || "this computer"}` };
}

async function version() {
  if (window.calendarApp?.desktop) { try { return (await window.calendarApp.version?.()) ?? ""; } catch { return ""; } }
  if (window.calendarApp?.android) { try { return (await window.Capacitor?.Plugins?.App?.getInfo?.())?.version ?? ""; } catch { return ""; } }
  return import.meta.env.VITE_APP_VERSION ?? "";
}

export async function reportDevice() {
  if (noServer() || session.status !== "in") return;
  try { await call("devices/me", { method: "POST", body: { ...deviceInfo(), version: await version(), notify: remind.on } }); } catch { /* an older server: no devices yet */ }
}
export function startDeviceReport() {
  // a browser that offers to install Calendar as an app of its own: kept for Settings > Devices (its Install button)
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.__calendarInstall = e; });
  watch(() => [session.status, remind.on], () => reportDevice(), { immediate: true });
}
