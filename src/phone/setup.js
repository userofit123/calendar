// The Android app's own account ("On this phone", core/accounts.js): the page talks to a server address that exists
// only inside the app. Its requests are answered here (server.js), the same way a real server would answer them, and
// every other address goes out as usual (a Calendar server the person added as another account).
import "../demo/globals.js";
import { answer, onChange } from "./server.js";
import { onTrouble } from "./fs.js";
import { toast, dismissToast } from "../stores/notes.js";

export const PHONE = "https://phone.invalid";
const mine = (url) => String(url).startsWith(PHONE + "/");

if (window.Capacitor?.getPlatform?.() === "android") {
  // what accounts.js reads as this device's own server (the desktop app hands over its local one the same way)
  window.calendarPhone = { url: PHONE, token: "phone" };

  // Changes that couldn't be stored: said until they are, or until the person closes it.
  const STAY = 2 ** 31 - 1; // (the longest a timer can wait)
  const SAY = {
    open: ["Couldn't open your calendars", "Calendar can't read this phone's storage. Close Calendar and open it again."],
    full: ["Couldn't save on this phone", "There isn't enough space. Free some up and keep Calendar open, or you lose your latest changes."],
    save: ["Couldn't save on this phone", "Keep Calendar open, or you lose your latest changes. Calendar is trying again."],
  };
  let said = null; // { id, what }
  onTrouble((what) => {
    if (said) dismissToast(said.id);
    if (!what && said?.what !== "open") toast("Saved on this phone", { message: "Your latest changes are kept now." });
    said = what && { what, id: toast(SAY[what][0], { message: SAY[what][1], level: "warn", life: STAY }) };
  });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (!mine(url)) return realFetch(input, init);
    const u = new URL(url);
    return answer(u.pathname, u.search, init ?? (input instanceof Request ? { method: input.method, body: await input.text() } : {}));
  };

  // Live updates: a change made here is told back to the page, as a server's live connection would.
  class PhoneEvents extends EventTarget {
    constructor() {
      super();
      this.readyState = 1;
      this.onerror = null;
      this.off = onChange((what) => this.dispatchEvent(new MessageEvent(what, { data: "{}" })));
      setTimeout(() => this.readyState === 1 && this.dispatchEvent(new MessageEvent("hello", { data: "{}" })));
    }
    close() { this.readyState = 2; this.off(); }
  }
  const RealEvents = window.EventSource;
  class Events {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    constructor(url, opts) { return mine(url) ? new PhoneEvents() : new RealEvents(url, opts); }
  }
  window.EventSource = Events;
}
