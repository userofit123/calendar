import { ref } from "vue";

// The time now, for what "today" is (R: with the app left open over midnight it still showed yesterday as today, and
// Refresh didn't change it; only closing the app did). It moves on every minute, at the day's turn itself, and
// whenever the app comes back: woken from sleep, its window focused or shown again, back online. Refresh moves it too.
export const clockNow = ref(Date.now());
export function tick() { clockNow.value = Date.now(); }
setInterval(tick, 60_000);
// right at midnight (a timer can wake late after sleep: the other ways cover that)
(function atMidnight() {
  const d = new Date(); d.setHours(24, 0, 0, 50);
  setTimeout(() => { tick(); atMidnight(); }, Math.max(1000, d.getTime() - Date.now()));
})();
if (typeof addEventListener === "function") {
  for (const e of ["focus", "pageshow", "online"]) addEventListener(e, tick);
  document.addEventListener?.("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
}
