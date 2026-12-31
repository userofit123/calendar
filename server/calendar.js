// The calendars: one list of calendars per person, set up once and the same on every device. Kinds of calendar ("sources"):
//   dav      a calendar on a CalDAV server found here (Radicale, Baïkal, Nextcloud...): read and written.
//   ics      any .ics / webcal link (Google's secret address, Outlook, Proton...): read only.
//   holiday  one of the public holiday lists in holidays.js: read only, picked by switches.
//   focus    tasks with a due date from Priore (app.priore.app) through its API key: read only.
//   feed     events another app sends here (POST /api/calendar/feed with the calendar's own key): read only.
//   upload   the events of an .ics file put in once (POST /api/calendar/upload), named after the file: read only;
//            removing it removes them all.
// Everything secret (addresses, passwords, keys) stays in calendar.json / calendar-<id>.json; the browser gets names,
// colours and hosts.
// Here the parts are put together. Setting calendars up: calendarSources.js, kept by calendarStore.js. Reading them:
// calendarEvents.js, with a file for each kind (davRead.js, calendarLinks.js for ics and holiday, calendarFocus.js,
// calendarFeed.js for feed and upload) and what is kept of them (calendarCache.js). Changing events: calendarWrite.js, one
// file on the calendar server at a time (davFiles.js). Calendar servers and their certificates: davServers.js.
import { guard } from "./net.js";
import { focusBase } from "./prioreAsk.js";
import { createStore } from "./calendarStore.js";
import { createCache, SOURCE_MS } from "./calendarCache.js";
import { createDavServers } from "./davServers.js";
import { createDavRead } from "./davRead.js";
import { createDavFiles } from "./davFiles.js";
import { createLinks } from "./calendarLinks.js";
import { createFeeds, feedRoutes } from "./calendarFeed.js";
import { createFocus, focusRoutes } from "./calendarFocus.js";
import { createEvents } from "./calendarEvents.js";
import { createWrite } from "./calendarWrite.js";
import { sourceRoutes } from "./calendarSources.js";

export function createCalendar(dir, opts = {}) {
  const { sourceMs = SOURCE_MS, linkMs, heldMax, heldMs, answerMax } = opts; // tests make them small
  const { check, request: ask } = guard(opts), request = opts.request ?? ask; // (opts.request: a test's own calendar server)
  const changed = (u, what) => opts.changed?.(u, what);
  const store = createStore(dir), cache = createCache({ sourceMs, heldMax, heldMs });
  const servers = createDavServers({ request, check, store, sourceMs, listContainers: async () => opts.containers?.(), hostName: opts.hostName ?? process.env.HOST_NAME ?? "" });
  const dav = createDavRead({ request, store, servers, cache }), files = createDavFiles({ request, credsOf: store.credsOf });
  const links = createLinks({ request, check, sourceMs, isAdmin: opts.isAdmin });
  const feeds = createFeeds(dir, store), focus = createFocus({ request, store, sourceMs });
  const { events, shown, problems, forget, stale, sourceEntry, routes: eventRoutes } = createEvents({ store, cache, dav, focus, feeds, links, sourceMs, linkMs, answerMax });
  const routes = {
    ...sourceRoutes({ request, store, servers, links, feeds, shown, forget, problems, keys: opts.keys, changed, sourceMs, isAdmin: opts.isAdmin }),
    ...feedRoutes({ feeds, store, shown, stale, changed }),
    ...focusRoutes({ focus, store, homeOk: links.homeOk, stale, changed }),
    ...eventRoutes,
    ...createWrite({ store, files, pin: servers.pin, sourceEntry, stale, changed }),
  };
  // The person's Priore calendars with their keys (server side only), for the kept keys (prioreKeys.js).
  Object.defineProperty(routes, "prioreSources", { value: (u) => (store.exists(u)?.sources ?? []).filter((x) => x.kind === "focus" && x.key).map((x) => ({ url: focusBase(x.url), key: x.key, name: x.name })) });
  Object.defineProperty(routes, "events", { value: events });
  // Whether a request carries a calendar's own key (index.js lets it in with sign-in off, from any page).
  Object.defineProperty(routes, "feedKeyOk", { value: (req) => !!feeds.feedKey(req) });
  return routes;
}
