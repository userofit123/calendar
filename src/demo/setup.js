// Runs before the app: storage that works, then the app's requests to the server answered here (mock.js).
import "./globals.js";
import { answer, onChange } from "./mock.js";

const realFetch = window.fetch.bind(window);
const apiPath = (u) => { const i = u.pathname.indexOf("/api/"); return i < 0 ? null : u.pathname.slice(i); };
window.fetch = async (input, init) => {
  const u = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url, location.href);
  const path = u.origin === location.origin ? apiPath(u) : null;
  if (!path) return realFetch(input, init);
  return answer(path, u.search, init ?? (input instanceof Request ? { method: input.method, body: await input.text() } : {}));
};

// Live updates: a change made on this page is told back to it, as the server's live connection would.
class DemoEvents extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
  constructor() {
    super();
    this.readyState = 1;
    this.onerror = null;
    this.off = onChange((what) => this.dispatchEvent(new MessageEvent(what, { data: "{}" })));
    setTimeout(() => this.readyState === 1 && this.dispatchEvent(new MessageEvent("hello", { data: "{}" })));
  }
  close() { this.readyState = 2; this.off(); }
}
window.EventSource = DemoEvents;

document.documentElement.classList.add("demo");
