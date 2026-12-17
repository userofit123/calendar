// The look: light or dark, colour set, background, texture, surfaces, corners, font.
// applyTheme() puts them on <html> as CSS variables and data-* attributes.
import { reactive, ref, shallowRef, watch } from "vue";
import { apiWithKey } from "./server.js";

// Each colour set: [accent, accent container, on container, background, second accent, on accent], for Light and Dark.
export const ATM = 
{Indigo:{L:["#4355b9","#dee0ff","#0b1550","#fbf8fd","#7b4fb8","#fff"],D:["#b9c3ff","#2d3f9e","#dee0ff","#111218","#c7a6ff","#0b1550"]},
Ocean:{L:["#006b7d","#b3ebff","#001f26","#f4fafc","#2d7dd2","#fff"],D:["#4fd8eb","#004e5c","#b3ebff","#0a1417","#5aa9ff","#00363f"]},
Forest:{L:["#2e6b3a","#b4f1b8","#002106","#f6faf4","#8a7a1f","#fff"],D:["#98d49f","#135025","#b4f1b8","#0e1410","#d6c46b","#00390f"]},
Sunset:{L:["#a8431e","#ffdbcf","#380d00","#fff8f5","#c2185b","#fff"],D:["#ffb59a","#7f2a05","#ffdbcf","#17100d","#ff8fb1","#5b1a00"]},
Aurora:{L:["#6d4bc4","#e9ddff","#23005c","#faf7ff","#0a9aa6","#fff"],D:["#c8b3ff","#4b2d9a","#e9ddff","#0b0a16","#4fe0cf","#2a0c70"]},
Mono:{L:["#3b3b3b","#e4e4e4","#1b1b1b","#fafafa","#777","#fff"],D:["#e0e0e0","#3a3a3a","#f0f0f0","#101010","#9a9a9a","#1a1a1a"]},
Rose:{L:["#952345","#ffd6e2","#470015","#fdf7f9","#a54027","#ffffff"],D:["#f896b3","#6f2038","#fecddc","#170d10","#f4937b","#440417"]},
Ember:{L:["#954523","#ffe2d6","#471500","#fdf9f7","#a52746","#ffffff"],D:["#f8b396","#6f3820","#fedccd","#17100d","#f47b99","#441704"]},
Gold:{L:["#927526","#fef4d7","#463402","#fdfbf7","#a2562a","#ffffff"],D:["#f6dd98","#6d5922","#fdf0ce","#17140d","#f1a87e","#423205"]},
Meadow:{L:["#4b8f29","#e4fdd8","#194404","#f9fcf7","#9f9f2d","#ffffff"],D:["#b8f39a","#3c6b24","#defbd0","#10160d","#eeee81","#1a4107"]},
Lagoon:{L:["#298f8c","#d8fdfc","#044442","#f7fcfc","#2d6f9f","#ffffff"],D:["#9af3f0","#246b68","#d0fbfa","#0d1616","#81c1ee","#07413f"]},
Sky:{L:["#236595","#d6eeff","#002a47","#f7fafd","#4627a5","#ffffff"],D:["#96cff8","#204e6f","#cdeafe","#0d1317","#997bf4","#042944"]},
Slate:{L:["#455873","#e2e9f3","#152132","#f9fafb","#4d777f","#ffffff"],D:["#b3c4db","#384557","#dce4ef","#101214","#9fc8d0","#172231"]},
Plum:{L:["#8c2b8c","#fcd9fc","#420542","#fcf8fc","#9c3066","#ffffff"],D:["#f19df1","#692669","#fad1fa","#160e16","#eb84b8","#3f083f"]},
Mocha:{L:["#7b5a3c","#f6eadf","#372210","#fbfaf8","#897743","#ffffff"],D:["#e2c5ac","#5d4632","#f3e5d8","#15120f","#d9c896","#352312"]},
Mint:{L:["#2e895c","#dafbeb","#074024","#f8fcfa","#339990","#ffffff"],D:["#9feec7","#286747","#d2f9e6","#0e1612","#87e8e0","#0a3d24"]},
Midnight:{L:["#233a95","#d6deff","#000e47","#f7f8fd","#2790a5","#ffffff"],D:["#96a9f8","#20306f","#cdd7fe","#0d0f17","#7be0f4","#041044"]},
Candy:{L:["#95235c","#ffd6eb","#470024","#fdf7fa","#2790a5","#ffffff"],D:["#f896c7","#6f2047","#fecde6","#170d12","#7be0f4","#440424"]}};

export const BGS = ["glow", "mesh", "diagonal", "spot", "aurora", "horizon", "duo", "corners", "sweep", "flat"];
export const TEXS = ["none", "dots", "stripes", "grid", "static"];
export const SURFS = ["solid", "outline", "raised", "glass"];
export const RADS = ["round", "soft", "sharp"];
export const FONTS = {
  sans: '"Inter Variable",Inter,"Segoe UI",Roboto,system-ui,sans-serif',
  round: 'ui-rounded,"SF Pro Rounded","Inter Variable",system-ui,sans-serif',
  serif: '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif',
  mono: 'ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace',
};

