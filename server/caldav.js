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
const CDATA = "<![CDATA[";
const text = (s) => {
  // CDATA blocks, each up to its own end: what is inside is text, also when it looks like the start of another one
  const cdata = [];
  for (let i = s.indexOf(CDATA); i >= 0;) {
    const end = s.indexOf("]]>", i + CDATA.length);
    if (end < 0) break;
    cdata.push(s.slice(i + CDATA.length, end));
    i = s.indexOf(CDATA, end + 3);
  }
  if (cdata.length) return cdata.join("");
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== "#") return ENT[e] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
    return n < 0x110000 ? String.fromCodePoint(n) : m; // a number no character has stays as it was written
  }).trim();
};
// Tags are found in one go through the text, never looking twice at the same part: a broken answer (tags that never
// end) costs no more than a good one of the same length.
// Each opening <tag ...>: its attributes, and where what it holds starts.
function* opening(tag, s, i = 0) {
  while ((i = s.indexOf(`<${tag}`, i)) >= 0) {
    i += tag.length + 1;
    if (!/[\s/>]/.test(s[i] ?? "")) continue; // a longer name
    const end = s.indexOf(">", i);
    if (end < 0) return;
    const to = yield { attrs: s.slice(i, end), empty: s[end - 1] === "/", from: end + 1 };
    i = to ?? end + 1;
  }
}
// What is inside each <tag>...</tag>. The first one that isn't closed ends the search: none after it can be either.
function* inside(tag, s) {
  const tags = opening(tag, s), close = `</${tag}>`;
  let t = tags.next();
  while (!t.done) {
    if (t.value.empty) { t = tags.next(); continue; }
    const end = s.indexOf(close, t.value.from);
    if (end < 0) return;
    yield s.slice(t.value.from, end);
    t = tags.next(end + close.length);
  }
}
const inner = (tag, s) => inside(tag, s).next().value ?? null;
const all = (tag, s) => [...inside(tag, s)];
// An address in an answer, made whole; null when it isn't one (then only that entry is left out).
const whole = (href, base) => { try { return new URL(href, base).href; } catch { return null; } };

// Whether an answer came whole: its outer element is there and closed. One cut off on the way, or empty, says nothing
// about the calendar; it must never pass for one with no events.
function isWhole(xml) {
  const i = xml.lastIndexOf("multistatus");
  if (i < 0) return false;
  if (/<\/(?:[\w.-]{1,50}:)?$/.test(xml.slice(Math.max(0, i - 60), i))) return /^\s*>/.test(xml.slice(i + 11, i + 30));
  return /<(?:[\w.-]{1,50}:)?$/.test(xml.slice(Math.max(0, i - 60), i)) && /^(?:\s[^<>]*)?\/>\s*$/.test(xml.slice(i + 11)); // (<multistatus/>: nothing in it)
}
// A server that only sends a part because there is too much says so inside its answer (507).
const TOO_MUCH = /<(?:[\w.-]{1,50}:)?status>\s*HTTP\/[\d.]+ 507\b/;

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
      components: comps == null ? null : [...opening("comp", comps)].map((t) => /[\s:]name\s*=\s*["']([^"']+)["']/.exec(t.attrs)?.[1].toUpperCase()).filter(Boolean),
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
    .map((r) => ({ url: whole(r.href, base), name: r.displayname || folderName(r.href), color: r.color }))
    .filter((c) => c.url);
}
const folderName = (href) => { const last = href.split("/").filter(Boolean).pop() || "Calendar"; try { return decodeURIComponent(last); } catch { return last; } };
// A text of its own: one cut out of a big answer keeps all of that answer in memory for as long as it is kept.
const ownText = (s) => (s == null ? s : JSON.parse(JSON.stringify(s)));
// The events in an answer that are kept on the calendar's own server: [{ href, etag, data }].
const objectsIn = (r, origin) => r.responses.filter((x) => x.data).map((x) => ({ href: whole(x.href, r.url), etag: ownText(x.etag), data: ownText(x.data) }))
  .filter((x) => x.href && new URL(x.href).origin === origin);
// The places (paths) of the events in a list without their text.
const pathsIn = (r, origin) => r.responses.map((x) => whole(x.href, r.url)).filter(Boolean).map((h) => new URL(h))
  .filter((u) => u.origin === origin && !/\/$/.test(u.pathname)).map((u) => u.pathname);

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
  const xml = r.body.toString("utf8");
  if (!isWhole(xml)) throw Object.assign(new Error("its answer was cut off"), { reason: "server-error", cutOff: true });
  if (TOO_MUCH.test(xml)) throw new Error("it's too big");
  return { responses: parseMultistatus(xml), url: r.url };
}

// Whether a CalDAV server answers at this address: "ok", "login" (it does, with a password), or throws.
export async function probe(request, url, opts = {}) {
  try { await dav(request, url, "PROPFIND", PRINCIPAL, 0, null, { ...opts, time: 4000 }); return "ok"; }
  catch (e) { if (e.login) return "login"; throw e; }
}

