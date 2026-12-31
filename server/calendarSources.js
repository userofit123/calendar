// Setting up a person's calendars: which there are, adding, changing, ordering and removing them, the switches over them,
// the holiday lists, and trusting a calendar server's certificate.
import { bodyJson } from "./net.js";
import { listCalendars, sameProvider } from "./caldav.js";
import { COUNTRIES, OTHER, HOLIDAYS, suggestCountry } from "./holidays.js";
import { KINDS, MAX_SOURCES, offOf, nextColor, colorIn, newId, host } from "./calendarStore.js";
import { certKept, certTrouble, elsewhere, netWhy, notListed, tls } from "./davServers.js";
import { PRIORE, focusBase } from "./prioreAsk.js";
import { str } from "./eventInput.js";

// servers: davServers.js. shown, forget, problems: calendarEvents.js. keys: the Priore keys kept (prioreKeys.js).
export function sourceRoutes({ request, store, servers, links, feeds, shown, forget, problems, keys, changed, sourceMs, isAdmin = () => false }) {
  const { read, write, findSrc } = store, { where, devices, savedLogin, tryLogin, davAddress, certOf } = servers;
  return {
    // The person's calendars, and the holiday lists to pick from (the country suggested from the device).
    "GET /api/calendar/sources": async (req, res, url, send) => {
      const s = read(req.user.id);
      const suggested = suggestCountry(url.searchParams.get("tz") ?? "", url.searchParams.get("lang") ?? "");
      if (!s.holidaysChosen && suggested && s.sources.length < MAX_SOURCES) {
        const h = COUNTRIES.find((c) => c.id === suggested);
        s.sources.push({ id: newId(), kind: "holiday", name: h.name, color: nextColor(s.sources.length), hidden: false, url: h.url, holiday: h.id });
      }
      if (!s.holidaysChosen) { s.holidaysChosen = true; write(req.user.id, s); }
      send(res, 200, { off: offOf(s), sources: s.sources.map((x) => shown(x, req.user.id)), holidays: { suggested, countries: COUNTRIES.map(({ id, name }) => ({ id, name })), other: OTHER.map(({ id, name }) => ({ id, name })) },
        devices: await devices() });
    },
    // Calendar servers running here (slower: each one is asked whether it answers).
    // docker: why they couldn't be looked for. Only an admin can put that right, so only an admin hears what it is.
    "GET /api/calendar/servers": async (req, res, url, send) => {
      const list = await servers.servers(), docker = servers.dockerTrouble();
      send(res, 200, { servers: list, ...(docker ? { docker: isAdmin(req.user.id) ? docker : "ask-admin" } : {}) });
    },
    // The calendars on one of those servers. A name and password sent here are only used to ask; adding keeps them.
    "POST /api/calendar/browse": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const address = b?.address ? davAddress(b.address) : null;
      if (b?.address && !address) return send(res, 400, { error: "address" });
      const server = address ? `addr:${address}` : String(b?.server ?? "");
      if (!address && !where.has(server)) await servers.servers(server);
      const base = address ?? where.get(server);
      if (!base) return send(res, 404, { error: "unreachable" });
      // Guessing passwords through here is slowed down: 5 wrong ones a minute, per person, server and calendar user name.
      // A good sign-in only takes back its own try, so it never frees guesses made at another account.
      const guess = b.user ? tryLogin(req.user.id, server, b.user) : { take() {} };
      if (guess.wait) return send(res, 429, { error: "too-many", wait: guess.wait });
      const creds = b.user ? { user: String(b.user).slice(0, 200), pass: String(b.pass ?? "").slice(0, 500) } : savedLogin(req.user.id, server, base);
      // a server by address with a certificate that isn't trusted as it is: nothing is sent until the person trusts it
      let how = {};
      if (address || /^https:/i.test(base)) {
        let cert;
        try { cert = await certOf(base); } catch (e) { return send(res, 502, { error: e.blocked ? "blocked" : "unreachable", detail: netWhy(e) }); }
        const kept = creds?.ca && creds.fingerprint === cert?.fingerprint ? creds.ca : null;
        if (cert && !cert.trusted && !kept && b.trust !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name, why: cert.why });
        how = cert && !cert.trusted ? { ca: cert.pem, ...(address ? {} : { anyName: cert.host || true }) } : {};
      }
      try { send(res, 200, { calendars: (await listCalendars(request, base, creds, how)).slice(0, 50) }); guess.take(); }
      catch (e) { if (!e.login && !e.status) guess.take(); notListed(res, send, e); }
    },
    // Add a calendar. { kind, name, color, url } (+ dav: { server, url, user, pass } | key for Priore).
    // A feed's key is shown this once; only its hash is kept.
    "POST /api/calendar/sources": async (req, res, url, send) => {
      const b = await bodyJson(req, 20_000);
      const u = req.user.id, all = read(u);
      if (all.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      const s = { id: newId(), kind: b?.kind, name: str(b?.name, 60).trim(), color: colorIn(b?.color) ?? nextColor(all.sources.length), hidden: false };
      let key = null;
      if (s.kind === "dav") {
        // a server found here (its address comes from Docker), or one by the address the person typed
        const address = b.dav?.address ? davAddress(b.dav.address) : null;
        const base = address ?? where.get(String(b.dav?.server ?? ""));
        let cal;
        try { cal = new URL(String(b.dav?.url ?? "")); } catch { return send(res, 400, { error: "address" }); }
        const moved = !!base && cal.origin !== new URL(base).origin; // on another host of the same provider (iCloud)
        if (!base || (moved && !(address && sameProvider(base, cal.href)))) return send(res, 400, { error: "address" });
        if (all.sources.some((x) => x.kind === "dav" && x.url === cal.href)) return send(res, 409, { error: "exists" });
        const login = b.dav.user ? { user: str(b.dav.user, 200), pass: str(b.dav.pass, 500) } : savedLogin(u, address ? `addr:${address}` : b.dav.server, base) ?? {};
        // its certificate, when the person trusted one: checked again now, and kept to check it against from now on
        let trust = {};
        if (address || /^https:/i.test(base)) {
          let cert;
          try { cert = await certOf(base); } catch (e) { return send(res, 502, { error: "unreachable", detail: netWhy(e) }); }
          if (cert && !cert.trusted) {
            if (b.dav.trust !== cert.fingerprint && login.fingerprint !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name });
            trust = { ca: cert.pem, fingerprint: cert.fingerprint };
          }
          if (cert && !address) trust = certKept(cert, base);
        }
        // the sign-in goes to that host only when the server it was given for, signed in to, names the calendar itself
        if (moved) {
          const server = `addr:${address}`, guess = b.dav.user ? tryLogin(u, server, b.dav.user) : { take() {} };
          if (guess.wait) return send(res, 429, { error: "slow", wait: guess.wait });
          try {
            const there = (await listCalendars(request, base, login, trust.ca ? { ca: trust.ca } : {})).some((x) => x.url === cal.href);
            guess.take();
            if (!there) return send(res, 400, { error: "address" });
          } catch (e) { if (!e.login && !e.status) guess.take(); return notListed(res, send, e); }
        }
        Object.assign(s, { url: cal.href, dav: { ...(address ? { address } : { server: String(b.dav.server) }), user: login.user ?? null, pass: login.pass ?? null, ...trust } });
      } else if (s.kind === "ics") {
        s.url = str(b.url, 2000).trim();
        const why = links.linkFor(u, s.url);
        if (why) return send(res, 400, { error: why });
        s.name ||= host(s.url);
      } else if (s.kind === "focus") {
        // a kept key (keyId: one typed before, for a calendar or a widget), or one typed now, which is kept too
        const kept = b.keyId ? keys?.resolve(u, b.keyId) : null;
        if (b.keyId && !kept) return send(res, 400, { error: "key" });
        s.url = focusBase(kept ? kept.url : str(b.url || PRIORE, 500).trim());
        s.key = kept ? kept.key : str(b.key, 300).trim();
        if (!/^https?:\/\//.test(s.url)) return send(res, 400, { error: "blocked" });
        const why = links.linkFor(u, s.url);
        if (why) return send(res, 400, { error: why });
        if (!s.key) return send(res, 400, { error: "key" });
        if (all.sources.some((x) => x.kind === "focus" && focusBase(x.url) === s.url && x.key === s.key)) return send(res, 409, { error: "exists" });
        // named after the Priore account, so two accounts can be told apart
        const who = await keys?.whose(s.url, s.key);
        if (who?.error === "key") return send(res, 400, { error: "bad-key" });
        s.name ||= who?.account ? `Priore · ${who.account}` : "Priore tasks";
        keys?.remember(u, s.url, s.key);
      } else if (s.kind === "feed") {
        if (!s.name) return send(res, 400, { error: "name" });
        const k = feeds.newKey(u, s.id);
        key = k.key; s.feed = { hash: k.hash, at: null };
      } else return send(res, 400, { error: "bad-request" });
      s.name ||= "Calendar";
      // Read again: the checks above may have waited on a server, and the file may have changed meanwhile (another
      // device added or changed a calendar). Writing the copy read at the start would undo that.
      const now = read(u);
      if (now.sources.length >= MAX_SOURCES) return send(res, 400, { error: "too-many" });
      if (s.kind === "dav" && now.sources.some((x) => x.kind === "dav" && x.url === s.url)) return send(res, 409, { error: "exists" });
      if (s.kind === "focus" && now.sources.some((x) => x.kind === "focus" && focusBase(x.url) === s.url && x.key === s.key)) return send(res, 409, { error: "exists" });
      now.sources.push(s);
      write(u, now);
      send(res, 200, { source: shown(s), key });
    },
    // Change a calendar's name, colour, whether it shows, or Priore's key and address.
    "PATCH /api/calendar/sources": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (!src) return send(res, 404, { error: "not-found" });
      if (b.name != null && str(b.name, 60).trim()) src.name = str(b.name, 60).trim();
      if (colorIn(b.color) != null) src.color = colorIn(b.color);
      if (typeof b.hidden === "boolean") src.hidden = b.hidden;
      if (src.kind === "focus" && b.url) {
        const v = str(b.url, 500).trim(), why = links.linkFor(req.user.id, v);
        if (why) return send(res, 400, { error: why });
        // a key only goes where it was given for: another address needs it typed again
        if (!b.key && new URL(focusBase(v)).origin !== new URL(focusBase(src.url)).origin) return send(res, 400, { error: "key" });
        src.url = v;
      }
      if (src.kind === "focus" && b.key) { src.key = str(b.key, 300).trim(); keys?.remember(req.user.id, src.url, src.key); }
      write(req.user.id, all);
      forget(req.user.id, src.id);
      send(res, 200, { source: shown(src, req.user.id) });
    },
    // A calendar whose server's certificate changed: the new one, trusted in its place. ?id=, { trust: its fingerprint }.
    // Without trust, or with another one's, the answer is the question (409 cert), as when adding. No password is sent.
    // It holds for the person's other calendars there that had the same one: { ids: those that can be read again }.
    "POST /api/calendar/sources/cert": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000), u = req.user.id;
      const { src } = findSrc(u, url.searchParams.get("id"));
      if (src?.kind !== "dav" || !/^https:/i.test(src.url)) return send(res, 404, { error: "not-found" });
      const at = new URL(src.url);
      if (src.dav.server) { // (Docker may have given it another address since)
        await servers.servers(src.dav.server);
        const now = where.get(src.dav.server);
        if (now?.startsWith("https:")) at.host = new URL(now).host;
      }
      const base = at.origin + "/", old = src.dav;
      const answers = (dav) => request(base, { method: "PROPFIND", headers: { depth: "0" }, ...tls({ dav, url: at.href }), noBody: true, hops: 0, time: sourceMs });
      let got = null;
      try {
        // (it may be right again: then there is nothing to ask)
        if (!(await answers(old).then(() => true, (e) => { if (!certTrouble(src, e)) throw e; return false; }))) {
          if (elsewhere(src)) return send(res, 409, { error: "cert-invalid" });
          const cert = await certOf(base);
          if (!cert.trusted && b.trust !== cert.fingerprint) return send(res, 409, { error: "cert", fingerprint: cert.fingerprint, name: cert.name, why: cert.why });
          got = old.server ? certKept(cert, base) : cert.trusted ? {} : { ca: cert.pem, fingerprint: cert.fingerprint };
          await answers({ ...old, ca: undefined, fingerprint: undefined, certName: undefined, ...got });
        }
      } catch (e) { return send(res, 502, { error: e.blocked ? "blocked" : "unreachable", detail: netWhy(e) }); }
      const all = read(u), ids = [];
      for (const s of all.sources) {
        if (s.kind !== "dav" || s.dav.server !== old.server || s.dav.address !== old.address || s.dav.ca !== old.ca || s.dav.certName !== old.certName || new URL(s.url).origin !== new URL(src.url).origin) continue;
        if (got) { const { ca, fingerprint, certName, ...rest } = s.dav; s.dav = { ...rest, ...got }; }
        ids.push(s.id);
      }
      if (got) write(u, all);
      for (const id of ids) { forget(u, id); problems.delete(`${u}:${id}`); }
      changed(u, "calendar");
      send(res, 200, { ids });
    },
    // The switches over the calendars: { all } and/or { kinds: [the kinds that are off] }.
    "PUT /api/calendar/sources/off": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const s = read(req.user.id), was = offOf(s);
      const next = { all: typeof b?.all === "boolean" ? b.all : was.all, kinds: Array.isArray(b?.kinds) ? [...new Set(b.kinds.filter((k) => KINDS.includes(k)))] : was.kinds };
      s.off = next; write(req.user.id, s);
      changed(req.user.id, "calendar");
      send(res, 200, { off: offOf(s) });
    },
    // The calendars in the order given ({ ids }): a day's whole-day events show in this order. Ids not given keep their place after.
    "PUT /api/calendar/sources/order": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      if (!Array.isArray(b?.ids)) return send(res, 400, { error: "bad-request" });
      const all = read(req.user.id), at = new Map(b.ids.slice(0, MAX_SOURCES).map((id, i) => [String(id), i]));
      all.sources = all.sources.map((s, i) => ({ s, k: at.get(s.id) ?? MAX_SOURCES + i })).sort((x, y) => x.k - y.k).map((x) => x.s);
      write(req.user.id, all);
      changed(req.user.id, "calendar");
      send(res, 200, { sources: all.sources.map((x) => shown(x, req.user.id)) });
    },
    "DELETE /api/calendar/sources": (req, res, url, send) => {
      const { all, src } = findSrc(req.user.id, url.searchParams.get("id"));
      if (!src) return send(res, 404, { error: "not-found" });
      all.sources = all.sources.filter((s) => s !== src);
      write(req.user.id, all);
      forget(req.user.id, src.id);
      feeds.remove(req.user.id, src.id);
      send(res, 200, { ok: true });
    },
    // Which holiday lists show: { ids: ["us", "jewish"] }. The ones switched off go; the new ones are added.
    "PUT /api/calendar/holidays": async (req, res, url, send) => {
      const b = await bodyJson(req, 10_000);
      const ids = new Set((Array.isArray(b?.ids) ? b.ids : []).map(String).filter((id) => HOLIDAYS.some((h) => h.id === id)));
      const all = read(req.user.id);
      all.sources = all.sources.filter((s) => s.kind !== "holiday" || ids.has(s.holiday));
      for (const id of ids) {
        if (all.sources.some((s) => s.holiday === id) || all.sources.length >= MAX_SOURCES) continue;
        const h = HOLIDAYS.find((x) => x.id === id);
        all.sources.push({ id: newId(), kind: "holiday", name: h.name, color: nextColor(all.sources.length), hidden: false, url: h.url, holiday: id });
      }
      all.holidaysChosen = true;
      write(req.user.id, all);
      send(res, 200, { sources: all.sources.map((x) => shown(x, req.user.id)) });
    },
  };
}
