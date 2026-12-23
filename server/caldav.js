// Reading calendars from a CalDAV server (Radicale, Baïkal, Nextcloud...): which calendars a person has there, and
// the events in a stretch of time. The asking goes through the network guard (request from net.js); a password
// goes only to the server's own address (its origin): an answer that points elsewhere (a principal, a calendar home, a
// redirect) is refused, not followed with the password.

const XML = { "content-type": "application/xml; charset=utf-8" };
const PRINCIPAL = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`;
const HOME = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`;
const LIST = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">` +
  `<d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>`;
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
const QUERY = (from, to, data = true) => `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  `<d:prop><d:getetag/>${data ? "<c:calendar-data/>" : ""}</d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">` +
  `<c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
const xmlEsc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const MULTIGET = (paths) => `<?xml version="1.0"?><c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  `<d:prop><d:getetag/><c:calendar-data/></d:prop>${paths.map((p) => `<d:href>${xmlEsc(p)}</d:href>`).join("")}</c:calendar-multiget>`;

// ---- The answers (multistatus XML) ----
// Prefixes vary from server to server (d:, D:, none...): tags are read by their local name.
const local = (xml) => xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");
const ENT = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const text = (s) => {
  const cdata = [...s.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)];
  if (cdata.length) return cdata.map((m) => m[1]).join("");
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m).trim();
};
const inner = (tag, s) => new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(s)?.[1] ?? null;
const all = (tag, s) => [...s.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);

// [{ href, displayname, color, calendar, components, principal, home, data }] from the props that were found (status 200).
export function parseMultistatus(xml) {
  return all("response", local(String(xml))).map((r) => {
    const ok = all("propstat", r).filter((p) => / 2\d\d /.test(inner("status", p) ?? " 200 ")).join("");
    const href = (tag) => { const v = inner(tag, ok); const h = v && inner("href", v); return h ? text(h) : null; };
    const rt = inner("resourcetype", ok) ?? "";
    const color = /^#[\da-f]{6}/i.exec(text(inner("calendar-color", ok) ?? ""))?.[0] ?? null;
    const comps = inner("supported-calendar-component-set", ok);
    const data = inner("calendar-data", ok);
    const etag = inner("getetag", ok);
    return {
      href: text(inner("href", r) ?? ""),
      displayname: inner("displayname", ok) != null ? text(inner("displayname", ok)) : null,
      color,
      calendar: /<calendar[\s/>]/.test(rt),
      components: comps == null ? null : [...comps.matchAll(/<comp\s[^>]*name\s*=\s*["']([^"']+)["']/g)].map((m) => m[1].toUpperCase()),
      principal: href("current-user-principal"),
      home: href("calendar-home-set"),
      data: data == null ? null : text(data),
      etag: etag == null ? null : text(etag),
    };
  });
}

// The calendars that hold events, out of a calendar home's listing.
export function calendarsIn(responses, base) {
  return responses
    .filter((r) => r.calendar && (!r.components || r.components.includes("VEVENT")))
    .map((r) => ({ url: new URL(r.href, base).href, name: r.displayname || decodeURIComponent(r.href.replace(/\/+$/, "").split("/").pop() || "Calendar"), color: r.color }));
}

const login = () => Object.assign(new Error("needs a sign-in"), { status: 401, login: true });
const auth = (user, pass) => (user ? { authorization: "Basic " + Buffer.from(`${user}:${pass ?? ""}`).toString("base64") } : {});

const elsewhere = () => Object.assign(new Error("it points to another server"), { status: 502, elsewhere: true });
// One DAV question, only ever to the origin `pin`. Gives { responses, url } (url: where it was answered, after redirects).
async function dav(request, url, method, body, depth, creds, opts, pin = new URL(url).origin) {
  if (new URL(url).origin !== pin) throw elsewhere();
  const r = await request(url, { method, body, headers: { ...XML, depth: String(depth) }, keys: auth(creds?.user, creds?.pass), ...opts });
  if (new URL(r.url).origin !== pin) throw elsewhere();
  if (r.status === 401 || r.status === 403) throw login();
  if (r.status !== 207) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
  return { responses: parseMultistatus(r.body.toString("utf8")), url: r.url };
}

// Whether a CalDAV server answers at this address: "ok", "login" (it does, with a password), or throws.
export async function probe(request, url, opts = {}) {
  try { await dav(request, url, "PROPFIND", PRINCIPAL, 0, null, { ...opts, time: 4000 }); return "ok"; }
  catch (e) { if (e.login) return "login"; throw e; }
}

// The person's calendars on the server at `base`: principal → calendar home → its calendars.
export async function listCalendars(request, base, creds, opts = {}) {
  const origin = new URL(base).origin;
  const first = await dav(request, base, "PROPFIND", PRINCIPAL, 0, creds, opts, origin);
  const principal = first.responses.find((r) => r.principal)?.principal;
  const pUrl = principal ? new URL(principal, first.url).href : first.url;
  const second = await dav(request, pUrl, "PROPFIND", HOME, 0, creds, opts, origin);
  const home = second.responses.find((r) => r.home)?.home;
  const hUrl = home ? new URL(home, second.url).href : pUrl;
  const list = await dav(request, hUrl, "PROPFIND", LIST, 1, creds, opts, origin);
  // Nor are calendars listed somewhere else.
  return calendarsIn(list.responses, list.url).filter((c) => new URL(c.url).origin === origin);
}

