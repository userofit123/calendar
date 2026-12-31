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
// Refresh, once the server was updated (core/update.js): a page is served from the copy its service worker keeps, so the
// new worker, with the new build's copy, is waited for first. Not for ever: a slow or failed download loads what is there.
export async function reloadNew(wait = 15_000) {
  const fresh = async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    const next = reg?.installing ?? reg?.waiting;
    if (next) await new Promise((done) => {
      const look = () => /activated|redundant/.test(next.state) && done();
      next.addEventListener("statechange", look);
      look();
    });
  };
  await Promise.race([fresh().catch(() => {}), new Promise((r) => setTimeout(r, wait))]);
  location.reload();
}
// Vite says so when a piece fails to load ahead of time.
addEventListener("vite:preloadError", (e) => { if (reloadForUpdate()) e.preventDefault(); });
// An app's screen, loaded when it's first opened.
export const lazy = (load) => () => load().catch((err) => { reloadForUpdate(); throw err; });