// Providers that keep each account's calendars on another host than the one people sign in to.
const PROVIDERS = ["icloud.com"];
// Whether `url` is the same provider's as `base`, so a sign-in given for one may go to the other when that server says
// so: both https on the usual port, and a host under the one typed, or both hosts of one of the providers above.
export function sameProvider(base, url) {
  try {
    const a = new URL(base), b = new URL(url), of = (h, d) => h.endsWith(`.${d}`);
    if ([a, b].some((u) => u.protocol !== "https:" || u.port || u.username || u.password)) return false;
    return of(b.hostname, a.hostname) || PROVIDERS.some((d) => of(a.hostname, d) && of(b.hostname, d));
  } catch { return false; }
}

// The person's calendars on the server at `base`: principal → calendar home → its calendars.
// Signed in over https with a certificate valid as it is, that server may name another host of the same provider for
// the principal or the home; that one is then only asked at a public address, and also needs a valid certificate.
export async function listCalendars(request, base, creds, opts = {}) {
  let origin = new URL(base).origin;
  const named = (href, from) => {
    const url = new URL(href, from).href, next = new URL(url).origin;
    if (next !== origin) {
      if (!creds?.user || opts.ca || opts.anyName || opts.insecure || !sameProvider(base, url)) throw elsewhere();
      origin = next;
      opts = { ...opts, publicOnly: true };
    }
    return url;
  };
  const first = await dav(request, base, "PROPFIND", PRINCIPAL, 0, creds, opts, origin);
  const principal = first.responses.find((r) => r.principal)?.principal;
  const pUrl = principal ? named(principal, first.url) : first.url;
  const second = await dav(request, pUrl, "PROPFIND", HOME, 0, creds, opts, origin);
  const home = second.responses.find((r) => r.home)?.home;
  const hUrl = home ? named(home, second.url) : pUrl;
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
  const mine = (r) => objectsIn(r, origin);
  try { return mine(await dav(request, url, "REPORT", QUERY(from, to), 1, creds, opts)); }
  catch (e) { if (!/too big/.test(e.message)) throw e; }
  let list;
  try { list = await dav(request, url, "REPORT", QUERY(from, to, false), 1, creds, opts); }
  catch (e) {
    // even the list of places is too big: half the days at a time (an event over the middle is in both)
    if (!/too big/.test(e.message) || to - from <= 86400_000) throw e;
    const mid = from + Math.floor((to - from) / 2), first = await calendarObjects(request, url, creds, from, mid, opts), have = new Set(first.map((o) => o.href));
    return [...first, ...(await calendarObjects(request, url, creds, mid, to, opts)).filter((o) => !have.has(o.href))];
  }
  const hrefs = pathsIn(list, origin);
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
  return objectsIn(r, origin).filter((x) => /BEGIN:VEVENT/.test(x.data));
}
// Every repeating event of a calendar, whatever its dates (those with an RRULE): a server's own working out of repeats
// for a stretch of time can miss some (R's Radicale: a yearly birthday showed its first year only), so the app works
// them out itself from these. Only the repeating ones are sent, so it stays small.
const REPEATING = (data = true) => `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  `<d:prop><d:getetag/>${data ? "<c:calendar-data/>" : ""}</d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">` +
  `<c:prop-filter name="RRULE"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
export async function repeatingObjects(request, url, creds, opts = {}) {
  const origin = new URL(url).origin;
  const mine = (r) => objectsIn(r, origin).filter((x) => /\bRRULE[:;]/.test(x.data));
  try { return mine(await dav(request, url, "REPORT", REPEATING(), 1, creds, opts)); }
  catch (e) { if (!/too big/.test(e.message)) throw e; }
  const list = await dav(request, url, "REPORT", REPEATING(false), 1, creds, opts);
  const hrefs = pathsIn(list, origin);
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
  // (the same event is there already, under another file name)
  if ((r.status === 409 || r.status === 403) && String(r.body ?? "").includes("no-uid-conflict")) throw Object.assign(new Error("it is there already"), { status: 412, changed: true, uid: true });
  if (r.status === 401 || r.status === 403) throw Object.assign(login(), { unread: r.status === 401 }); // (unread: turned away before it was looked at)
  if (r.status === 412) throw Object.assign(new Error("it changed"), { status: 412, changed: true });
  if (r.status === 404 || r.status === 410) throw Object.assign(new Error("not there"), { status: r.status, notFound: true });
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
  return { status: r.status, etag: r.headers?.etag ?? null, body: r.body };
}
export async function getObject(request, url, creds, opts = {}) {
  // (not compressed: a proxy that does changes the version mark along with it)
  const r = await one(request, url, "GET", undefined, { "accept-encoding": "identity" }, creds, opts);
  return { etag: r.etag, data: r.body.toString("utf8") };
}
// etag: the version it must still be (If-Match), or null for a new one (If-None-Match: *, so nothing is overwritten).
export const putObject = (request, url, ics, etag, creds, opts = {}) =>
  one(request, url, "PUT", ics, { "content-type": "text/calendar; charset=utf-8", ...(etag ? { "if-match": etag } : { "if-none-match": "*" }) }, creds, opts);
export const deleteObject = (request, url, etag, creds, opts = {}) => one(request, url, "DELETE", undefined, etag ? { "if-match": etag } : {}, creds, opts);
