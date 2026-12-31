// Calendars read from a web address: .ics and webcal links, and the holiday lists (holidays.js). Also which addresses a
// person may give, for these and for Priore.
export function createLinks({ request, check, sourceMs, isAdmin }) {
  // A link someone typed: checked by the network guard before it is kept.
  const linkOk = (url, pub = false) => { try { check(new URL(url.replace(/^webcal:/i, "https:")), pub); return /^(https?|webcal):\/\//i.test(url); } catch { return false; } };
  // Links and Priore addresses on the home network (another machine, a router): only an admin's, unless HOME_LINKS=all.
  // Anyone else's are read only from the internet, so a person can't use Calendar to look around the home network.
  const homeOk = (u) => process.env.HOME_LINKS === "all" || (isAdmin ? !!isAdmin(u) : true);
  const linkFor = (u, url) => (linkOk(url, !homeOk(u)) ? null : linkOk(url) ? "home-only" : "blocked");

  // A link's text: an iCalendar file with events in it, or a reason it isn't one.
  async function linkText(src) {
    const r = await request(src.url.replace(/^webcal:/i, "https:"), { time: sourceMs, publicOnly: !!src.pub });
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`answered ${r.status}`), { status: r.status });
    const text = r.body.toString("utf8");
    if (!/BEGIN:VCALENDAR/i.test(text)) throw Object.assign(new Error("not a calendar"), { reason: "not-calendar" });
    if (/BEGIN:VFREEBUSY/i.test(text) && !/BEGIN:VEVENT/i.test(text)) throw Object.assign(new Error("free/busy"), { reason: "freebusy" });
    return text;
  }
  return { linkText, linkFor, homeOk };
}
