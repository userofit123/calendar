// The newest Calendar release on GitHub, for Settings → This device: its version and its page, so each app can say
// when there is a newer one. Asked at most every 6 hours; "Check now" asks again, but never more than once a minute.
//
// The repository may be private, and then GitHub only answers with a token: RELEASE_TOKEN in the server's settings, or
// one an admin pastes in Settings (a fine-grained token that can only read the repository's contents). It is kept on
// the server (release.json, mode 600), only ever sent to api.github.com, and never sent back: the browser only hears
// whether one is set.
import fs from "node:fs";
import path from "node:path";
import { bodyJson, safeFetch } from "./net.js";

export const REPO = "userofit123/calendar";
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const KEEP = 6 * 3600_000, AGAIN = 60_000;
const VERSION = /^\d+\.\d+\.\d+$/;

// "1.2.10" > "1.2.9"
export function newer(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
// GitHub's answer → { latest, url }: the version, and the release's own page on github.com (nothing else is passed on).
export function parseRelease(rel) {
  const latest = String(rel?.tag_name ?? "").replace(/^v/, "");
  if (!VERSION.test(latest)) return null;
  let url = `https://github.com/${REPO}/releases/latest`;
  try { const u = new URL(rel.html_url); if (u.protocol === "https:" && u.hostname === "github.com" && u.pathname.startsWith(`/${REPO}/releases/`)) url = u.href; } catch {}
  return { latest, url };
}

export function createRelease(dir, { current, fetcher = safeFetch, isAdmin = () => false } = {}) {
  const file = path.join(dir, "release.json");
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch {}
  const token = () => process.env.RELEASE_TOKEN || saved.token || null;
  let last = { at: 0, value: null, error: null }, asking = null;

  async function look(force) {
    if (asking) return asking;
    if (Date.now() - last.at < (force ? AGAIN : KEEP)) return last;
    asking = (async () => {
      try {
        const r = await fetcher(API, { headers: { accept: "application/vnd.github+json", "user-agent": "Calendar" },
          keys: token() ? { authorization: `Bearer ${token()}` } : {}, hops: 0, publicOnly: true, time: 10_000 });
        if (r.status === 404 || r.status === 401) last = { at: Date.now(), value: null, error: token() ? "token" : "private" };
        else if (r.status !== 200) last = { at: Date.now(), value: last.value, error: "unreachable" };
        else last = { at: Date.now(), value: parseRelease(JSON.parse(r.body.toString("utf8"))), error: null };
      } catch { last = { at: Date.now(), value: last.value, error: "unreachable" }; }
      finally { asking = null; }
      return last;
    })();
    return asking;
  }

  return {
    // { server, latest, url, error, token: whether one is set }. ?again=1 asks GitHub again (at most once a minute).
    "GET /api/app/release": async (req, res, url, send) => {
      const l = await look(url.searchParams.get("again") === "1");
      send(res, 200, { server: current, latest: l.value?.latest ?? null, url: l.value?.url ?? null, error: l.error, token: !!token(),
        ...(isAdmin(req.user.id) ? { canSetToken: !process.env.RELEASE_TOKEN } : {}) });
    },
    // An admin sets (or with "", removes) the token for a private repository.
    "PUT /api/app/release-token": async (req, res, url, send) => {
      if (!isAdmin(req.user.id)) return send(res, 403, { error: "admin-only" });
      const b = await bodyJson(req, 4000);
      const t = String(b?.token ?? "").trim();
      if (t && !/^[A-Za-z0-9_]{20,255}$/.test(t)) return send(res, 400, { error: "bad-request" });
      saved = t ? { token: t } : {};
      fs.writeFileSync(file + ".tmp", JSON.stringify(saved), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
      last = { at: 0, value: null, error: null };
      const l = await look(true);
      send(res, 200, { ok: true, latest: l.value?.latest ?? null, error: l.error });
    },
  };
}
