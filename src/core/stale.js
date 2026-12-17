// A page left open across an update (Calendar updated on the server, or the desktop app's files replaced while it
// sat in the tray) still names the old build's pieces, which are gone: an app's screen then can't load and its
// window stays empty. Loading the page again gets the new build. Once per half minute, so it can't loop.
const KEY = "calendar:stale-reload";
export function reloadForUpdate() {
  const last = Number(sessionStorage.getItem(KEY)) || 0;
  if (Date.now() - last < 30_000) return false;
  sessionStorage.setItem(KEY, String(Date.now()));
  location.reload();
  return true;
}
// Vite says so when a piece fails to load ahead of time.
addEventListener("vite:preloadError", (e) => { if (reloadForUpdate()) e.preventDefault(); });
// An app's screen, loaded when it's first opened.
export const lazy = (load) => () => load().catch((err) => { reloadForUpdate(); throw err; });
