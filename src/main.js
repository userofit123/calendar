import "./core/zoneStart.js"; // the chosen time zone, before anything reads a date (core/zone.js)
import "./core/polyfills.js";
import "./core/stale.js"; // a page left open across an update loads the new build
import "./core/androidApp.js"; // the Android app's bridge, before accounts.js looks for it
import "./core/accounts.js"; // before anything reads this device's copy: puts the open account's things in place (apps only)
import { createApp } from "vue";
import App from "./App.vue";
import "./style.css";
import "./core/theme.js";
import "./core/tip.js";

// Focus rings are for the keyboard (base.css): <html> carries "kbd" from a press of Tab until the next tap or click.
const root = document.documentElement;
addEventListener("keydown", (e) => { if (e.key === "Tab") root.classList.add("kbd"); }, true);
addEventListener("pointerdown", () => root.classList.remove("kbd"), true);

// Fields use 14px text (tokens.css), and Safari on an iPhone or iPad zooms the page into any field under 16px when it
// gets the focus. maximum-scale=1 stops that zoom there, while pinching to zoom still works (iOS ignores the limit for
// the user's own gestures); other browsers would honour it and lose pinch zoom, so iOS only.
if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector("meta[name=viewport]");
  if (vp && !/maximum-scale/.test(vp.content)) vp.content += ", maximum-scale=1";
}

createApp(App).mount("#app");