const KEY = "calendar:theme";
const DEF = { mode: "auto", atm: "Aurora", bg: "mesh", tex: "none", tsc: 100, toa: 50, surf: "glass", rad: "round", fnt: "sans", gi: 100, gbl: 60, gop: 45,
  // the texture's density (tsc, 40-240%) and strength (toa, 5-100%), 
  // dark from/to when mode is "schedule"; your own photo (bg "photo") and how much it is dimmed;
  // a different wallpaper for each part of the day; app icons (pack, style, shape, size); widgets' look
  // how much things move (motion: lively, normal, calm or off; html[data-motion], core/motion.js)
  darkFrom: "20:00", darkTo: "07:00", photo: null, pdim: 15, byTime: false, times: {}, motion: "normal",
  ipack: "dashboard", icons: "color", ishape: "squircle", isz: "m", wstyle: "card" };
export const ICON_PACKS = { dashboard: "Dashboard Icons", selfhst: "selfh.st icons" };
export const ICON_STYLES = ["color", "mono", "outline"];
export const ICON_SHAPES = ["squircle", "circle", "square"];
// App icon sizes on the desktop and the phone's home screen (Appearance → Colours & style, and the desktop's and home screen's menus):
// [the name shown, how big against Medium].
export const ICON_SIZES = { xs: ["Tiny", 0.7], s: ["Small", 0.85], m: ["Medium", 1], l: ["Large", 1.18] };
export const WIDGET_STYLES = ["card", "tinted", "outline", "clear"];
// How much things move. A device that asks for reduced motion gets "calm" at most (applyTheme).
export const MOTIONS = [["lively", "Lively"], ["normal", "Normal"], ["calm", "Calm"], ["off", "Off"]];
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
const deviceCalm = ref(lessMotion.matches);
lessMotion.addEventListener?.("change", (e) => (deviceCalm.value = e.matches));
// The level in use now: the saved one, but no more than calm when the system asks for less motion.
export function motionLevel() {
  const m = MOTIONS.some(([k]) => k === theme.motion) ? theme.motion : "normal";
  return deviceCalm.value && (m === "normal" || m === "lively") ? "calm" : m;
}
export const PARTS = [["morning", "Morning", 5], ["day", "Day", 11], ["evening", "Evening", 17], ["night", "Night", 21]];

let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch {}
export const theme = reactive({ ...DEF, ...saved });
export const iconScale = () => ICON_SIZES[theme.isz]?.[1] ?? 1;
// The same choice as a row in a menu (the desktop's and the home screen's), so it can be changed where the icons are.
export const iconSizeRow = () => ({ label: "Icon size", seg: Object.entries(ICON_SIZES).map(([k, [label]]) => ({ label, on: theme.isz === k, run: () => (theme.isz = k) })) });

// The time, a minute at a time: for night mode on a schedule and the wallpaper of each part of the day.
export const clock = ref(new Date());
setInterval(() => (clock.value = new Date()), 60_000);
const minutes = (hm) => { const [h, m] = String(hm).split(":").map(Number); return (h || 0) * 60 + (m || 0); };
export function partOfDay(d = clock.value) {
  const h = d.getHours();
  return [...PARTS].reverse().find(([, , from]) => h >= from)?.[0] ?? "night";
}
// The wallpaper showing now: { bg, photo }
export function wallNow() {
  const t = theme.byTime && theme.times?.[partOfDay()];
  return t?.bg ? t : { bg: theme.bg, photo: theme.photo };
}
// A photo kept on the Calendar server ("server:<file>"), a web address, or one kept only on this device (data:)
export const photoUrl = (p) => (!p ? null : p.startsWith("server:") ? apiWithKey("wallpaper?f=" + encodeURIComponent(p.slice(7))) : p);
export const resetTheme = () => Object.assign(theme, DEF);

const mq = matchMedia("(prefers-color-scheme: dark)");
const deviceDark = ref(mq.matches);
mq.addEventListener("change", (e) => (deviceDark.value = e.matches));
export function isDark() {
  if (theme.mode === "schedule") {
    const n = clock.value.getHours() * 60 + clock.value.getMinutes(), a = minutes(theme.darkFrom), b = minutes(theme.darkTo);
    return a > b ? n >= a || n < b : n >= a && n < b; // across midnight, or within one day
  }
  return theme.mode === "dark" || (theme.mode === "auto" && deviceDark.value);
}

// Dark mode's text is an off-white, not near-white: bright text on a dark page glares and is tiring to read.
// It still has about 9.5:1 or more on every dark background here, its sub-lines 5.5:1 and meta text 4.5:1.
export const TX = { L: "#1b1b22", D: "#d2d0d9" };

