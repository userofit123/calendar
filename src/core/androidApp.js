// Inside the Android app (android/, Capacitor): the same window.calendarApp bridge the desktop app gives
// (desktop/preload.js), made here from Capacitor's plugins, so accounts.js works the same on both. Imported first
// (main.js), before accounts.js looks for it. Does nothing in a browser or the desktop app.
// local: the phone's own account, the server's code running inside the app (src/phone/setup.js sets it up first).
const cap = typeof window !== "undefined" ? window.Capacitor : null;
const P = (name) => cap?.Plugins?.[name];

if (cap?.getPlatform?.() === "android" && !window.calendarApp) {
  window.calendarApp = {
    android: true,
    ...(window.calendarPhone ? { local: window.calendarPhone } : {}),
    // links to other sites open in the phone's browser, over the app
    openLink: (url) => P("Browser")?.open({ url }),
    // a place, to the phone's choice of map or navigation app (CalendarIncomingPlugin.navigate)
    navigate: (url) => P("CalendarIncoming")?.navigate?.({ url }),
  };

  // The page runs behind clear status and navigation bars (CalendarBarsPlugin), so its own background shows under the
  // clock and the navigation buttons. It pads itself by the bars' sizes: --nst / --nsb / --nsl / --nsr (tokens.css).
  const pad = ({ top, bottom, left = 0, right = 0 }) => {
    const r = document.documentElement.style;
    r.setProperty("--nst", top + "px"); r.setProperty("--nsb", bottom + "px"); r.setProperty("--nsl", left + "px"); r.setProperty("--nsr", right + "px");
  };
  // opened from another app: an event to add, an .ics file, a webcal:// link (CalendarIncomingPlugin, core/incoming.js)
  P("CalendarIncoming")?.addListener?.("incoming", ({ url }) => import("./incoming.js").then((m) => m.receive(url)));
  P("CalendarBars")?.addListener?.("insets", pad);
  P("CalendarBars")?.insets?.().then(pad, () => {});
  // The clock and the navigation buttons go light on a dark look and dark on a light one (theme.js).
  window.calendarBars = (bg, dark) => {
    const c = /^#[0-9a-f]{3}$/i.test(bg) ? "#" + [...bg.slice(1)].map((x) => x + x).join("") : bg;
    if (/^#[0-9a-f]{6}$/i.test(c)) P("CalendarBars")?.set?.({ bg: c, dark })?.catch?.(() => {});
  };
}
