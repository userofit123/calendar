import { onMounted, onUnmounted, reactive } from "vue";
import { apiWithKey, noServer } from "./server.js";

// Live updates from the server: a calendar changed on another device (or by another app) is told to every open page
// of that person at once ("calendar"), and the views ask again. The connection comes back by itself after a drop.
export const live = reactive({ on: false });
let source = null, at = null, retry = 0, wanted = false;
export function startLive() {
  wanted = true;
  if (noServer() || (source && source.readyState !== EventSource.CLOSED)) return;
  source = new EventSource((at = apiWithKey("events")));
  source.addEventListener("hello", () => { live.on = true; retry = 0; });
  source.addEventListener("calendar", () => tellChanged("calendar"));
  source.addEventListener("priore", () => tellChanged("priore"));
  source.onerror = () => {
    live.on = false;
    if (source.readyState === EventSource.CLOSED) { source = null; setTimeout(() => wanted && startLive(), Math.min(30_000, 2000 * 2 ** retry++)); }
  };
}
export function stopLive() { wanted = false; source?.close(); source = null; live.on = false; }
// The server is back at another address (the desktop app's own server, desktop/preload.js), or with another key: the
// open connection would go on asking the old one.
addEventListener("online", () => { if (wanted && at !== apiWithKey("events")) { stopLive(); startLive(); } });

// For a view that shows events: `fn` runs when one changed (told by the server's live connection, or by this page
// at once). Several in a row run it once.
export function useChanges(what, fn) {
  let t;
  const run = () => { clearTimeout(t); t = setTimeout(fn, 300); };
  onMounted(() => what.forEach((w) => window.addEventListener(`calendar:${w}`, run)));
  onUnmounted(() => { clearTimeout(t); what.forEach((w) => window.removeEventListener(`calendar:${w}`, run)); });
}
export const tellChanged = (what) => window.dispatchEvent(new Event(`calendar:${what}`));