// A photo kept only on this device is a data: address, the whole picture written out (hundreds of kB). The wallpaper
// (--photo, in --wall: tokens.css) is copied into the style of every frosted widget on the phone each time that style is
// worked out (base.css, .wall-frost), which on a swipe is many times a second. So the wallpaper gets a short
// blob: address to the same picture instead, made once per photo; the one it replaces is let go.
let shortWall = { src: null, url: null };
function shortUrl(src) {
  if (!src.startsWith("data:")) return src;
  if (shortWall.src === src) return shortWall.url;
  const i = src.indexOf(","), meta = src.slice(5, i), data = src.slice(i + 1), b64 = meta.endsWith(";base64");
  let url;
  try {
    const bytes = b64 ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(data));
    url = URL.createObjectURL(new Blob([bytes], { type: meta.split(";")[0] }));
  } catch { return src; } // not a picture this can read: kept as it is
  if (shortWall.url) URL.revokeObjectURL(shortWall.url);
  shortWall = { src, url };
  return url;
}

// The bar behind the phone's clock: the look's background, or the colour of a web app shown full screen over it
// (AppView sets appBar to [colour, dark] while one is in front). The Android app's clock and navigation buttons go
// light on a dark colour and dark on a light one.
export const appBar = shallowRef(null);
let look = null;
function paintBars() {
  const [bg, d] = appBar.value ?? look;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
  window.calendarBars?.(bg, d);
}
watch(appBar, paintBars);

function applyTheme() {
  const d = isDark(), k = d ? "D" : "L";
  const [acc, accc, onc, bg, acc2, on] = (ATM[theme.atm] ?? ATM.Aurora)[k];
  const h = document.documentElement, r = h.style;
  r.colorScheme = d ? "dark" : "light";
  h.dataset.mode = d ? "dark" : "light";
  h.dataset.motion = motionLevel();
  for (const x of ["tex", "surf", "rad", "icons", "ishape", "isz", "wstyle"]) h.dataset[x] = theme[x];
  const wall = wallNow();
  h.dataset.bg = wall.bg === "photo" && !wall.photo ? "mesh" : wall.bg;
  r.setProperty("--photo", wall.photo ? `url("${shortUrl(photoUrl(wall.photo))}")` : "none");
  r.setProperty("--pdim", (theme.pdim / 100).toFixed(2));
  const vars = {
    "--acc": acc, "--accc": accc, "--onc": onc, "--bg": bg, "--acc2": acc2, "--on": on, "--tx": TX[k],
    "--tx2": d ? "#a3a1ad" : "#5a5865",
    // the quietest meta text (timestamps, counts): still 4.5:1 on --bg, never made by lowering opacity
    "--tx3": d ? "#9593a0" : "#696773",
    "--s1": `color-mix(in srgb,var(--tx) ${d ? 6 : 3}%,var(--bg))`,
    "--s2": `color-mix(in srgb,var(--tx) ${d ? 11 : 7}%,var(--bg))`,
    // the fill of buttons, search fields and segmented controls: see-through, so it takes the colour of the glass and
    // the wallpaper under it instead of laying a flat grey on top
    "--fill": `color-mix(in srgb,var(--tx) ${d ? 9 : 7}%,transparent)`,
    "--ol": `color-mix(in srgb,var(--tx) ${d ? 13 : 11}%,transparent)`,
    "--gi": theme.gi / 100,
    // glass blur: 12px at the default, 20px at most, so it stays light under the frosted windows and taskbar
    "--gbl": (theme.gbl * 0.2).toFixed(1) + "px",
    "--gop": theme.gop / 100,
    // texture: 1 at the default density; strength 50% is 1 (the old fixed look), 100% twice as strong
    "--tsc": (+theme.tsc || 100) / 100,
    "--toa": (theme.toa ?? 50) / 50,
    "--font": FONTS[theme.fnt] ?? FONTS.sans,
  };
  for (const [p, v] of Object.entries(vars)) r.setProperty(p, v);
  look = [bg, d];
  paintBars();
  localStorage.setItem(KEY, JSON.stringify(theme));
}

// The new look fades in where the browser can (a view transition).
// The clock only matters when the look depends on the time; otherwise its tick changes nothing.
const timeKey = () => (theme.mode === "schedule" || theme.byTime ? `${isDark()}|${partOfDay()}` : "");
// Only a single change fades (a new colour set, dark mode): a slider being dragged changes it many times
// a second, and a fade for each one would lag behind the finger and flicker.
let lastChange = 0;
watch([theme, deviceDark, deviceCalm, timeKey], () => {
  const t = performance.now(), quick = t - lastChange < 300;
  lastChange = t;
  const sliding = document.activeElement?.matches?.('input[type="range"]');
  if (sliding || quick || !document.startViewTransition || motionLevel() === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return applyTheme();
  document.startViewTransition(applyTheme);
}, { deep: true });
applyTheme();

// The two colours shown on a colour set's swatch.
export const swatch = (name) => {
  const s = ATM[name][isDark() ? "D" : "L"];
  return [s[0], s[4], s[3]];
};
