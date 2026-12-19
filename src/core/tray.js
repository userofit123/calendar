import { watch } from "vue";
import { update, self, auto, setAuto, lookForUpdate, getUpdate, installUpdate, openRelease, appBehind } from "./update.js";

// The installed desktop app's icon by the clock (desktop/main.js): its menu shows where the update stands and the
// update switches, and its choices come back here. open("" | "about") opens Settings; newEvent() starts one.
export function startTray({ open, newEvent }) {
  const app = window.calendarApp;
  if (!app?.trayState) return;
  watch(() => ({
    version: update.app, latest: update.latest, behind: appBehind(), busy: update.busy || self.state === "checking",
    can: self.can, state: self.state, next: self.version,
    pct: self.pct < 0 ? -1 : Math.floor(self.pct * 20) / 20, // every 5%: the menu is built again each time
    auto: { check: auto.check, download: auto.download },
  }), (s) => app.trayState(s), { immediate: true, deep: true });
  app.on("tray", ({ a, v } = {}) => {
    if (a === "check") lookForUpdate(true);
    else if (a === "download") getUpdate();
    else if (a === "install") installUpdate();
    else if (a === "get") openRelease();
    else if (a === "auto-check") setAuto("check", v);
    else if (a === "auto-download") setAuto("download", v);
    else if (a === "settings") open("");
    else if (a === "about") open("about");
    else if (a === "new") newEvent();
    else if (a === "week") dispatchEvent(new Event("calendar:week-review"));
  });
}