// The events of one calendar between two moments, each event's own iCalendar text with where it is kept and its
// version (ETag), so it can be changed without overwriting a change made elsewhere: [{ href, etag, data }].
// An event kept on another server than the calendar's is left out.
// A big calendar's answer can pass the size limit: then only the events' places are asked for, and their text is
// fetched a batch at a time (calendar-multiget), so a calendar with thousands of events still loads.
const BATCH = 150;
export async function calendarObjects(request, url, creds, from, to, opts = {}) {
  const origin = new URL(url).origin;
  const mine = (r) => r.responses.filter((x) => x.data).map((x) => ({ href: new URL(x.href, r.url).href, etag: x.etag, data: x.data }))
    .filter((x) => new URL(x.href).origin === origin);
  try { return mine(await dav(request, url, "REPORT", QUERY(from, to), 1, creds, opts)); }
  catch (e) { if (!/too big/.test(e.message)) throw e; }
  const list = await dav(request, url, "REPORT", QUERY(from, to, false), 1, creds, opts);
  const hrefs = list.responses.map((x) => new URL(x.href, list.url)).filter((u) => u.origin === origin && !/\/$/.test(u.pathname)).map((u) => u.pathname);
  const out = [];
  for (let i = 0; i < hrefs.length; i += BATCH) out.push(...mine(await dav(request, url, "REPORT", MULTIGET(hrefs.slice(i, i + BATCH)), 1, creds, opts)));
  return out;
}
// A whole calendar, every event in it, as it is kept (no stretch of time asked): a CalDAV server answers this at once,
// where a stretch of time makes it work out every repeat of every event first (R's Radicale: 6 to 11 seconds a stretch
// for a calendar with many repeating events, and "Couldn't read" while scrolling; this: 0.02 s). "too big" if it is.
const WHOLE = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  `<d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"/></c:filter></c:calendar-query>`;
export async function wholeCalendar(request, url, creds, opts = {}) {
  const origin = new URL(url).origin;
  const r = await dav(request, url, "REPORT", WHOLE, 1, creds, opts);
  return r.responses.filter((x) => x.data && /BEGIN:VEVENT/.test(x.data)).map((x) => ({ href: new URL(x.href, r.url).href, etag: x.etag, data: x.data }))
    .filter((x) => new URL(x.href).origin === origin);
}
// Every repeating event of a calendar, whatever its dates (those with an RRULE): a server's own working out of repeats
// for a stretch of time can miss some (R's Radicale: a yearly birthday showed its first year only), so the app works
// them out itself from these. Only the repeating ones are sent, so it stays small.
const REPEATING = (data = true) => `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  `<d:prop><d:getetag/>${data ? "<c:calendar-data/>" : ""}</d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">` +
  `<c:prop-filter name="RRULE"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
export async function repeatingObjects(request, url, creds, opts = {}) {
  const origin = new URL(url).origin;
  const mine = (r) => r.responses.filter((x) => x.data && /\bRRULE[:;]/.test(x.data)).map((x) => ({ href: new URL(x.href, r.url).href, etag: x.etag, data: x.data }))
    .filter((x) => new URL(x.href).origin === origin);
  try { return mine(await dav(request, url, "REPORT", REPEATING(), 1, creds, opts)); }
  catch (e) { if (!/too big/.test(e.message)) throw e; }
  const list = await dav(request, url, "REPORT", REPEATING(false), 1, creds, opts);
  const hrefs = list.responses.map((x) => new URL(x.href, list.url)).filter((u) => u.origin === origin && !/\/$/.test(u.pathname)).map((u) => u.pathname);
  const out = [];
  for (let i = 0; i < hrefs.length; i += BATCH) out.push(...mine(await dav(request, url, "REPORT", MULTIGET(hrefs.slice(i, i + BATCH)), 1, creds, opts)));
  return out;
}
// The same as one iCalendar text (each event's own text, one after the other).
export async function calendarText(request, url, creds, from, to, opts = {}) {
  return (await calendarObjects(request, url, creds, from, to, opts)).map((x) => x.data).join("\r\n");
}

// ---- Writing: one event (an .ics file in the calendar's folder) ----
// Redirects are not followed (the password goes only where it was asked). A 412 means the event changed elsewhere.
async function one(request, url, method, body, headers, creds, opts) {
  // (a change can take a server a while, e.g. one that keeps a history of every change: 30 s, not the usual 12)
  const r = await request(url, { method, body, headers, keys: auth(creds?.user, creds?.pass), hops: 0, time: 30_000, ...opts });
  if (r.status === 401 || r.status === 403) throw login();
  if (r.status === 412) throw Object.assign(new Error("it changed"), { status: 412, changed: true });
  if (r.status === 404 || r.status === 410) throw Object.assign(new Error("not there"), { status: r.status, notFound: true });
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
  return { etag: r.headers?.etag ?? null, body: r.body };
}
export async function getObject(request, url, creds, opts = {}) {
  const r = await one(request, url, "GET", undefined, {}, creds, opts);
  return { etag: r.etag, data: r.body.toString("utf8") };
}
// etag: the version it must still be (If-Match), or null for a new one (If-None-Match: *, so nothing is overwritten).
export const putObject = (request, url, ics, etag, creds, opts = {}) =>
  one(request, url, "PUT", ics, { "content-type": "text/calendar; charset=utf-8", ...(etag ? { "if-match": etag } : { "if-none-match": "*" }) }, creds, opts);
export const deleteObject = (request, url, etag, creds, opts = {}) => one(request, url, "DELETE", undefined, etag ? { "if-match": etag } : {}, creds, opts);
