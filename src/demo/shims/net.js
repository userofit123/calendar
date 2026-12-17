// No other addresses are asked in the demo: links and holiday lists can't be read from a page.
export async function body(req) { return req.bodyText ?? ""; }
export async function bodyJson(req) { try { return JSON.parse(req.bodyText || "{}") ?? {}; } catch { return {}; } }
const refused = () => Object.assign(new Error("not available in the demo"), { status: 502 });
export function guard() {
  return { check() {}, async get() { throw refused(); }, async request() { throw refused(); } };
}
export const safeFetch = () => Promise.reject(refused());
