import { reactive, watch } from "vue";
import { toast } from "../stores/notes.js";
import { theme, isDark } from "./theme.js";
import { goBack } from "./back.js";
import { receive } from "./incoming.js";

// When Calendar runs as the desktop app (desktop/), window.calendarApp handles starting with the computer, the window's
// light or dark title bar, and links that open in the browser. null in a browser.
export const desktopApp = typeof window !== "undefined" && window.calendarApp?.desktop ? window.calendarApp : null;
export const desk = reactive({ autostart: false, keepRunning: false, version: "" });

export function startDesktopApp() {
  if (!desktopApp) return;
  // no system title bar: the top bar is the window's (calendar.css and app.css: html.frameless)
  if (desktopApp.frameless) document.documentElement.classList.add("frameless");
  // opened with an event or a calendar (desktop/main.js): what waited, then as they come
  desktopApp.on?.("incoming", receive);
  for (const x of desktopApp.takeIncoming?.() ?? []) receive(x);
  // The window's title bar in the app's light or dark. "Like the device" stays "system".
  watch(() => (theme.mode === "auto" ? "system" : isDark() ? "dark" : "light"), (t) => desktopApp.theme?.(t), { immediate: true });
  // A link that no browser took (desktop/main.js): its address is on the clipboard.
  desktopApp.on?.("open-failed", () => toast("Couldn't open your browser", { message: "The address is copied, so you can paste it into your browser.", level: "warn" }));
  desktopApp.autostart?.().then((on) => (desk.autostart = on));
  desktopApp.version?.().then((v) => (desk.version = v));
  desktopApp.keepRunning?.().then((on) => (desk.keepRunning = on));
  // The app's window has no browser around it, so the mouse's back button and Alt+Left go back here, like in a browser.
  addEventListener("mouseup", (e) => { if (e.button === 3) { e.preventDefault(); goBack(); } });
  addEventListener("keydown", (e) => { if (e.altKey && e.key === "ArrowLeft" && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); goBack(); } });
}

export async function setAutostart(on) { desk.autostart = await desktopApp.autostart(on); }
// Closing the window leaves Calendar running (an icon by the clock), so reminders still show.
export async function setKeepRunning(on) { desk.keepRunning = await desktopApp.keepRunning(on); }
