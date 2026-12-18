// No other addresses are asked in the demo: links and holiday lists can't be read from a page.
// The pretend calendar server (demo.invalid, shims/caldav.js) does answer the one question the server's code asks of
// a server itself before using it: its certificate, which is the usual, trusted kind, so nothing needs pinning.
export async function body(req) { return req.bodyText ?? ""; }
export async function bodyJson(req) { try { return JSON.parse(req.bodyText || "{}") ?? {}; } catch { return {}; } }
const refused = () => Object.assign(new Error("not available in the demo"), { status: 502 });
const demoServer = (address) => { try { return new URL(address).hostname === "demo.invalid"; } catch { return false; } };
export function guard() {
  return {
    check() {},
    async get() { throw refused(); },
    async request(address) {
      if (demoServer(address)) return { status: 207, headers: {}, cert: { trusted: true, name: "demo.invalid" } };
      throw refused();
    },
  };
}
export const safeFetch = () => Promise.reject(refused());
