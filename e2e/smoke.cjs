const { chromium, devices } = require("playwright");
const fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
// A first look at the real app in a browser: the four views, the one Settings page and its tabs, and the sidebar
// closing cleanly. Run against a server with sign-in off and an empty data folder:
//   npm run build && AUTH=off DATA_DIR=$(mktemp -d) PORT=8099 node server/index.js &
//   CALENDAR_URL=http://localhost:8099/ node e2e/smoke.cjs
// It takes some minutes; name a part, or several, to run only those (the list is at the end of this file). Parts can go
// side by side, each in a browser of its own:
//   CALENDAR_URL=http://localhost:8099/ node e2e/smoke.cjs month & CALENDAR_URL=... node e2e/smoke.cjs phone-day
// A check that can't be made on this server says SKIP and why, and the last line counts them.
const U = process.env.CALENDAR_URL ?? "http://localhost:8099/";
let fails = 0;
const skipped = [];
const skip = (m) => { skipped.push(m); console.log("SKIP " + m); };
const res = (ok, m) => { if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + m); };

// Waits until the page has come to rest: no answer of the server outstanding, nothing moving, and nothing changed or scrolled
// for a moment. Used after every press, in place of a guess at how long it takes; a fixed time is left only where the
// time itself is what is checked (how fast one press follows another, or that nothing happens).
const outstanding = new WeakMap(); // a browser context → its requests still unanswered
function follow(c) {
  const on = new Set(); outstanding.set(c, on);
  c.on("request", (r) => { if (!/\/api\/events(\?|$)/.test(r.url())) on.add(r); }); // (the live updates stay open)
  for (const done of ["requestfinished", "requestfailed"]) c.on(done, (r) => on.delete(r));
}
async function rest(p) {
  let was = null, since = Date.now();
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    const now = await p.evaluate(() => {
      if (!window.restSeen) {
        window.restSeen = { n: 0, id: Math.random() }; const seen = () => window.restSeen.n++;
        new MutationObserver(seen).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
        addEventListener("scroll", seen, { capture: true, passive: true });
      }
      const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
      return moving ? null : `${window.restSeen.id} ${window.restSeen.n}`;
    }).catch(() => null); // (the page is being loaded again)
    if (now === null || now !== was || outstanding.get(p.context())?.size) { was = now; since = Date.now(); }
    else if (Date.now() - since >= 300) return;
    await new Promise((ok) => setTimeout(ok, 40));
  }
}

// RULE (from the app's owner): Back and Forward ALWAYS sit either side of the period's name (‹ December 2026 ›), in
// every layout and with the sidebar open or shut. See test/bar.test.js and CONTRIBUTING.md.
// Pull to refresh: once the finger lets go the icon goes on turning the same way, never winding back first (R)

// The events (and the calendar they are in, one that can be written to) as this check needs them, whatever the server has:
// put in the server's answers on their way to the page, nothing is written. list: (today's midnight) → the events.
// Gives back what takes it away again. (The page's service worker must be off: PAGE, below.)
async function putEvents(p, list, { slow } = {}) {
  const url = /\/api\/calendar\/events\?/;
  const on = async (route) => {
    const r = await route.fetch().catch(() => null); if (!r) return route.abort().catch(() => {});
    const j = await r.json().catch(() => null); if (!j?.sources) return route.fulfill({ response: r }).catch(() => {});
    const q = new URL(route.request().url()).searchParams, d = await p.evaluate(() => new Date().setHours(0, 0, 0, 0)).catch(() => 0);
    // (slow: the first answer comes late, has a part of it, and says the calendar is still being read)
    const early = slow && q.get("wait") === "700";
    if (slow) await new Promise((ok) => setTimeout(ok, 300 + Math.random() * 600));
    const all = list(d).map((e, i) => ({ src: "check", ref: `/check/${i}.ics`, uid: `check-${i}`, color: 9, allDay: false, ...e }));
    await route.fulfill({ response: r, json: { ...j, failed: [], pending: early ? ["check"] : [], sources: [{ id: "check", kind: "dav", name: "Check", color: 9, writable: true, hidden: false }], events: all.filter((e, i) => e.at < +q.get("to") && e.end > +q.get("from") && !(early && i % 4)) } }).catch(() => {});
  };
  await p.route(url, on);
  return () => p.unroute(url, on);
}
const H = 3600e3;
const keyOf = (t) => new Date(t + 12 * H - new Date(t).getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
const wholeDay = (title, d, days = 1) => ({ title, allDay: true, day: keyOf(d), endDay: keyOf(d + days * 24 * H), at: d, end: d + days * 24 * H });
const task = (title, d, done) => ({ ...wholeDay(title, d), src: "focus", task: true, done });
const tabOf = (p, v) => p.locator(".cal-views [role=tab]", { hasText: v === "Week" ? /Week|3 days/ : new RegExp(`^${v}$`) }).first();

// RULE (R): the period's name is never cut, its arrows are either side of it and it is in the middle of the bar, in every
// view, a year back and ahead, with larger text, and while searching
async function periodFits(b, widths) {
  for (const [w, big] of widths) {
    const c = await b.newContext({ viewport: { width: w, height: w < 500 ? 740 : 800 }, isMobile: w < 500, hasTouch: w < 500, ...PAGE }), p = await c.newPage();
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
    if (big > 1) await p.addStyleTag({ content: `html { ${Object.entries({ h2: 17, title: 16, body: 14, small: 12.5, label: 12 }).map(([k, v]) => `--fs-${k}: ${v * big}px !important;`).join(" ")} }` });
    const bad = [];
    const look = async (when) => { const x = await p.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect(), bar = box(".cal-bar"), a = box(".cal-prev"), z = box(".cal-next"), n = document.querySelector(".cal-name"), g = document.createRange();
      g.selectNodeContents(n); const t = g.getBoundingClientRect(), f = n.getBoundingClientRect(), [l, r] = a.left < z.left ? [a, z] : [z, a];
      return { name: n.textContent.replace("\n", " / "), cut: n.scrollWidth > n.clientWidth + 1 || t.width > f.width + 1.5 || t.height > bar.height, beside: a.width > 0 && l.right <= t.left + 1 && r.left >= t.right - 1, off: Math.abs((l.left + r.right) / 2 - (bar.left + bar.right) / 2) };
    }); if (x.cut || !x.beside || x.off > 2) bad.push(`${when}: "${x.name}"${x.cut ? " cut" : ""}${x.beside ? "" : " arrows not beside it"}${x.off > 2 ? ` ${Math.round(x.off)}px off` : ""}`); };
    for (const v of ["Month", "Week", "Day", "List"]) for (const months of v === "List" ? [0] : [-12, 0, 9, 12]) {
      await tabOf(p, "Month").click(); await p.locator(".cal").focus(); await p.keyboard.press("t");
      for (let i = 0; i < Math.abs(months); i++) await p.keyboard.press(months < 0 ? "k" : "j");
      await tabOf(p, v).click(); await p.locator(".cal").focus(); await p.waitForTimeout(150);
      for (let i = 0; i < (v === "Month" || v === "List" ? 1 : 7); i++) { await look(v); await p.keyboard.press("j"); await p.waitForTimeout(40); }
      if (!months) { await p.locator(".cal").focus(); await p.keyboard.press("/"); await rest(p); await look(`${v}, searching`); await p.keyboard.press("Escape"); await rest(p); }
    }
    res(!bad.length, `${w} wide${big > 1 ? ", larger text" : ""}: the period's name is whole, between its arrows and in the middle, in every view${bad.length ? ` (${bad.length} not, ${bad.slice(0, 2).join("; ")})` : ""}`);
    await c.close();
  }
}

// RULE (R): the arrows stay where they are from page to page, over New Year and over months with longer names
async function arrowsStay(b) {
  for (const [w, h, dev] of [[1920, 900], [1280, 800], [900, 800], [700, 800], [390, 740, "Pixel 7"], [740, 360, "Pixel 7 landscape"], [667, 375, "Pixel 7 landscape"]]) for (const locale of ["en-US", "de-DE"]) {
    const c = await b.newContext({ ...(dev ? devices[dev] : {}), viewport: { width: w, height: h }, locale, ...PAGE }), p = await c.newPage(), moved = [];
    await p.clock.setFixedTime(new Date(2026, 11, 29, 10));
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
    for (const [v, n] of [["Day", 6], ["Week", 5], ["Month", 14]]) {
      await tabOf(p, v).click(); await rest(p);
      const seen = [];
      for (let i = 0; i < n; i++) {
        seen.push(await p.evaluate(() => [...[".cal-prev", ".cal-next"].map((q) => document.querySelector(q).getBoundingClientRect().left), parseFloat(getComputedStyle(document.querySelector(".cal-name")).fontSize)]));
        await p.locator(".cal-next").click(); await p.waitForTimeout(80);
      }
      const off = Math.max(...[0, 1].map((k) => Math.max(...seen.map((x) => x[k])) - Math.min(...seen.map((x) => x[k])))), least = Math.min(...seen.map((x) => x[2]));
      if (off > 0.5 || least < 12) moved.push(`${v}: ${off.toFixed(1)}px, letters ${least.toFixed(1)}px`);
    }
    res(!moved.length, `${w} wide, ${locale}: the arrows stay put over New Year and from month to month, and the name's letters are 12px or more${moved.length ? ` (${moved.join("; ")})` : ""}`);
    await c.close();
  }
}

// A low window: every popup of the bar is inside the screen, and all of it can be scrolled to
async function popupsFit(p, name) {
  for (const [what, button, box, last] of [["the date picker", ".cal-title button", ".pdp", ".pp-foot button"], ["Quick settings", ".cal-quick", ".qs", ".qs-foot button"]]) {
    await p.locator(button).click(); await p.locator(box).waitFor(); await rest(p);
    const r = await p.evaluate(([box, last]) => { const e = document.querySelector(box), b = e.getBoundingClientRect(), l = e.querySelector(last); l.scrollIntoView({ block: "nearest" }); const z = l.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), high: innerHeight, side: b.left >= 0 && b.right <= innerWidth, last: l.contains(document.elementFromPoint(z.left + z.width / 2, z.top + z.height / 2)) }; }, [box, last]);
    res(r.top >= 0 && r.bottom <= r.high && r.side && r.last, `${name}: ${what} is inside the screen (${r.top} to ${r.bottom} of ${r.high}) and its last button can be reached${r.last ? "" : " (it can't)"}`);
    await p.keyboard.press("Escape"); await rest(p);
  }
}

// A phone held sideways: the day has room (at least three hours in sight, with whole-day events above them)
async function sideways(b) {
  for (const [w, h] of [[863, 360], [740, 360], [667, 375]]) {
    const c = await b.newContext({ ...devices["Pixel 7 landscape"], viewport: { width: w, height: h }, ...PAGE }), p = await c.newPage();
    await putEvents(p, (d) => [wholeDay("Trip", d - 24 * H, 4), wholeDay("Bills", d), wholeDay("Market", d), wholeDay("Laundry", d)]);
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
    for (const v of ["Week", "Day"]) {
      await tabOf(p, v).click(); await rest(p);
      const r = await p.evaluate(() => { const g = document.querySelector(".wk-grid"), n = document.querySelector(".wk-now").getBoundingClientRect(), b = g.getBoundingClientRect();
        return { hours: g.clientHeight / (g.scrollHeight / 24), now: n.top >= b.top && n.bottom <= b.bottom, small: [...document.querySelectorAll(".cal-bar button, .wk-head")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== "hidden" && (r.height < 34 || r.width < 34); }).length }; });
      res(r.hours >= 3 && r.now && !r.small, `a phone sideways (${w} by ${h}), ${v}: ${r.hours.toFixed(1)} hours in sight, now among them${r.now ? "" : " (not)"}${r.small ? `, ${r.small} buttons too small to press` : ""}`);
    }
    await arrows(p, `a phone sideways (${w} by ${h})`);
    await popupsFit(p, `a phone sideways (${w} by ${h})`);
    await rest(p);
    const still = await p.evaluate(() => new Promise((ok) => { const bar = document.querySelector(".cal-bar"); let n = 0; const mo = new MutationObserver((l) => (n += l.length)); mo.observe(bar, { attributes: true }); setTimeout(() => { mo.disconnect(); ok([n, bar.getBoundingClientRect().width, bar.getBoundingClientRect().height]); }, 600); }));
    res(still[0] === 0 && still[1] === w && still[2] < 60, `a phone sideways (${w} by ${h}): the bar is one line, the whole width, and stays as it is (${still.map(Math.round).join(", ")})`);
    await c.close();
  }
}

// List: N presses of an arrow go N months, from the last day of a month too, and where few events follow busy weeks (the month
// gone to is then near the end of what is read)
async function listArrows(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage(), now = new Date(2026, 11, 31, 10);
  await p.clock.setFixedTime(now);
  await putEvents(p, (d) => Array.from({ length: 88 }, (_, i) => ({ title: `Walk ${i}`, at: d + (i - 40) * 12 * H + 8 * H, end: d + (i - 40) * 12 * H + 9 * H }))
    .concat(Array.from({ length: 9 }, (_, i) => ({ title: `Rent ${i}`, at: d + (40 + i * 30) * 24 * H + 9 * H, end: d + (40 + i * 30) * 24 * H + 10 * H }))));
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
  await tabOf(p, "List").click(); await rest(p);
  const title = () => p.evaluate(() => document.querySelector(".cal-title .sr-only").textContent.trim());
  for (const wait of [1300, 300]) {
    await p.locator(".cal").focus(); await p.keyboard.press("t"); await rest(p);
    const seen = []; for (let i = 0; i < 3; i++) { await p.locator(".cal-next").click(); await p.waitForTimeout(wait); seen.push(await title()); }
    await rest(p); seen.push(await title());
    res(seen.join() === "January 2027,February 2027,March 2027,March 2027", `desktop: List's arrow goes a month a press, one every ${wait / 1000}s (${seen.join(", ")})`);
  }
  await c.close();
}

// List with few events, in windows of every size: it reads on until the screen is full and then rests, with the bar naming
// the month at the top; quick presses of Forward all count, and it stays where the last one went
async function listRests(b) {
  // opened again and again with a calendar that takes its time: today is at the top each time, whatever came in above it;
  // scrolled on by the person, the list is left where they put it
  for (const [w, h] of [[360, 760], [1280, 800], [2560, 1440]]) {
    const c = await b.newContext({ ...(w === 360 ? devices["Pixel 7"] : {}), viewport: { width: w, height: h }, ...PAGE }), p = await c.newPage(), off = [];
    await putEvents(p, (d) => Array.from({ length: 300 }, (_, i) => ({ title: `Visit ${i}`, where: i % 3 ? "" : "Hall", at: d + (i - 150) * 24 * H + 9 * H, end: d + (i - 150) * 24 * H + 10 * H })), { slow: true });
    const top = () => p.evaluate(() => { const l = document.querySelector(".cal-agenda"); return Math.round(l.querySelector(".ca-day.today").getBoundingClientRect().top - l.getBoundingClientRect().top); });
    const read = async () => { while (await p.waitForResponse(/calendar\/events/, { timeout: 1500 }).catch(() => null)); await rest(p); };
    for (let i = 0; i < 5; i++) {
      await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
      await tabOf(p, "List").click(); await read();
      const at = await top(); if (at) off.push(at);
    }
    await p.locator(".cal-agenda").evaluate((e) => { e.dispatchEvent(new WheelEvent("wheel", { deltaY: 400 })); e.scrollTop += 400; }); await read();
    const on = await top();
    res(!off.length && on < -200, `${w} by ${h}, List with a slow calendar: today at the top 5 times of 5${off.length ? ` (${off.join(", ")}px off)` : ""}, and left where it is scrolled to (${on}px)`);
    await c.close();
  }
  const few = { none: () => [], four: (d) => [2, 9, 20, 41].map((n) => ({ title: `Visit ${n}`, at: d + n * 24 * H + 9 * H, end: d + n * 24 * H + 10 * H })),
    weekly: (d) => Array.from({ length: 1200 }, (_, i) => ({ title: "Class", at: d + (i - 600) * 7 * 24 * H + 9 * H, end: d + (i - 600) * 7 * 24 * H + 10 * H })) };
  for (const [w, h] of [[360, 760], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440]]) for (const [what, list] of Object.entries(few)) {
    const c = await b.newContext({ viewport: { width: w, height: h }, ...PAGE }), p = await c.newPage();
    await p.clock.setFixedTime(new Date(2026, 11, 31, 10));
    await putEvents(p, list); let asked = 0; p.on("request", (r) => { if (/calendar\/events/.test(r.url())) asked++; });
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
    const look = () => p.evaluate(() => { const box = document.querySelector(".cal-agenda"), top = box.getBoundingClientRect().top, d = [...box.querySelectorAll(".ca-day")].find((e) => e.getBoundingClientRect().bottom > top + 12);
      return [document.querySelector(".cal-title .sr-only").textContent.trim(), new Date(+d.dataset.day).toLocaleDateString(undefined, { month: "long", year: "numeric" }), Math.round(d.getBoundingClientRect().top - top)]; });
    // (at rest: 1.2 seconds without asking for more. It may read one stretch more once it has arrived; it may not go on)
    const asksOn = async () => { for (let i = 0, n; ; i++) { n = asked; await p.waitForTimeout(1200); if (asked === n || i === 5) return asked - n; } };
    asked = 0; await tabOf(p, "List").click(); await rest(p);
    const opening = asked, still = await asksOn(), open = await look(), bad = [];
    if (still || open.join() !== "December 2026,December 2026,0") bad.push(`opened: ${open.join(", ")}, ${opening} asked, then ${still} more`);
    // the last rows gone to without a key or a finger (a screen reader does that): it stays there, and reads on
    if (what === "weekly") for (const [how, back] of [["focus", 1], ["focus", 3], ["scrollIntoView", 1]]) {
      await p.locator(".cal").focus(); await p.keyboard.press("t"); await rest(p); await asksOn();
      const n = asked, was = await p.evaluate(([how, back]) => { const e = [...document.querySelectorAll(".cal-agenda .ca-ev")].at(-back); window.wentTo = e; e[how](); return document.querySelector(".cal-agenda").scrollTop; }, [how, back]);
      await rest(p); await asksOn();
      const [sees, now] = await p.evaluate(() => { const l = document.querySelector(".cal-agenda"), b = l.getBoundingClientRect(), r = window.wentTo.getBoundingClientRect(); return [window.wentTo.isConnected && r.top >= b.top - 1 && r.bottom <= b.bottom + 1, Math.round(l.scrollTop)]; });
      if (!sees || asked === n) bad.push(`${how} on row ${back} from the end: ${sees ? "in sight" : "gone from sight"} (${Math.round(was)} to ${now}), ${asked - n} asked`);
    }
    for (const wait of [60, 250, 500]) {
      await p.locator(".cal").focus(); await p.keyboard.press("t"); await rest(p);
      for (let i = 0; i < 5; i++) { await p.locator(".cal-next").click(); await p.waitForTimeout(wait); }
      await rest(p); const more = await asksOn(), at = await look();
      if (more || at.join() !== "May 2027,May 2027,0") bad.push(`5 presses ${wait} ms apart: ${at.join(", ")}, still asking ${more}`);
    }
    res(!bad.length, `${w} by ${h}, List with ${what === "four" ? "4" : what} events rests on today (${opening} asked) and goes where the arrow says${bad.length ? `: ${bad.join("; ")}` : ""}`);
    await c.close();
  }
}

// List while the server doesn't answer: there is little to show, and still today is at the top, whatever was looked at
// first; the list then stays as long as it is; and so it is when the server is back
async function listNoServer(b) {
  const ways = [["after the other views", ["Month", "Week", "Day", "List"], 31], ["at once", ["List"], 16], ["from the start", [], 31]];
  for (const [w, h] of [[360, 760], [1280, 800], [2560, 1440]]) {
    const bad = [];
    for (const [way, tabs, d] of ways) {
      const c = await b.newContext({ ...(w === 360 ? devices["Pixel 7"] : {}), viewport: { width: w, height: h }, ...PAGE }), p = await c.newPage(), no = (r) => r.abort();
      await p.clock.setFixedTime(new Date(2026, 11, d, 10));
      if (!tabs.length) await p.addInitScript(() => localStorage.setItem("calendar:view", "agenda"));
      await p.route(/\/api\/calendar\//, no);
      const look = () => p.evaluate(() => { const l = document.querySelector(".cal-agenda"), days = [...l.querySelectorAll(".ca-day")]; return { top: Math.round(l.querySelector(".ca-day.today").getBoundingClientRect().top - l.getBoundingClientRect().top), last: days.at(-1).dataset.day, n: days.length }; });
      await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
      if (tabs.length) await p.locator(".cal-note.bad").waitFor({ timeout: 25000 });
      for (const t of tabs) { await tabOf(p, t).click(); await rest(p); }
      await rest(p); const open = await look();
      await p.waitForTimeout(3000); const later = await look();
      if (open.top || later.top || later.n !== open.n || later.last !== open.last) bad.push(`${way}, day ${d}: ${open.top}px, then ${later.top}px, ${open.n} and ${later.n} rows`);
      if (way === "after the other views") { await p.unroute(/\/api\/calendar\//, no); await p.locator(".cal-note.bad").waitFor({ state: "detached", timeout: 25000 }); await rest(p); const back = await look(); if (back.top) bad.push(`${way}, day ${d}: ${back.top}px once the server is back`); }
      await c.close();
    }
    res(!bad.length, `${w} by ${h}, List while the server doesn't answer: today at the top, and no reading on${bad.length ? `: ${bad.join("; ")}` : ""}`);
  }
}

// An event past midnight says when it ends on its second day; Escape while dragging an event puts it back and letting go
// opens nothing, however late
async function overnightAndEscape(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage();
  await p.clock.install({ time: new Date(2026, 11, 30, 10) });
  await putEvents(p, (d) => [{ title: "Party", at: d + 21 * H, end: d + 26 * H }, { title: "Walk", at: d + 11 * H, end: d + 12 * H }]);
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
  const until = /^Until 0?2:00/;
  await tabOf(p, "List").click(); await rest(p);
  const list = await p.locator(".ca-ev", { hasText: "Party" }).locator(".ca-t").allInnerTexts();
  await tabOf(p, "Week").click(); await rest(p);
  const week = await p.locator(".wk-ev", { hasText: "Party" }).evaluateAll((l) => l.map((e) => e.getAttribute("aria-label").replace("Party, ", "")));
  res(list.length === 2 && !until.test(list[0]) && until.test(list[1]) && week.length === 2 && until.test(week[1]), `desktop: an event past midnight says when it ends on its second day (list ${list.join(" / ")}; week ${week.join(" / ")})`);
  for (const [v, sel] of [["Week", ".wk-ev"], ["Month", ".cal-view .mg-ev"]]) {
    await tabOf(p, v).click(); await rest(p);
    const e = await p.locator(sel, { hasText: "Walk" }).first().boundingBox();
    await p.mouse.move(e.x + 20, e.y + 8); await p.mouse.down(); await p.mouse.move(e.x + 20, e.y + 60, { steps: 5 });
    const held = await p.evaluate(() => document.documentElement.classList.contains("cal-dragging"));
    await p.keyboard.press("Escape"); await p.mouse.move(e.x + 20, e.y + 8); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(400);
    const quiet = !(await p.locator(".cal-panel").count());
    await p.locator(sel, { hasText: "Walk" }).first().click(); await rest(p);
    res(held && quiet && (await p.locator(".cal-panel").count()) === 1, `desktop, ${v}: Escape while dragging an event, then letting go, opens nothing${held ? "" : " (it wasn't dragged)"}; a press still opens it`);
    await p.keyboard.press("Escape"); await rest(p);
  }
  await c.close();
}

// Another view chosen (a key) while an event is dragged: one let go of just before still moves, one still held stays where it
// was, and the page isn't left as if something were dragged.
async function viewDuringDrag(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage();
  await p.clock.install({ time: new Date(2026, 11, 30, 10) }); // (a Wednesday: the day after is in the same week)
  await putEvents(p, (d) => [wholeDay("Fair", d), { title: "Walk", at: d + 11 * H, end: d + 12 * H }]);
  const sent = [];
  await p.route(/\/api\/calendar\//, (r) => { if (r.request().method() === "GET") return r.fallback(); sent.push(r.request().method()); return r.fulfill({ json: { ok: true } }); });
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
  const pick = async (sel, title, dx, dy) => {
    const e = await p.locator(sel, { hasText: title }).first().boundingBox();
    await p.mouse.move(e.x + 20, e.y + 8); await p.mouse.down(); await p.mouse.move(e.x + 20 + dx, e.y + 8 + dy, { steps: 5 });
    return p.evaluate(() => document.documentElement.classList.contains("cal-dragging"));
  };
  const left = () => p.evaluate(() => document.documentElement.classList.contains("cal-dragging") || !!document.querySelector(".day-ghost, .wk-ghost"));
  for (const [v, sel, col, key] of [["Week", ".wk-adbars .mg-ev", ".wk-col", "m"], ["Month", ".cal-view .mg-ev", ".cal-view .mg-day", "w"]]) {
    await tabOf(p, v).click(); await rest(p);
    const w = (await p.locator(col).first().boundingBox()).width, n = sent.length;
    const held = await pick(sel, "Fair", w, 0);
    await p.mouse.up(); await p.keyboard.press(key); await rest(p);
    res(held && sent.length === n + 1 && !(await left()), `desktop, ${v}: a whole-day event let go on another day moves, also when another view is chosen at once (${held ? "" : "not dragged, "}${sent.length - n} sent)`);
  }
  for (const [sel, title, key] of [[".wk-ev", "Walk", "m"], [".wk-ev", "Walk", "d"], [".wk-ev", "Walk", "ArrowRight"], [".wk-adbars .mg-ev", "Fair", "m"], [".wk-adbars .mg-ev", "Fair", "d"], [".wk-adbars .mg-ev", "Fair", "ArrowRight"]]) {
    await p.reload(); await p.locator(".cal-views").waitFor({ timeout: 15000 });
    await tabOf(p, "Week").click(); await rest(p);
    const n = sent.length, held = await pick(sel, title, 0, sel === ".wk-ev" ? 60 : 12);
    await p.keyboard.press(key); await p.waitForTimeout(300);
    const still = await left(); await p.mouse.up(); await rest(p);
    const open = await p.locator(".cal-panel").count();
    res(held && !still && !open && sent.length === n, `desktop, Week: ${key} while ${title} is held lets go of it${held ? "" : " (it wasn't dragged)"}${still ? " (the page still looks dragged)" : ""}${open ? " (an event opened)" : ""} (${sent.length - n} sent)`);
  }
  await c.close();
}

// The hours open at the same place whether the events are there already or come late (whole-day events leave them less room),
// also when the page gets taller for a moment before they come (the browser then moves the hours, as it did by itself with
// some fonts while the top bar was measured). Scrolled by the person meanwhile, they stay there.
async function hoursOpenLate(b) {
  const at = {}, left = {}; // left: where the person left them
  for (const late of ["", "late", "taller", "scrolled"]) {
    const c = await b.newContext(PHONE), p = await c.newPage();
    await p.clock.install({ time: new Date(2026, 11, 30, 19) });
    await putEvents(p, (d) => [...[1, 2, 3, 4, 5].map((n) => wholeDay(`Fair ${n}`, d)), { title: "Dinner", at: d + 17 * H, end: d + 21 * H }]);
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
    const hours = async () => { await p.locator(".wk-ev", { hasText: "Dinner" }).first().waitFor(); await rest(p); return p.locator(".wk-grid").evaluate((g) => Math.round(g.scrollTop)); };
    for (const v of ["Week", "Day"]) {
      await tabOf(p, v).click(); await rest(p); // (what it opens in from here on is this view)
      if (late) {
        let come; const held = new Promise((ok) => (come = ok)), grid = p.locator(".wk-grid"), top = () => grid.evaluate((g) => g.scrollTop);
        await p.route(/\/api\/calendar\/events\?/, async (r) => { await held; await r.fallback(); }); await p.reload();
        await p.waitForFunction(() => document.querySelector(".wk-grid")?.scrollTop > 0); await p.waitForTimeout(500); // (the page drawn; it never rests while the events are awaited)
        const { width, height } = p.viewportSize(), was = await top();
        if (late === "taller") { await p.setViewportSize({ width, height: height + 60 }); await p.waitForFunction((t) => document.querySelector(".wk-grid").scrollTop < t - 20, was); await p.setViewportSize({ width, height }); await p.waitForTimeout(200); }
        if (late === "scrolled") { await grid.hover(); await p.mouse.wheel(0, -200); await p.waitForFunction((t) => document.querySelector(".wk-grid").scrollTop < t - 100, was); await p.waitForTimeout(300); left[v] = Math.round(await top()); }
        come();
      }
      else { await tabOf(p, "Month").click(); await rest(p); await tabOf(p, v).click(); }
      (at[v] ??= []).push(await hours());
    }
    await c.close();
  }
  for (const [v, [there, late, taller, scrolled]] of Object.entries(at)) {
    res(there > 0 && there === late, `phone, ${v}: the hours open at the same place when the events come late (${there} / ${late} px)`);
    res(there > 0 && there === taller, `phone, ${v}: also when the page was taller for a moment before they came (${there} / ${taller} px)`);
    res(left[v] > 0 && left[v] === scrolled, `phone, ${v}: scrolled before the events come, the hours stay there (${left[v]} / ${scrolled} px)`);
  }
}

// The keyboard keeps its place: Tab stays inside what is open, and closed, the focus is back on what opened it. And what a
// screen reader goes by has its name: the + button, the main area, the period as a heading, the date picker's weeks.
async function keyboardPlace(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage();
  await putEvents(p, (d) => Array.from({ length: 60 }, (_, i) => ({ title: `Walk ${i}`, at: d + (i >> 2) * 24 * H + (8 + i % 4) * H, end: d + (i >> 2) * 24 * H + (9 + i % 4) * H })));
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
  await p.keyboard.press("Tab");
  const at = () => p.evaluate(() => { const e = document.activeElement; return e.getAttribute("aria-label") || e.textContent.trim().slice(0, 40) || e.className || e.tagName; });
  const stays = async (sel, n = 60) => { let out = 0; for (const key of ["Tab", "Shift+Tab"]) for (let i = 0; i < n; i++) { await p.keyboard.press(key); if (!(await p.evaluate((s) => !!document.activeElement.closest(s), sel))) out++; } return out; };
  for (const [name, button, box] of [["Settings", ".cal-set", ".set"], ["Quick settings", ".cal-quick", ".qs"], ["the date picker", ".cal-title button", ".pdp"], ["the week review", ".cal-wrev", ".wr"]]) {
    await p.locator(button).focus(); await p.keyboard.press("Enter"); await p.locator(box).waitFor(); await rest(p);
    const out = await stays(box);
    await p.keyboard.press("Escape"); await rest(p);
    const back = await p.evaluate((s) => document.activeElement === document.querySelector(s), button);
    res(!out && back, `desktop: Tab stays in ${name} (${out} of 120 outside it), and Escape goes back to its button${back ? "" : ` (${await at()})`}`);
  }
  await p.locator(".cal").focus(); await p.keyboard.press("a"); await rest(p);
  const ev = p.locator(".cal-agenda .ca-ev").nth(40), name = await ev.innerText();
  await ev.focus(); await p.keyboard.press("Enter"); await p.locator(".cal-panel").waitFor(); await rest(p);
  await p.keyboard.press("Escape"); await rest(p);
  res(await ev.evaluate((e) => e === document.activeElement), `desktop, List: closing an event goes back to it (${name.replace(/\s+/g, " ")}; at ${await at()})`);
  await p.locator(".cal").focus(); await p.keyboard.press("m"); await rest(p);
  await p.locator('.cal-view .mg-day[tabindex="0"]').focus(); await p.keyboard.press("Enter"); await rest(p);
  res(await p.evaluate(() => document.activeElement.matches(".wk-head")), `desktop: Enter on a day of the month goes to that day's heading (${await at()})`);
  await p.goBack(); await rest(p);
  res(await p.evaluate(() => document.activeElement.matches(".mg-day")), `desktop: Back goes to a day of the month (${await at()})`);
  for (const [w, h] of [[1280, 800], [700, 800], [390, 800]]) {
    await p.setViewportSize({ width: w, height: h }); await rest(p);
    await p.locator(".cal-title button").click(); await p.locator(".pdp").waitFor();
    const n = [await p.getByRole("main").count(), await p.getByRole("heading", { level: 2 }).getByRole("button").count(), await p.getByRole("dialog").getByRole("row").count(), await p.getByRole("dialog").getByRole("row").first().getByRole("gridcell").count()];
    await p.keyboard.press("Escape"); await rest(p);
    const plus = await p.getByRole("button", { name: "New event", exact: true }).and(p.locator(".cal-new")).count();
    res(n.join() === "1,1,6,7" && plus === 1, `${w} wide: the + button's name, one main area, the period's heading with its button, six weeks of seven days (${plus}; ${n.join(", ")})`);
  }
  await c.close();
}

// The sign-in ends while an event is being written: the sign-in screen says that one wasn't saved, not which, and its X
// can be pressed. On a phone, a pop-up leaves the drawer's Settings button free.
async function signInEnds(b) {
  for (const [name, page] of [["desktop", DESK], ["phone", PHONE]]) {
    const c = await b.newContext({ ...page, ...PAGE }), p = await c.newPage();
    const write = async () => { await p.locator(".cal").focus(); await p.keyboard.press("n"); await p.locator(".cp-name").fill("Secret plan"); await rest(p); };
    await putEvents(p, () => []); await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
    if (name === "phone") {
      await write(); await p.locator(".cp-name").press("Escape"); await p.locator(".toast").waitFor(); await p.locator(".cal-sidebtn").click(); await rest(p);
      const free = await p.evaluate(() => Math.round(document.querySelector(".cal-appset").getBoundingClientRect().top - document.querySelector(".toast").getBoundingClientRect().bottom));
      res(free >= 0, `phone: a pop-up leaves the drawer's Settings button free (${free}px between)`);
      await p.keyboard.press("Escape"); await rest(p);
    }
    await write();
    await p.route(/\/api\/(?!auth)/, (r) => r.fulfill({ status: 401, json: { error: "sign-in" } }));
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await p.locator(".gate").waitFor({ timeout: 15000 }); await rest(p);
    const said = await p.locator("body").innerText();
    await p.locator(".toast .t-x").first().click({ timeout: 3000 }).catch(() => {});
    await p.locator(".toast").first().waitFor({ state: "detached", timeout: 3000 }).catch(() => {}); // (it fades out)
    res(!/Secret plan/.test(said) && /An event wasn't saved/.test(said) && !(await p.locator(".toast").count()), `${name}: signed out with an event open, the sign-in screen says one wasn't saved, without its name, and the note can be put away`);
    await c.close();
  }
}

// The note that the server can't be reached goes by itself soon after the server is back
async function serverBack(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage(), no = (r) => r.abort();
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
  await p.route(/\/api\//, no); await p.reload();
  const note = p.locator(".cal-note.bad"); await note.waitFor({ timeout: 25000 });
  await p.unroute(/\/api\//, no);
  const t0 = Date.now(); await note.waitFor({ state: "detached", timeout: 25000 }).catch(() => {});
  res(Date.now() - t0 < 20000, `desktop: the "can't reach" note is gone ${Math.round((Date.now() - t0) / 1000)}s after the server is back`);
  await c.close();
}

// A list of very many events: only the days near the screen are drawn, every one of them is there, and going to a day
// still puts it at the top, whatever the size of the text
async function longList(b) {
  for (const [name, page, big] of [["desktop", DESK, 1], ["phone", PHONE, 1], ["phone, larger text", PHONE, 1.3]]) {
    const c = await b.newContext(page), p = await c.newPage();
    await putEvents(p, (d) => Array.from({ length: 6000 }, (_, i) => { const at = d + (Math.floor(i / 60) - 45) * 24 * H + (6 + i % 16) * H; return { title: `Event ${i}`, where: i % 3 ? null : `Room ${i}`, at, end: at + H / 2 }; }));
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 }); await rest(p);
    if (big > 1) await p.addStyleTag({ content: `html { --fs-body: ${14 * big}px !important; --fs-small: ${12.5 * big}px !important; }` });
    await tabOf(p, "List").click(); await rest(p);
    const top = () => p.evaluate(() => { const b = document.querySelector(".cal-agenda").getBoundingClientRect().top, d = [...document.querySelectorAll(".ca-day")].find((e) => e.getBoundingClientRect().bottom > b + 12);
      const now = new Date(), day = +d.dataset.day, is = (...x) => day === new Date(...x).getTime();
      return `${is(now.getFullYear(), now.getMonth(), now.getDate()) ? "today" : is(now.getFullYear(), now.getMonth() + 1, 1) ? "next 1st" : new Date(day).toDateString()} ${Math.round(d.getBoundingClientRect().top - b)}`; });
    const opened = await top(), rows = await p.evaluate(() => { const l = [...document.querySelectorAll(".ca-ev")]; return [l.length, l.filter((e) => e.checkVisibility({ contentVisibilityAuto: true })).length]; });
    await p.locator(".cal").focus(); await p.keyboard.press("j"); await rest(p);
    const next = await top();
    res(opened === "today 0" && next === "next 1st 0" && rows[0] > 3000 && rows[1] < rows[0] / 3, `${name}: a list of ${rows[0]} events draws ${rows[1]}, opens on today (${opened}) and the arrow goes to the next month's 1st (${next})`);
    await c.close();
  }
}

// Settings > Calendars: a link that can't be used says so where it was typed; an emptied name comes back; Remove's second
// press is only there for a moment
async function calendarList(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, ...PAGE }), p = await c.newPage();
  // (two calendars put in the server's answer, one whose server has a new certificate)
  const cert = { error: "cert", fingerprint: "AB:CD:EF", name: "home.example" };
  await p.route(/\/api\/calendar\/sources(\?|$)/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), sources: [{ id: "one", kind: "dav", name: "Home", color: 9, writable: true, hidden: false }, { id: "two", kind: "dav", name: "Work", color: 3, writable: true, hidden: false, host: "home.example", problem: "cert-changed" }] } });
  });
  let trusted = 0;
  await p.route(/\/api\/calendar\/sources\/cert/, async (route) => { await new Promise((ok) => setTimeout(ok, 300)); return route.request().postDataJSON()?.trust && trusted++ ? route.fulfill({ json: { ids: ["two"] } }) : route.fulfill({ status: 409, json: cert }); });
  await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
  await p.locator(".cal-cals").click(); await p.locator(".cs-sec .seg button", { hasText: "Web link" }).click();
  await p.locator(".cs-form input").nth(1).fill("not a link"); await p.locator(".cs-form .btn.filled").click();
  await p.locator(".srv-err").waitFor({ timeout: 10000 }).catch(() => {});
  const err = await p.evaluate(() => { const e = document.querySelector(".srv-err"); if (!e) return null; const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + 4, r.top + r.height / 2); return { seen: e.contains(at), form: !!e.closest(".cs-form"), text: e.textContent }; });
  res(!!err?.seen && err.form, `desktop: a link that can't be added says so in its form, in sight (${JSON.stringify(err)})`);
  const row = p.locator(".cs-row").first();
  if (!(await row.count())) { skip("desktop: an emptied calendar name comes back, and Remove asks again (no calendars)"); await c.close(); return; }
  const name = row.locator(".cs-name input"), was = await name.inputValue(), after = [];
  for (const v of ["", "   "]) { await name.fill(v); await name.press("Tab"); await rest(p); after.push(await name.inputValue()); }
  res(after.every((v) => v === was), `desktop: a calendar's name left empty comes back (${JSON.stringify(after)})`);
  // the new certificate, trusted from the keyboard: the focus stays in its calendar's row, when the server says no too
  const two = p.locator(".cs-row").nth(1), at = () => p.evaluate(() => { const e = document.activeElement; return e.closest(".cs-row") ? e.getAttribute("aria-label") || e.textContent.trim() : e.tagName; }), places = [];
  await two.getByRole("button", { name: "See the new certificate" }).focus(); await p.keyboard.press("Enter"); await rest(p); places.push(await at());
  const trust = two.getByRole("button", { name: "Trust this certificate" });
  for (let i = 0; i < 2; i++) { await trust.focus(); await p.keyboard.press("Enter"); await rest(p); places.push(await at()); }
  res(places.join() === "Certificate of home.example,Trust this certificate,Show Work", `desktop: a new certificate trusted, the focus stays with its calendar (${places.join(", ")})`);
  const rm = row.locator("button[aria-label^='Remove']"), armed = async () => /for good/.test(await rm.getAttribute("aria-label")), told = [];
  for (const [how, act] of [["after a while", async () => { await p.waitForTimeout(10000); if (!(await armed()) || !/again/.test(await p.locator("#cs-yours ~ [role=status]").innerText())) told.push("still asking, and said, at 10 seconds"); await p.waitForTimeout(2600); }], ["when the focus leaves", () => p.keyboard.press("Tab")], ["when something else is pressed", () => p.locator("#cs-yours").click()]]) {
    await rm.click(); const on = await armed(); await act(); await p.waitForTimeout(150);
    if (!on || (await armed())) told.push(how);
  }
  res(!told.length, `desktop: Remove asks for 10 seconds and more, says so to a screen reader, and goes back by itself after that, when the focus leaves and when something else is pressed${told.length ? ` (not ${told.join(", not ")})` : ""}`);
  await c.close();
}

async function pullTurn(p) {
  const c = await p.context().newCDPSession(p);
  const t = (type, y) => c.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 200, y }] });
  const ang = () => p.evaluate(() => {
    const e = document.querySelector(".cal-pull"); if (!e) return 0;
    const rot = (m) => { if (!m || m === "none") return 0; const v = m.match(/matrix\(([^)]+)\)/)[1].split(",").map(Number); return Math.atan2(v[1], v[0]) * 180 / Math.PI; };
    return rot(getComputedStyle(e).transform) + rot(getComputedStyle(e.querySelector("svg")).transform);
  });
  await t("touchStart", 120);
  for (let y = 130; y <= 700; y += 15) { await t("touchMove", y); await p.waitForTimeout(16); }
  let prev = await ang(), back = 0;
  await t("touchEnd");
  for (let i = 0; i < 25; i++) { await p.waitForTimeout(16); const a = await ang(); let d = a - prev; while (d > 180) d -= 360; while (d < -180) d += 360; if (d < -1) back++; prev = a; }
  res(back === 0, `phone: the refresh icon never winds back when the pull is let go (${back} frames back)`);
  await rest(p);
}

// RULE (R): a day reached in Day or Week view isn't marked as picked when Month comes back; only today's mark shows
async function noCarriedDay(p, name) {
  const tab = (v) => p.locator(".cal-views [role=tab]", { hasText: v === "Week" ? /Week|3 days/ : new RegExp(`^${v}$`) }).first();
  for (const v of ["Day", "Week"]) {
    await tab(v).click(); await rest(p);
    for (let i = 0; i < 3; i++) { await p.locator(".cal-next").click(); await p.waitForTimeout(150); }
    await tab("Month").click(); await rest(p);
    if (!(await p.locator(".cal-view .mg-day").count())) return skip(`${name}: Month marks no day as picked (no month on show)`);
    const n = await p.locator(".cal-view .mg-day.sel, .cal-daylist").count();
    res(n === 0, `${name}: after ${v} view moves on, Month marks no day as picked (${n})`);
  }
  await p.locator(".cal-today").first().click().catch(() => {});
}

// Settings on a narrow phone (360 wide): no choice's words spill past its button, nothing runs off the screen (R)
async function settingsFit(p) {
  const was = p.viewportSize();
  await p.setViewportSize({ width: 360, height: 760 });
  await p.keyboard.press("Control+,"); await rest(p);
  for (const n of await p.locator(".set-navb").allInnerTexts()) {
    await p.locator(".set-navb", { hasText: n.trim() }).first().click(); await rest(p);
    const bad = await p.evaluate(() => [...document.querySelectorAll(".set .seg > button, .set .srow, .set .set-card")]
      .filter((e) => (e.matches(".seg > button") && !e.closest("[role=tablist]") && e.scrollWidth > e.clientWidth + 1) || e.getBoundingClientRect().right > innerWidth + 1)
      .map((e) => e.textContent.trim().slice(0, 24)));
    res(!bad.length, `phone, 360 wide, Settings > ${n.trim()}: everything fits${bad.length ? " (" + bad.join(", ") + ")" : ""}`);
    const tabsOff = await p.evaluate(() => { const nav = document.querySelector(".set-nav"); return nav.scrollWidth > nav.clientWidth + 1 || [...nav.querySelectorAll(".set-navb")].some((b) => { const r = b.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }); });
    res(!tabsOff, `phone, 360 wide, Settings > ${n.trim()}: every page's tab in sight, none cut at the edges`);
  }
  await p.keyboard.press("Escape"); await rest(p);
  await p.setViewportSize(was);
}

// Phone: hiding a day's list, each day's dots turn into its event rows as the days grow (R): the rows widen out of the
// dots while the days are still growing, the names come in last, and all is done as the days are, nothing after
async function hideDaySmooth(p) {
  const days = p.locator(".cal-view .mg-day:not(.out)");
  if (await days.count()) { await days.nth(10).click(); await rest(p); }
  if (!(await p.locator(".dl-hide").count())) return skip("phone: hiding a day's list (no day to open)");
  const f = await p.evaluate(() => new Promise((done) => {
    const d = [...document.querySelectorAll(".cal-view .mg-day")].find((x) => x.querySelector(".mg-ev") && x.getBoundingClientRect().height > 0);
    if (!d) return done(null);
    const ev = d.querySelector(".mg-ev"), b = ev.querySelector("b"), out = [];
    // (how much of the row is drawn: cut to the dot's size as it starts, R, then all of it)
    const read = (now) => { const c = getComputedStyle(ev), w = ev.getBoundingClientRect().width, cut = /inset\(([\d.]+)px ([\d.]+)px/.exec(c.clipPath), t = cut && w ? (w - 2 * +cut[2]) / w : 1;
      out.push([d.getBoundingClientRect().height, c.visibility === "hidden" ? 0 : +c.opacity, t, c.visibility === "hidden" ? 0 : +c.opacity * +getComputedStyle(b).opacity, now]); };
    read(0); document.querySelector(".dl-hide").click();
    const step = (t) => { read(t); if (out.length < 45) requestAnimationFrame(step); else done(out); };
    requestAnimationFrame(step);
  }));
  if (!f) { skip("phone: hiding a day's list, the dots turn into rows (no events to see)"); return; }
  const h0 = f[0][0], full = Math.max(...f.map((x) => x[0])), k = (h) => (h - h0) / Math.max(1, full - h0);
  const growing = f.filter((x) => k(x[0]) > 0.05 && k(x[0]) < 0.99);
  const widening = growing.some((x) => x[1] > 0.05 && x[2] < 0.95);
  const namesEarly = f.filter((x) => k(x[0]) < 0.5 && x[3] > 0.05).length;
  // (by the clock, not by the frame: a day can be at its last size a moment before the motion they share ends. Later than
  // 50 ms after that is what the eye sees as something still coming)
  const last = f.at(-1)[0], stopped = f[f.findLastIndex((x) => Math.abs(x[0] - last) > 0.01) + 1][4];
  const late = f.filter((x) => x[4] > stopped + 50 && (x[1] < 0.95 || x[3] < 0.95)).length;
  res(widening && namesEarly === 0 && late === 0, `phone: hiding a day's list, the dots turn into the rows as the days grow (${widening ? "rows widen as they grow" : "no rows while growing"}, ${namesEarly} frames of names early, ${late} frames late)`);
  await rest(p);
}

// Phone: a day with seven events. Hiding its list, every dot goes to its own place in one stack down the day's middle,
// none left behind or stuck (R, 0.4.20); then the week review closes with a drag down, and a pull from the top bar
// with a day open refreshes instead of doing nothing (R)
async function dotsOwnPlaces(p) {
  const day = p.locator(".cal-view .mg-day:not(.out)").filter({ has: p.locator(".mg-n", { hasText: /^21$/ }) }).first();
  await day.click(); await rest(p);
  const f = await p.evaluate(() => new Promise((done) => {
    const d = [...document.querySelectorAll(".cal-view .mg-day")].find((x) => x.querySelector(".mg-n")?.textContent.trim() === "21" && !x.classList.contains("out"));
    const out = [], read = () => { const c = d.getBoundingClientRect(), mid = c.left + c.width / 2;
      out.push([...d.querySelectorAll(".mg-pips > i")].map((i) => { const b = i.getBoundingClientRect(); return [b.left + b.width / 2 - mid, b.top - c.top, +getComputedStyle(i).opacity]; })); };
    read(); document.querySelector(".dl-hide").click();
    const step = () => { read(); if (out.length < 40) requestAnimationFrame(step); else done(out); };
    requestAnimationFrame(step);
  }));
  const n0 = f[0].length, same = f.every((x) => x.length === n0);
  // where they are when their rows take their place (the first frame they're all gone): each in the middle, one under
  // another; and each on its way there before that, none left where it was
  const at = f.findIndex((x) => x.length && x.every((d) => d[2] < 0.5)), last = f[at] ?? [];
  const mid = last.length > 1 && last.every((d) => Math.abs(d[0]) < 1.5), stacked = last.every((d, i) => !i || d[1] > last[i - 1][1] + 4);
  const moved = at > 1 && f[at - 1].every((d, i) => Math.hypot(d[0] - f[0][i][0], d[1] - f[0][i][1]) > 2);
  res(n0 >= 7 && same && mid && stacked && moved, `phone: seven events' dots each go to their own place in a stack down the day's middle (${n0} dots${same ? "" : ", some came or went"}${mid ? "" : ", not all in the middle"}${stacked ? "" : ", not one under another"}${moved ? "" : ", some stayed put"})`);
  await rest(p);
  // the week review: a drag down closes it
  const wr = p.locator(".cal-wrev").first();
  if (!(await wr.count())) skip("phone: the week review closes with a drag, and a pull with a day open (no calendars)");
  else {
    await wr.click(); await rest(p);
    const b = await p.locator(".wr-body").boundingBox(), cdp = await p.context().newCDPSession(p);
    const drag = async (x, y0, y1) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] }); for (let y = y0 + 12; y <= y1; y += 12) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }); await p.waitForTimeout(16); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
    await drag(b.x + 100, b.y + 80, b.y + 330); await rest(p);
    res(!(await p.locator(".wr").count()), "phone: a drag down closes the week review");
    // a day open: a pull from the top bar refreshes, and the day stays open
    await day.click(); await rest(p);
    await p.evaluate(() => { window.__pulled = 0; const o = window.fetch; window.fetch = (...a) => { if (String(a[0]).includes("calendar/events")) window.__pulled++; return o(...a); }; });
    const bar = await p.locator(".cal-bar").boundingBox();
    await drag(bar.x + bar.width / 2, bar.y + 10, bar.y + 260); await rest(p);
    const pulled = await p.evaluate(() => window.__pulled), open = await p.locator(".cal-daylist").count();
    res(pulled > 0 && open > 0, `phone: with a day open, a pull down from the top bar refreshes (${pulled} loads, the day ${open ? "still open" : "closed"})`);
    if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
  }
}

// Phone: the same day opened and closed again and again, slowly, quickly and cut short: every day's dots show each
// time it's open (R: after a few times the small month had no dots)
async function dotsEveryTime(p) {
  const tap = () => p.evaluate(() => [...document.querySelectorAll(".cal-view .mg-day:not(.out)")].find((x) => x.querySelector(".mg-n")?.textContent.trim() === "15")?.click());
  const hide = () => p.evaluate(() => document.querySelector(".dl-hide")?.click());
  const isOpen = () => p.evaluate(() => !!document.querySelector(".dl-hide"));
  const hidden = () => p.evaluate(() => { let all = 0, off = 0, why = "";
    for (const d of document.querySelectorAll(".cal-view .mg-day")) { const b = d.getBoundingClientRect(); if (!b.height || b.bottom < 0 || b.top > innerHeight) continue;
      for (const i of d.querySelectorAll(".mg-pips > i")) { all++; const r = i.getBoundingClientRect(), c = getComputedStyle(i); if (c.visibility !== "visible" || +c.opacity < 0.99 || !r.width) { off++; why = `${d.querySelector(".mg-n")?.textContent.trim()}: ${c.visibility} ${c.opacity} ${Math.round(r.width)} ${c.transform} grid ${d.closest(".mg").className} list ${!!document.querySelector(".cal-daylist")} pips ${getComputedStyle(i.parentElement).visibility}`; } } }
    return [all, off, why]; });
  let bad = 0, n = 0, seen = 0, last = "";
  for (let i = 0; i < 10; i++) {
    const wait = [700, 120, 40][i % 3];
    await tap(); await p.waitForTimeout(wait); await hide(); await p.waitForTimeout(wait);
    // (then it's left to settle, and opened if it ended up closed: a quick tap may be the one that counts)
    await rest(p);
    for (let t = 0; t < 3 && !(await isOpen()); t++) { await tap(); await rest(p); }
    const [all, off, why] = await hidden(); n++; seen = Math.max(seen, all); if (!all || off) { bad++; if (!last) last = `${i}: ${off} of ${all}, ${why}`; }
    await hide(); await rest(p);
  }
  if (!seen) { skip("phone: a day opened and closed 10 times (no events to see)"); return; }
  res(bad === 0, `phone: a day opened and closed 10 times, slowly, quickly and cut short: its dots show every time (${bad} of ${n} times some hidden${last ? ", first: " + last : ""})`);
}

// Phone: a finger drags an open day's list down slowly, 2px a move, and back up without letting go: the month follows
// it evenly, every move, with no jump as it starts and no week moving in steps (R: "like it moves a few pixels at a
// time"). A phone sends no moves for the first few pixels, then one far along.
async function slowDragEven(p) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-view .mg-day:not(.out)")].find((x) => x.querySelector(".mg-n")?.textContent.trim() === "15")?.click());
  await rest(p);
  if (!(await p.locator(".cal-daylist header").count())) { skip("phone: a slow drag (no day list)"); return; }
  const cdp = await p.context().newCDPSession(p), hd = await p.locator(".cal-daylist header").boundingBox(), x = hd.x + 60, y0 = hd.y + 10;
  const look = () => p.evaluate(() => { const b = document.querySelector(".cal-view .mg-body"), t = b.getBoundingClientRect().top;
    const days = [...b.querySelectorAll(".mg-day")].filter((d) => d.getBoundingClientRect().top >= t - 1);
    return [b.getBoundingClientRect().height, days[days.length > 35 ? 35 : days.length - 1]?.getBoundingClientRect().bottom ?? 0]; });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
  const f = [await look()];
  const go = async (dy) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + dy }] }); await p.waitForTimeout(20); f.push(await look()); };
  await go(16); for (let dy = 18; dy <= 70; dy += 2) await go(dy); for (let dy = 68; dy >= 24; dy -= 2) await go(dy);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await rest(p);
  const jump = f[1][0] - f[0][0];
  const steps = f.slice(2).map((v, i) => [Math.abs(v[0] - f[i + 1][0]), Math.abs(v[1] - f[i + 1][1])]);
  const uneven = steps.filter(([h, w]) => Math.abs(h - 2) > 0.6 || Math.abs(w - 2) > 0.9).length;
  res(jump <= 8 && uneven === 0, `phone: a slow drag on a day's list, the month follows every move evenly (starts ${jump.toFixed(1)}px on, ${uneven} of ${steps.length} moves uneven)`);
  if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
}

// Phone: a finger drags the day's list down and lets go: the month carries on from where it was, at the finger's
// speed, with no wait and no rush (R: "it doesn't just continue on from where i let go"). The finger is driven in the
// page, one move a frame, 12px each.
async function letGoSmooth(p) {
  const days = p.locator(".cal-view .mg-day:not(.out)");
  if (await days.count()) { await days.nth(10).click(); await rest(p); }
  if (!(await p.locator(".dl-hide").count())) return skip("phone: letting go of a drag on the day's list (no day to open)");
  const r = await p.evaluate(() => new Promise((done) => {
    const head = document.querySelector(".cal-daylist header, .dl header"), body = () => document.querySelector(".cal-view .mg-body");
    if (!head || !body()) return done(null);
    const b0 = head.getBoundingClientRect(), x = b0.left + 40, y0 = b0.top + b0.height / 2;
    const fire = (type, y) => { const t = new Touch({ identifier: 1, target: head, clientX: x, clientY: y }), on = type === "touchend" ? [] : [t];
      head.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: on, targetTouches: on, changedTouches: [t] })); };
    const f = []; let i = 0, rel = -1;
    fire("touchstart", y0);
    const step = (t) => {
      f.push([t, body()?.getBoundingClientRect().height ?? 0]);
      if (rel < 0) { i++; fire("touchmove", y0 + i * 12); if (i * 12 >= 200) { rel = f.length; fire("touchend", y0 + i * 12); } }
      if (rel < 0 || f.length < rel + 30) requestAnimationFrame(step); else done({ f, rel });
    };
    requestAnimationFrame(step);
  }));
  if (!r) { skip("phone: letting go of a drag on the day's list (no list)"); return; }
  // speeds in px per ms over two frames (by the frames' own times: the test browser drops some), the finger's just
  // before the let-go, the month's right after it (then it may speed up on its own way to the full screen)
  const v = (k) => (r.f[k + 2][1] - r.f[k][1]) / Math.max(1, r.f[k + 2][0] - r.f[k][0]);
  const finger = v(r.rel - 4), after = [0, 1, 2, 3].map((k) => v(r.rel - 1 + k));
  const back = r.f.slice(r.rel - 1, r.rel + 25).some(([, h], k, a) => k && h < a[k - 1][1] - 0.5), still = after[0] < 0.01;
  const rush = Math.max(...after) / finger;
  res(!back && !still && rush <= 2.2, `phone: letting go of a drag, the month carries on at the finger's speed (right after it: ${rush.toFixed(1)} times the finger's${back ? ", went back" : ""}${still ? ", waited" : ""})`);
  await rest(p);
}

// The sidebar's bottom row (Settings, light or dark) is always in view at the bottom, however short the window: only
// the list above it scrolls (R)
async function sideFoot(p, name, phone) {
  if (phone) { await p.locator(".cal-sidebtn").click(); await rest(p); }
  const m = await p.evaluate(() => {
    const side = document.querySelector(".cal-side"), foot = document.querySelector(".cal-side-foot"), list = document.querySelector(".cal-side-list");
    if (!side || !foot || !list) return null;
    const s = side.getBoundingClientRect(), f = foot.getBoundingClientRect();
    list.scrollTop = list.scrollHeight;
    const after = foot.getBoundingClientRect();
    return { gap: s.bottom - f.bottom, moved: Math.abs(after.top - f.top), scrolls: getComputedStyle(side).overflowY === "hidden" };
  });
  res(!!m && m.gap >= 0 && m.gap < 40 && m.moved < 1 && m.scrolls, `${name}: the sidebar's row with Settings stays at its bottom${m ? ` (${m.gap.toFixed(0)}px from the bottom)` : ""}`);
  if (phone) { await p.keyboard.press("Escape"); await rest(p); if (await p.locator(".cal-side.open").count()) await p.locator(".cal-side-top .ib").click(); await rest(p); }
}

// R: scrolling the month a week at a time, every other week a double line under the weekday names. With the display
// scaled (125%, 150%), weeks that weren't a whole number of the screen's pixels came to rest half a pixel off every
// other time. Scrolled a week at a time, the line under the weekday names must look the same, pixel for pixel, at
// every stop (the days' own shading and numbers hidden, so only the lines are compared).
async function sameLineEachWeek(b) {
  for (const [dpr, name] of [[1.25, "125%"]]) {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dpr });
    await p.goto(U); await p.locator(".cal-views").waitFor({ timeout: 15000 });
    const body = p.locator(".cal-view .mg.scroll .mg-body");
    if (!(await body.count())) { skip(`desktop at ${name}: the line under the weekday names (no calendars)`); await p.close(); continue; }
    await p.addStyleTag({ content: ".mg-day, .mg-day * { background: none !important; color: transparent !important; } .mg-day > * { visibility: hidden !important; }" });
    const looks = new Set();
    for (let i = 0; i < 4; i++) {
      const box = await body.boundingBox();
      await p.mouse.move(box.x + 300, box.y + 200); await p.mouse.wheel(0, 100); await p.mouse.move(2, 2);
      await rest(p);
      const shot = await p.screenshot({ clip: { x: box.x + 40, y: box.y - 3, width: 1, height: 9 } });
      looks.add(shot.toString("base64"));
    }
    res(looks.size === 1, `desktop at ${name}: the line under the weekday names looks the same at every week${looks.size > 1 ? ` (${looks.size} looks)` : ""}`);
  }
}

// A server of its own for a part that saves: Calendar with throw-away data, and one calendar with one event on the 14th that
// can be changed, on a small CalDAV server here. → { url, file: () → what is saved, slow(ms): how long it takes to read,
// fail(on): whether reading it fails, elsewhere(title): the event gets another title on another device,
// again(): the event is there as at the start, slowSave(ms), other: () → what is saved in a second calendar, Other, stop }
async function ownServer() {
  const { start } = await import("../test/server.js"), ends = [], d = new Date(new Date().getFullYear(), new Date().getMonth(), 14, 9);
  const stamp = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");
  let n = 1, late = 0, lateSave = 0, other = null, broken = false, text = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:one", `DTSTART:${stamp(d)}`, `DTEND:${stamp(+d + H)}`, "SUMMARY:Dentist", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const first = text;
  const dav = http.createServer((q, r) => { let body = ""; q.on("data", (x) => (body += x)); q.on("end", () => {
    const say = (code, out = "") => { r.writeHead(code, { etag: `"${n}"` }); r.end(out); };
    if (q.method === "REPORT" && broken) return say(500);
    if (q.method === "REPORT") { const b = q.url.startsWith("/b/"), text1 = b ? other : text, xml = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${text1 ? `<d:response><d:href>${b ? "/b" : "/w"}/one.ics</d:href><d:propstat><d:prop><d:getetag>"${n}"</d:getetag><c:calendar-data>${text1}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>` : ""}</d:multistatus>`; return setTimeout(() => say(207, xml), late); } // (as it was when asked)
    if (q.url === "/b/one.ics" && q.method === "PUT") return setTimeout(() => { other = body; say(201); }, lateSave);
    if (q.url === "/b/one.ics" && q.method === "GET" && other) return say(200, other);
    if (q.url !== "/w/one.ics" || !text) return say(404);
    if (q.method === "GET") return say(200, text);
    if (!["PUT", "DELETE"].includes(q.method)) return say(405);
    if (q.headers["if-match"] !== `"${n}"`) return say(412);
    text = body; n++; say(204);
  }); });
  await new Promise((ok) => dav.listen(0, "127.0.0.1", ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cal-smoke-"));
  fs.writeFileSync(path.join(dir, "calendar.json"), JSON.stringify({ holidaysChosen: true, sources: [{ id: "own", kind: "dav", name: "Own", color: 9, hidden: false, writable: true, url: `http://127.0.0.1:${dav.address().port}/w/`, dav: { server: null, user: "u", pass: "p" } },
    { id: "other", kind: "dav", name: "Other", color: 3, hidden: false, writable: true, url: `http://127.0.0.1:${dav.address().port}/b/`, dav: { server: null, user: "u", pass: "p" } }] }));
  const s = await start({ after: (end) => ends.push(end) }, { AUTH: "off" }, dir);
  return { url: `http://127.0.0.1:${s.port}/`, file: () => text, slow: (ms) => (late = ms), fail: (on) => (broken = on), again: () => { text = first; n++; }, slowSave: (ms) => (lateSave = ms), other: () => other,
    elsewhere: (title) => { text = text.replace(/SUMMARY:.*/, `SUMMARY:${title}`); n++; }, stop: async () => { await s.stop(); ends.forEach((end) => end()); dav.close(); dav.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

// R: after changing an event and pressing Save, the event stays open, showing it as it is now (it closed before), and the
// calendar has it
async function editKeepsOpen(p, name, phone, own) {
  const now = "Dentist (moved)", panel = p.locator(".cal-panel");
  if (phone) await p.locator(".cal-view .mg-day:not(.out)").nth(13).click();
  await p.locator(phone ? ".cal-daylist .dl-ev" : ".cal-view .mg-ev", { hasText: "Dentist" }).first().click();
  await panel.locator(".cp-main", { hasText: "Change" }).click();
  await panel.locator("input").first().fill(now);
  await panel.locator("button", { hasText: /^Save$/ }).first().click();
  const shown = await panel.locator("h2", { hasText: now }).waitFor({ timeout: 15000 }).then(() => true, () => false);
  await rest(p); // (the form is still there for a moment as it leaves)
  res(shown && (await panel.locator("h2").allInnerTexts()).join() === now && !(await panel.locator("input").count()), `${name}: after Save the changed event stays open, as it is now`);
  res(own.file().includes(`SUMMARY:${now}`), `${name}: and the change is in the calendar`);
}

// The month's "Dentist": watch(), then seen() says what the month said, and drag(day) takes it to another day (a finger holds it first)
function monthDrags(p, touch = false) {
  // what the month says, frame by frame, each time it changes: "14 Dentist" (so going back to a day shows as well)
  const watch = () => p.evaluate(() => { const saw = (window.barsSeen = []); (function look() { if (window.barsSeen !== saw) return; const now = [...document.querySelectorAll(".cal-view .mg-ev:not(.day-ghost)")].filter((e) => /Dentist/.test(e.textContent)).map((e) => `${new Date(+e.closest(".mg-day").dataset.day).getDate()} ${/Dentist[^\n]*/.exec(e.textContent)[0].trim()}`).join(" and "); if (saw.at(-1) !== now) saw.push(now); requestAnimationFrame(look); })(); });
  const seen = () => p.evaluate(() => window.barsSeen);
  const drag = async (day) => {
    const from = await p.locator(".cal-view .mg-ev:not(.day-ghost)", { hasText: "Dentist" }).first().boundingBox(), to = await p.locator(".cal-view .mg-day:not(.out)").nth(day - 1).boundingBox();
    const a = [from.x + Math.min(20, from.width / 2), from.y + from.height / 2], b = [to.x + to.width / 2, to.y + to.height / 2];
    if (!touch) { await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(a[0] + 20, a[1] + 14, { steps: 4 }); await p.mouse.move(...b, { steps: 6 }); return p.mouse.up(); }
    const cdp = await p.context().newCDPSession(p), at = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await at("touchStart", ...a); await p.locator(".day-ghost").waitFor({ timeout: 5000 });
    for (let i = 1; i <= 8; i++) { await at("touchMove", a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8); await p.waitForTimeout(16); }
    await at("touchEnd"); await cdp.detach();
  };
  return { watch, seen, drag };
}

// One change right after another while the calendar server is slow to read: two drags, Undo and Delete, none of them
// refused, and the month always shows the last one
async function quickChanges(p, name, phone, own) {
  const { watch, seen, drag } = monthDrags(p, phone), day = (d) => p.waitForFunction((n) => window.barsSeen.at(-1)?.startsWith(`${n} `), d, { timeout: 10000 });
  const saved = async (d) => { for (let i = 0; i < 100 && !(d ? new RegExp(`DTSTART[^\\r]*${String(d).padStart(2, "0")}T`).test(own.file()) : !own.file()); i++) await p.waitForTimeout(50); };
  if (phone) { await p.keyboard.press("Escape"); await p.locator(".cal-panel").waitFor({ state: "detached" }); await p.locator(".dl-hide").click(); }
  await rest(p); own.slow(6000); await watch();
  await drag(16); await day(16); await saved(16);
  await drag(18); await day(18); await saved(18);
  // (the last move's own note: the file is written before the page has the answer, and the first move's note, with an Undo
  // too, is then still on its way out)
  await p.locator(".toast", { hasText: /\b18\b/ }).locator("button", { hasText: /^Undo$/ }).click(); await day(16); await saved(16);
  const bar = p.locator(".cal-view .mg-ev:not(.day-ghost)", { hasText: "Dentist" }).first();
  await p.waitForTimeout(450); // (a press right after a drag opens nothing)
  if (phone) { await p.locator(".cal-view .mg-day:not(.out)").nth(15).click(); await rest(p); await p.locator(".cal-daylist .dl-ev", { hasText: "Dentist" }).click(); }
  else await bar.click();
  await p.locator(".cal-panel .cp-del").click(); await p.locator(".ask[role=alertdialog] button", { hasText: /^Delete$/ }).click();
  await p.locator(".cal-panel").waitFor({ state: "detached" }); await saved(null);
  await p.waitForTimeout(8000); // (time for the event to come back, until its calendar is read)
  const days = (await seen()).map((x) => x.split(" ")[0] || "gone");
  res(!own.file() && days.join() === "14,16,18,16,gone", `${name}: with a slow calendar server, two drags, Undo and Delete right after each other are all saved, and shown (on day ${days.join(", then ")})`);
  const said = await p.locator("body").innerText();
  res(!/Couldn't|somewhere else/.test(said), `${name}: and none is refused`);
  own.slow(0);
}
// An event put in another calendar is on the month all the while: as it is saved, also when a look is answered meanwhile, and
// until the slow calendars are read
async function otherCalendar(p, name, own) {
  const { watch, seen } = monthDrags(p), panel = p.locator(".cal-panel");
  await p.locator(".cal-view .mg-ev", { hasText: "Dentist" }).first().click(); await panel.locator(".cp-main", { hasText: "Change" }).click();
  await panel.locator("button[aria-label^='Calendar,']").click(); await p.locator(".fp-opt", { hasText: "Other" }).click();
  own.slow(3000); own.slowSave(1500); await watch();
  await panel.locator("button", { hasText: /^Save$/ }).first().click(); await p.waitForTimeout(200);
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  for (let i = 0; i < 100 && own.file(); i++) await p.waitForTimeout(100);
  await p.waitForTimeout(5000);
  const said = (await seen()).map((x) => x || "gone");
  res(!own.file() && !!own.other() && said.join() === "14 Dentist", `${name}: an event put in another calendar stays on the month while it is saved and read (${said.join(", then ")})`);
  own.slow(0); own.slowSave(0);
}
// (the event back as at the start, for the checks after it: a calendar is read again after 10 seconds at the soonest)
async function eventAgain(p, own) {
  own.again(); await p.waitForTimeout(10_000);
  await p.locator(".cal-refresh, .cal-side-refresh").filter({ visible: true }).first().click();
  await p.locator(".cal-view .mg-ev", { hasText: "Dentist" }).first().waitFor({ timeout: 15000 }); await rest(p);
}

// Slow or missing answers after a change never bring back the event as it was: not in the open panel when another look takes the
// place of the one after Save, or when that one fails, and not on the month when the calendar server is slow after a drag
async function changeHolds(p, name, own) {
  const panel = p.locator(".cal-panel"), url = /\/api\/calendar\/events\?/, bar = () => p.locator(".cal-view .mg-ev:not(.day-ghost)", { hasText: "Dentist" });
  const look = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // (as on coming back to the app)
  for (const [now, what] of [["Dentist, late", "another look begins before the one after Save is answered"], ["Dentist, later", "the look after Save fails"]]) {
    await p.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
    await bar().first().click(); await panel.locator(".cp-main", { hasText: "Change" }).click();
    await panel.locator("input").first().fill(now);
    let letGo, asked = 0; const held = new Promise((ok) => (letGo = ok));
    const on = async (route) => { asked++; if (what.endsWith("fails")) return route.abort(); await held; await route.continue().catch(() => {}); };
    await p.route(url, on);
    await panel.locator("button", { hasText: /^Save$/ }).first().click();
    await panel.locator("h2", { hasText: now }).waitFor();
    while (!asked) await p.waitForTimeout(20);
    if (!what.endsWith("fails")) { const n = asked; await look(); while (asked === n) await p.waitForTimeout(20); await p.unroute(url, on); await p.route(url, async (route) => { await p.waitForTimeout(700); await route.continue().catch(() => {}); }); letGo(); }
    await p.waitForTimeout(500); // (time for the event from before to come back)
    const text = (await panel.locator("h2").allInnerTexts()).join();
    await p.unroute(url); await look();
    await bar().filter({ hasText: now }).first().waitFor({ timeout: 15000 }); await rest(p);
    res(text === now, `${name}: the changed event stays as it is now when ${what} (${text})`);
  }
  await p.keyboard.press("Escape"); await panel.waitFor({ state: "detached" }); await rest(p);
  const { watch, seen, drag } = monthDrags(p);
  const answer = (ok, ms = 15000) => p.waitForResponse(async (r) => url.test(r.url()) && ok(await r.json().catch(() => ({}))), { timeout: ms }).catch(() => null); // (none: the checks say what shows then)
  const isRead = (r) => r.pending?.length === 0 && r.failed?.length === 0, isFailed = (r) => r.failed?.some((f) => f.id === "own");
  // (over 8 seconds: the server gives up waiting for that read, and asks again)
  for (const [a, b, ms] of [[14, 16, 1800], [16, 18, 9500]]) {
    await watch(); own.slow(ms);
    const read = answer(isRead, 30000); await drag(b); await read; await rest(p); own.slow(0);
    const days = (await seen()).map((x) => x.replace(/ Dentist, later/g, ""));
    res(days.join() === `${a},${b}`, `${name}: an event dragged to another day goes there once and stays, while its calendar server takes ${ms / 1000} s (on day ${days.join(", then ")})`);
  }
  // reading fails: the open panel and the month keep what was saved, until the calendar is read
  const now = "Dentist, saved";
  await bar().first().click(); await panel.locator(".cp-main", { hasText: "Change" }).click(); await panel.locator("input").first().fill(now);
  own.fail(true);
  let failed = answer(isFailed, 5000);
  await panel.locator("button", { hasText: /^Save$/ }).first().click(); await panel.locator("h2", { hasText: now }).waitFor();
  await failed; await p.waitForTimeout(1000); // (time for the event from before to come back)
  const text = (await panel.locator("h2").allInnerTexts()).join(), month = (await bar().allInnerTexts()).join();
  res(text === now && month.includes(now), `${name}: the changed event stays as it is now, in the panel and on the month, while its calendar can't be read (${text}; ${month.replace(/\s+/g, " ")})`);
  // changed on another device, and the calendar can be read again: that counts
  own.elsewhere("Dentist, elsewhere"); own.fail(false);
  await p.waitForTimeout(10_000); // (a calendar is read again when asked for after 10 seconds at the soonest)
  await p.locator(".cal-refresh, .cal-side-refresh").filter({ visible: true }).first().click();
  const there = await panel.locator("h2", { hasText: "Dentist, elsewhere" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  await rest(p);
  res(there && (await bar().allInnerTexts()).join().includes("Dentist, elsewhere"), `${name}: and once it is read, it is as it was changed elsewhere`);
  await p.keyboard.press("Escape"); await panel.waitFor({ state: "detached" }); await rest(p);
  await watch(); own.fail(true); failed = answer(isFailed, 5000);
  await drag(20); await failed; await p.waitForTimeout(1000);
  const days = (await seen()).map((x) => x.replace(/ Dentist, elsewhere/g, ""));
  res(days.join() === "18,20", `${name}: an event dragged to another day stays there while its calendar can't be read (on day ${days.join(", then ")})`);
  own.fail(false);
}

// R: on a phone, after opening New event and closing it, days showed "3 more" or no events at all. The phone's
// keyboard (for Quick add) made the page short; when it grew back, the days kept the short page's room. Here the page
// is made short while the form is open (as a keyboard does), then the form closed and the page given its height back.
async function roomAfterShort(p, name) {
  const vp = p.viewportSize();
  const look = () => p.evaluate(() => ({ bars: document.querySelectorAll(".cal-view .mg-ev").length, more: document.querySelectorAll(".cal-view .mg-more").length, row: document.querySelector(".cal-view .mg-body")?.dataset.row ?? null }));
  const was = await look();
  if (!was.bars) { skip(`${name}: the days' events after a short page (no events)`); return; }
  await p.locator(".cal-new").first().click(); await rest(p);
  await p.setViewportSize({ width: vp.width, height: Math.round(vp.height / 2) }); await rest(p);
  // (R, 0.4.17: behind the open form, the days shrank to "3 more" while the keyboard was up)
  const row = () => p.evaluate(() => document.querySelector(".cal-view .mg-body")?.dataset.row ?? null);
  if (name.startsWith("phone")) {
    const open = await look(), r0 = was.row;
    res(open.more === was.more && (await row()) === r0, `${name}: behind the open form, with the keyboard up, the days keep their size (${open.more} "more", weeks ${await row()} high, was ${r0})`);
  }
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  if (name.startsWith("phone")) res((await look()).more === was.more, `${name}: as the form goes, before the keyboard does, the days keep their size`);
  await p.setViewportSize(vp); await rest(p);
  const now = await look();
  res(now.bars === was.bars && now.more === was.more, `${name}: after New event and a short page (a keyboard), the days show their events as before (${was.bars} then ${now.bars}, "more" ${was.more} then ${now.more})`);
}

// A screenshot's pixels (8-bit RGB or RGBA PNG, as the browser writes them), with Node's own zlib: { w, h, at(x, y) → [r, g, b] }
function pngPixels(buf) {
  const zlib = require("zlib");
  let i = 8, w = 0, h = 0, type = 0; const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), kind = buf.toString("ascii", i + 4, i + 8), d = buf.subarray(i + 8, i + 8 + len);
    if (kind === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; }
    if (kind === "IDAT") idat.push(d);
    i += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = px.subarray(y * stride, (y + 1) * stride), up = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, b = up ? up[x] : 0, c = up && x >= bpp ? up[x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      row[x] = (src[x] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [px[y * stride + x * bpp], px[y * stride + x * bpp + 1], px[y * stride + x * bpp + 2]] };
}

// R (0.4.16, a 412-wide phone at 2.625, light, a texture): under the weekday names a dark line and a lighter one under
// it. Read from the screen's real pixels: down the middle of each day column, the line is one dark band, and right under
// it the days begin, as light as the days are lower down (no lighter or darker band of its own).
async function oneLineUnderNames(p, name) {
  // (no texture: its grain is louder than the 3 levels the lighter line was off by; R saw it with one and without)
  for (const scheme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme: scheme });
    await rest(p);
    const look = async (when) => {
      // (the whole screen, read at its own dots: a part of a picture cut at a part of a dot comes out blurred)
      // (down the days of the other months in the first week when it has some: their shade is what showed above the
      // line, R; the month's own days are clear, the same as the weekday names behind)
      const g = await p.evaluate(() => { const r = devicePixelRatio, h = document.querySelector(".cal-view .mg-head").getBoundingClientRect();
        const first = [...document.querySelectorAll(".cal-view .mg-day")].map((d) => [d, d.getBoundingClientRect()]).filter(([, b]) => b.height > 0 && Math.abs(b.top - h.bottom) < 3);
        const out = first.filter(([d]) => d.classList.contains("out")).map(([, b]) => Math.round((b.left + b.width * 0.6 - h.left) * r));
        return { r, y: Math.round(h.bottom * r), x0: h.left * r, w: h.width * r, out }; });
      const shot = pngPixels(await p.screenshot());
      const y0 = g.y - 10, img = { w: Math.round(g.w), h: 24, at: (x, y) => shot.at(Math.round(g.x0) + x, y0 + y) };
      // down the middle of each day column, away from the day numbers (they sit lower)
      const xs = g.out.length ? g.out : Array.from({ length: 7 }, (_, i) => Math.floor((img.w * (i + 0.5)) / 7) + Math.floor(img.w / 20));
      const lum = Array.from({ length: img.h }, (_, y) => xs.reduce((t, x) => t + img.at(x, y).reduce((a, b) => a + b) / 3, 0) / xs.length);
      const mid = lum.slice(4, 16), line = scheme === "light" ? Math.min(...mid) : Math.max(...mid), at = lum.indexOf(line, 4);
      let end = at; while (end + 1 < lum.length && Math.abs(lum[end + 1] - line) < 8) end++;
      let start = at; while (start - 1 > 0 && Math.abs(lum[start - 1] - line) < 8) start--;
      const days = lum.slice(end + 6, end + 12), ref = days.reduce((a, b) => a + b, 0) / days.length;
      const band = Math.max(...lum.slice(end + 2, end + 5).map((v) => Math.abs(v - ref)));
      // above it: the weekday names' own colour, or on its way to the line's, never a sliver of the days (R, 0.4.18)
      const names = (lum[start - 4] + lum[start - 5]) / 2, edge = lum[start - 1], away = scheme === "light" ? edge - names : names - edge;
      res(days.length > 2 && band < 1.5 && away < 1.5, `${name}, ${scheme}, ${when}: one line under the weekday names, the names right over it and the days right under it (${away.toFixed(1)} and ${band.toFixed(1)} off)`);
    };
    // (at a few screen sizes too: where the line falls between the screen's dots depends on everything above it)
    const was = p.viewportSize();
    for (const [w, h] of [[was.width, was.height], [412, 844], [400, 860]]) {
      await p.setViewportSize({ width: w, height: h }); await rest(p);
      const size = w === was.width && h === was.height ? "" : ` (${w} by ${h})`;
      await look("whole month" + size);
      await p.locator(".cal-view .mg-day:not(.out)").nth(10).click(); await rest(p);
      await look("a day open" + size);
      if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
    }
    await p.setViewportSize(was); await rest(p);
  }
  await p.emulateMedia({ colorScheme: null });
}

// Phone: the month scrolls up and down by weeks (a finger), left and right still go a month; a day opened and hidden
// again leaves the same weeks in view (R)
async function phoneWeeks(p) {
  const body = p.locator(".cal-view .mg.scroll .mg-body");
  if (!(await body.count())) { res(false, "phone: the month is a page of weeks"); return; }
  const c = await p.context().newCDPSession(p);
  const t = (type, x, y) => c.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  // (the day at the top, not the page's place: weeks drawn above or taken away as it scrolls move that place)
  const top = () => body.evaluate((b) => { const y = b.getBoundingClientRect().top; return Number([...b.querySelectorAll(".mg-day")].find((d) => d.getBoundingClientRect().bottom > y + 2)?.dataset.day); });
  const was = await top();
  await t("touchStart", 200, 650); for (let y = 630; y >= 300; y -= 20) { await t("touchMove", 200, y); await p.waitForTimeout(16); } await t("touchEnd");
  await rest(p);
  const now = await top();
  res(now > was, `phone: a finger scrolls the month's weeks up and down (${Math.round((now - was) / 86400000)} days on)`);
  const snapped = await body.evaluate((b) => { const r = b.scrollTop / parseFloat(b.dataset.row); return Math.abs(r - Math.round(r)); });
  res(snapped < 0.02, `phone: the weeks snap into place (${snapped.toFixed(2)} off)`);
  const title = await p.locator(".cal-title").innerText();
  await t("touchStart", 330, 400); for (let x = 310; x >= 60; x -= 25) { await t("touchMove", x, 405); await p.waitForTimeout(16); } await t("touchEnd");
  await rest(p);
  res((await p.locator(".cal-title").innerText()) !== title, "phone: a swipe sideways still goes to another month");
  const first = () => body.evaluate((b) => { const y = b.getBoundingClientRect().top; return [...b.querySelectorAll(".mg-day")].find((d) => d.getBoundingClientRect().bottom > y + 2)?.dataset.day; });
  const bb = await body.boundingBox(), before = await first();
  await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * 0.5); await rest(p);
  if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
  res((await first()) === before, "phone: a day opened and hidden leaves the same weeks in view");
  await p.locator(".cal-today").first().click().catch(() => {});
}

// The month looks the same in every state (R: on a phone 5 weeks with no day open and 6 with one; "why does fixing one
// thing lead to another thing breaking?"). After each step: as many whole weeks in sight as at first (a phone: 6, a
// whole month), and a whole week at the top. Steps: a day opened and hidden (phone), scrolling, another month (a swipe
// on a phone, Next on a computer), and each other view and back.
async function monthStates(p, name, phone) {
  const views = p.locator(".cal-views [role=tab]");
  const pick = (label) => views.filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first().click();
  await pick("Month"); await rest(p);
  const body = p.locator(".cal-view .mg.scroll .mg-body");
  if (await p.locator(".cal-first").count()) { skip(`${name}: the month in every state (no calendars yet: the welcome shows instead)`); return; }
  if (!(await body.count())) { res(false, `${name}: the month is a page of weeks`); return; }
  const look = () => body.evaluate((b) => { const r = parseFloat(b.dataset.row); return { weeks: Math.round((b.clientHeight / r) * 100) / 100, off: Math.abs(b.scrollTop / r - Math.round(b.scrollTop / r)) }; });
  const want = phone ? 6 : (await look()).weeks;
  const check = async (when) => {
    await rest(p);
    const l = await look();
    res(Math.abs(l.weeks - want) < 0.05 && l.off < 0.02, `${name}: the month shows ${Math.round(want)} whole weeks ${when} (${l.weeks} weeks, ${l.off.toFixed(2)} of a week off)`);
  };
  await check("at first");
  // the app's own thin scrollbar everywhere (shared.css): a scrollbar-width on a part turns it into the system's wide
  // one with arrows in Chromium (R: the month's scrollbar on Linux)
  const wide = await p.evaluate(() => [...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).scrollbarWidth === "thin").map((e) => e.className?.baseVal ?? e.className).slice(0, 3));
  res(!wide.length, `${name}: every scrollbar is the app's own thin one${wide.length ? " (not on: " + wide.join(", ") + ")" : ""}`);
  const bb = await body.boundingBox();
  if (phone) {
    const c = await p.context().newCDPSession(p);
    const t = (type, x, y) => c.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * 0.4);
    await check("with a day open");
    if (await p.locator(".dl-hide").count()) await p.locator(".dl-hide").click();
    await check("after Hide");
    await t("touchStart", 200, 650); for (let y = 630; y >= 330; y -= 20) { await t("touchMove", 200, y); await p.waitForTimeout(16); } await t("touchEnd");
    await check("after scrolling");
    await t("touchStart", 330, 400); for (let x = 310; x >= 60; x -= 25) { await t("touchMove", x, 405); await p.waitForTimeout(16); } await t("touchEnd");
    await check("after a swipe to another month");
  } else {
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await p.mouse.wheel(0, 100); await rest(p); await p.mouse.wheel(0, 100);
    await check("after scrolling");
    await p.locator(".cal-next").first().click();
    await check("after Next");
  }
  for (const v of await views.allInnerTexts()) {
    const label = v.trim();
    if (!label || label === "Month") continue;
    await pick(label); await rest(p); await pick("Month");
    await check(`after ${label} and back`);
  }
  await p.locator(".cal-today").first().click().catch(() => {});
}

// Computer: the mouse wheel scrolls the page of weeks (a real wheel, not a script's scroll), and it comes to rest with a
// whole week at the top (R: the weeks snap into place)
async function wheelWeeks(p) {
  const body = p.locator(".cal-view .mg.scroll .mg-body");
  if (!(await body.count())) return skip("desktop: the mouse wheel over the month (no month on show)");
  const bb = await body.boundingBox();
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  const at = () => body.evaluate((b) => [b.scrollTop, parseFloat(b.dataset.row)]);
  const [a] = await at();
  await body.evaluate((b) => { window.__wf = []; const t0 = performance.now(); const tick = () => { window.__wf.push(b.scrollTop); if (performance.now() - t0 < 800) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await p.mouse.wheel(0, 100); await rest(p);
  const frames = await p.evaluate(() => window.__wf);
  const back = frames.slice(1).filter((x, i) => x < frames[i] - 0.5).length;
  res(back === 0, `desktop: a wheel notch glides straight to the next week, never past it and back (${back} frames back)`);
  const [t, rh] = await at();
  res(t > a, "desktop: the mouse wheel scrolls the month's weeks");
  res(Math.abs(t / rh - Math.round(t / rh)) < 0.02, `desktop: the weeks snap into place (${(t / rh).toFixed(2)} weeks)`);
  // another month's days darken softly, not at once
  res(/background-color/.test(await body.evaluate((b) => getComputedStyle(b.querySelector(".mg-day")).transitionProperty)), "desktop: another month's days fade darker and lighter");
}

async function arrows(p, name) {
  for (const [label] of [["Month"], ["Week"], ["Day"]]) {
    await p.locator(".cal-views [role=tab]", { hasText: label === "Week" ? /Week|3 days/ : new RegExp(`^${label}$`) }).first().click();
    await rest(p); // (the bar settles a frame after the view changes)
    const [a, t, n] = await Promise.all([".cal-prev", ".cal-title", ".cal-next"].map((s) => p.locator(s).boundingBox()));
    const rtl = await p.evaluate(() => document.documentElement.dir === "rtl");
    const [l, r] = rtl ? [n, a] : [a, n];
    res(l && t && r && l.x + l.width <= t.x + 1 && t.x + t.width <= r.x + 1, `${name}, ${label}: the arrows are either side of the period's name`);
    // RULE (R): the period with its arrows is in the middle of the whole bar, whatever is on either side of it
    const bar = await p.locator(".cal-bar").boundingBox(), mid = l && r ? (l.x + r.x + r.width) / 2 : 0;
    res(l && r && Math.abs(mid - (bar.x + bar.width / 2)) <= 2, `${name}, ${label}: the period is in the middle of the bar (${Math.round(mid - (bar.x + bar.width / 2))}px off)`);
  }
  await p.locator(".cal-views [role=tab]", { hasText: "Month" }).first().click();
}

async function views(p, name) {
  for (const [label, cls] of [["Week", "v-week"], ["Day", "v-day"], ["List", "v-agenda"], ["Month", "v-month"]]) {
    await p.locator(".cal-views [role=tab]", { hasText: label === "Week" ? /Week|3 days/ : new RegExp(`^${label}$`) }).click(); await rest(p);
    res(await p.locator(`.cal-view.${cls}`).isVisible(), `${name}: the ${label} view shows`);
  }
  // the keys: m w d a
  await p.locator(".cal").focus();
  await p.keyboard.press("w"); await rest(p);
  res(await p.locator(".cal-view.v-week").isVisible(), `${name}: W turns to the week`);
  await p.keyboard.press("m");
  // on a computer the month is one page of weeks: scrolling it far names another month in the bar
  // (with calendars to show: a new server's first screen has no month; it says so once the calendars are read)
  await p.locator(".cal-first, .cal-view .mg.scroll").first().waitFor({ timeout: 10000 }).catch(() => {});
  if (name.startsWith("desktop") && !(await p.locator(".cal-first").count())) {
    const was = await p.locator(".cal-title").innerText();
    const body = p.locator(".cal-view .mg.scroll .mg-body");
    await body.waitFor({ timeout: 5000 }).catch(() => {});
    if (await body.count()) {
      await body.evaluate((b) => b.scrollBy(0, b.clientHeight * 2));
      await rest(p);
      res((await p.locator(".cal-title").innerText()) !== was, `${name}: the month scrolls like a page, and the bar follows it`);
      await body.evaluate((b) => b.scrollBy(0, -b.clientHeight * 2));
      await rest(p);
    } else res(false, `${name}: the month is one page of weeks`);
  }
}

// List: today's tinted row lines up with every other day (its day number and times at the same place, R)
async function listLinesUp(p, name) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "List")?.click());
  await rest(p);
  const r = await p.evaluate(() => { const d = [...document.querySelectorAll(".ca-day")]; const t = d.find((x) => x.classList.contains("today")), o = d.find((x) => !x.classList.contains("today") && !x.classList.contains("ca-month"));
    return t && o ? [t.querySelector("h4 b").getBoundingClientRect().left, o.querySelector("h4 b").getBoundingClientRect().left, t.getBoundingClientRect().width, o.getBoundingClientRect().width] : null; });
  if (!r) skip(`${name}: today's row in the list lines up with the others (no other day to compare)`);
  else res(Math.abs(r[0] - r[1]) < 0.5 && Math.abs(r[2] - r[3]) < 0.5, `${name}: today's row in the list lines up with the others (${r.map(Math.round)})`);
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
  await rest(p);
}
// Desktop: the search box opens out of the search button's own place, not from past it (R)
// Quick settings (R): the top bar's button opens a small popup under it, inside the window, the period still in the
// bar's middle; a choice there is kept on this device; Esc and a press outside close it
async function quickSettings(p, name) {
  const mid = await p.evaluate(() => { const t = document.querySelector(".cal-title").getBoundingClientRect(), b = document.querySelector(".cal-bar").getBoundingClientRect(); return Math.abs((t.left + t.right) / 2 - (b.left + b.right) / 2); });
  res(mid < 3, `${name}: the period stays in the bar's middle with Quick settings there (${mid.toFixed(1)}px off)`);
  await p.locator(".cal-quick").click(); await rest(p);
  const r = await p.evaluate(() => { const q = document.querySelector(".qs")?.getBoundingClientRect(), b = document.querySelector(".cal-quick").getBoundingClientRect(); return q && { inside: q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight, under: q.top >= b.bottom }; });
  res(!!r && r.inside && r.under, `${name}: Quick settings opens under its button, inside the window`);
  await p.locator(".qs button", { hasText: "When done" }).click(); await rest(p);
  const kept = await p.evaluate(() => localStorage.getItem("calendar:done-by"));
  await p.locator(".qs button", { hasText: "On due date" }).click(); await rest(p);
  res(kept === "at", `${name}: "When done" is kept on this device (${kept})`);
  await p.keyboard.press("Escape"); await rest(p);
  const a = await p.locator(".qs").count();
  await p.locator(".cal-quick").click(); await rest(p);
  const box = await p.locator(".cal-view").boundingBox();
  await p.mouse.click(box.x + 20, box.y + box.height - 20); await rest(p);
  const b = await p.locator(".qs").count(), panel = await p.locator(".cal-panel").count();
  res(a === 0 && b === 0 && panel === 0, `${name}: Esc and a press outside close Quick settings, and the press goes no further`);
}

// Show tasks (R): off in Quick settings hides every task in the month (done or not) and greys out the completed-task
// choices; on brings them back (skipped where the month has no tasks)
async function showTasksToggle(p, name) {
  const tasks = () => p.locator(".cal-view .mg-ev.task, .cal-view .wg-ev.task, .cal-daylist .dl-ev.task").count();
  if (await p.locator(".cal-first").count()) return skip(`${name}: Show tasks (no calendars yet: the welcome shows instead of the month)`);
  // two tasks today, one done (as Priore's come), and nothing else: on a busy day they could be among the "N more"
  const undo = await putEvents(p, (d) => [task("Pay the bill", d, false), task("Call the bank", d, true)]);
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click());
  await p.locator(".cal-view .mg-ev.task").nth(1).waitFor({ timeout: 15000 }).catch(() => {});
  const before = await tasks();
  if (before !== 2) { res(false, `${name}: the tasks put in for the check show (${before} of 2)`); await undo(); return; }
  await p.locator(".cal-quick").click(); await rest(p);
  const tog = p.locator(".qs .qs-tog", { hasText: "Show tasks" }).locator("input");
  await tog.uncheck(); await rest(p);
  const off = await tasks();
  const greyed = await p.evaluate(() => { const r = [...document.querySelectorAll(".qs .qs-tog")].find((x) => /completed/.test(x.textContent)); return !!r && r.classList.contains("off") && r.querySelector("input").disabled && [...document.querySelectorAll(".qs .qs-sub button")].every((b) => b.disabled); });
  const kept = await p.evaluate(() => localStorage.getItem("calendar:show-tasks"));
  await tog.check(); await rest(p);
  const back = await tasks();
  await p.keyboard.press("Escape"); await rest(p);
  await undo();
  res(off === 0 && greyed && kept === "off" && back === before, `${name}: Show tasks off hides every task (${before} → ${off} → ${back}), greys out the completed-task choices, and is kept on this device`);
}

// "N more" in the month (R): a row like the events, and a press on it opens that day in Day view
async function moreOpensDay(p, name) {
  await p.evaluate(() => {
    window.__realFetch = window.__realFetch || window.fetch; const real = window.__realFetch;
    window.fetch = async (u, o) => {
      const r = await real(u, o); if (!String(u).includes("api/calendar/events")) return r;
      const j = await r.clone().json(), d0 = new Date(); d0.setHours(0, 0, 0, 0);
      for (let i = 0; i < 9; i++) { const a = d0.getTime() + (8 + i) * 36e5; j.events.push({ title: "Busy " + i, src: "personal", color: 2, at: a, end: a + 18e5, allDay: false, uid: "busy" + i }); }
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    };
  });
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click()); await rest(p);
  const m = await p.evaluate(() => { const today = document.querySelector(".cal-view .mg-day.today"), more = today?.querySelector(".mg-more"), ev = today?.querySelector(".mg-ev");
    return more && ev ? { mh: more.getBoundingClientRect().height, eh: ev.getBoundingClientRect().height, cut: today.scrollHeight > today.clientHeight + 1 } : null; });
  res(!!m && Math.abs(m.mh - m.eh) <= 1.5, `${name}: a busy day shows "more" as a row the events' height (${m ? m.mh.toFixed(1) + " vs " + m.eh.toFixed(1) : "no more row"})`);
  if (m) {
    await p.locator(".cal-view .mg-day.today .mg-more").click(); await rest(p);
    const v = await p.evaluate(() => document.querySelector(".cal-views [aria-selected=true]")?.textContent.trim());
    // (R: a computer goes to the day in Day view; a phone opens the day's list under the month, as before)
    if (name === "phone") {
      const sheet = await p.locator(".cal-daylist").count();
      res(v === "Month" && sheet === 1, `phone: pressing "more" opens the day under the month, not Day view (${v}, day list ${sheet})`);
      if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
    } else res(v === "Day", `${name}: pressing "more" opens that day in Day view (${v})`);
  }
  await p.evaluate(() => { window.fetch = window.__realFetch; [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click(); document.querySelector(".cal-refresh, .cal-side-refresh")?.click(); });
  await rest(p);
}

// The sidebar's list (R): no sideways scrollbar under it (it had 5px more than its width)
async function sideNoSideways(p) {
  const r = await p.evaluate(() => { const l = document.querySelector(".cal-side > .cal-side-list"); return l && [l.scrollWidth, l.clientWidth, getComputedStyle(l).overflowX]; });
  res(!!r && (r[0] <= r[1] || r[2] === "hidden"), `desktop: the sidebar's list has no sideways scrollbar (${r})`);
}

// The app opened in the view it was left in, List included (R: started in List, only the wallpaper showed: a value read
// before it was made)
// List with only a sparse calendar on (R: only Birthdays): it still scrolls, and the month arrows go one month at a time
async function listSparse(p, name) {
  await p.evaluate(() => {
    window.__beforeSparse = window.fetch; const was = window.fetch;
    window.fetch = async (u, o) => {
      const r = await was(u, o); if (!String(u).includes("api/calendar/events")) return r;
      const j = await r.clone().json(), q = new URL(String(u), location.href).searchParams, from = +q.get("from"), to = +q.get("to");
      j.events = []; j.pending = [];
      // one birthday a year, on the 9th of March
      for (let y = new Date(from).getFullYear(); y <= new Date(to).getFullYear(); y++) { const at = new Date(y, 2, 9).getTime(); if (at >= from && at < to) j.events.push({ title: "Birthday", src: "personal", color: 1, allDay: true, day: `${y}-03-09`, endDay: `${y}-03-10`, at, end: at + 864e5, uid: "bd" + y }); }
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    };
  });
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "List")?.click());
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click()); await rest(p);
  const title = () => p.evaluate(() => document.querySelector(".cal-title .sr-only")?.textContent?.trim() ?? "");
  const box = await p.locator(".cal-agenda").boundingBox();
  const t0 = await title();
  if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); for (let i = 0; i < 4; i++) { await p.mouse.wheel(0, 900); await rest(p); } }
  const t1 = await title();
  const months = [];
  for (let i = 0; i < 4; i++) { await p.locator(".cal-next, [aria-label^='Next']").first().click(); await rest(p); months.push(await title()); }
  for (let i = 0; i < 4; i++) { await p.locator(".cal-prev, [aria-label^='Previous']").first().click(); await rest(p); months.push(await title()); }
  const n = (t) => { const d = new Date("1 " + t); return d.getFullYear() * 12 + d.getMonth(); };
  const steps = months.map((m, i) => n(m) - n(i ? months[i - 1] : t1));
  const ok = n(t1) > n(t0) && steps.slice(0, 4).every((x) => x === 1) && steps.slice(4).every((x) => x === -1);
  res(ok, `${name}: List with one sparse calendar scrolls (${t0} → ${t1}) and the arrows go a month at a time (${months.join(", ")})`);
  await p.evaluate(() => { window.fetch = window.__beforeSparse; });
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click()); await rest(p);
}

async function startsInEveryView(p, name) {
  for (const v of ["agenda", "week", "day", "month"]) {
    const errs = []; const on = (e) => errs.push(e.message); p.on("pageerror", on);
    await p.evaluate((v) => localStorage.setItem("calendar:view", v), v); await p.reload(); await p.locator(".cal-views").waitFor({ timeout: 15000 }).catch(() => {});
    await rest(p);
    const ok = (await p.locator(".cal-bar").count()) === 1 && (await p.locator(".crash").count()) === 0;
    p.off("pageerror", on);
    res(ok && !errs.length, `${name}: the app starts in ${v === "agenda" ? "List" : v} view${errs.length ? ` (${errs[0]})` : ""}`);
  }
}

// Deleting an event asks first (R): a window names it and its calendar; Cancel keeps it
async function deleteAsks(p, name) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "List")?.click());
  await rest(p);
  // the first event that can be changed (one with Delete); none in this setup (the release's own server has no calendar): skipped
  const evs = p.locator(".ca-ev"), n = Math.min(await evs.count(), 12);
  let title = null;
  for (let i = 0; i < n && title == null; i++) {
    await evs.nth(i).click(); await rest(p);
    if (await p.locator(".cal-panel .cp-del").count()) title = (await p.locator(".cal-panel h2").innerText()).trim(); // (the open event's own: the list may have read more days before it since)
    else { await p.keyboard.press("Escape"); await rest(p); }
  }
  if (title == null) {
    skip(`${name}: Delete asks first (no event that can be changed)`);
    await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
    await rest(p);
    return;
  }
  const del = p.locator(".cal-panel .cp-del");
  await del.click(); await rest(p);
  let which = p.locator(".cal-panel .cp-which button.danger");
  if (await which.count()) { await which.first().click(); await rest(p); }
  const dlg = p.locator(".ask[role=alertdialog]");
  const text = (await dlg.innerText().catch(() => "")).replace(/\n/g, " ");
  res(/Delete/.test(text) && text.includes(title.slice(0, 10)), `${name}: Delete asks first, naming it ("${text.slice(0, 80)}")`);
  await dlg.locator("button", { hasText: /Cancel|Keep|No/ }).first().click().catch(() => p.keyboard.press("Escape"));
  await rest(p);
  res((await dlg.count()) === 0 && (await p.locator(".cal-panel").count()) === 1, `${name}: Cancel keeps the event`);
  await p.keyboard.press("Escape"); await rest(p);
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
  await rest(p);
}

async function searchFromButton(p, name) {
  const r = await p.evaluate(() => new Promise((done) => {
    const f = document.querySelector(".cal-find"), fr = f.getBoundingClientRect(); f.click();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const q = document.querySelector(".cal-q"), b = q.getBoundingClientRect(), cs = getComputedStyle(q);
      // what shows of it: the box less its clip at the start (inset from its start by all but the button's width)
      const m = /calc\(100% - ([\d.]+)px\)/.exec(cs.clipPath), w = m ? parseFloat(m[1]) : b.width;
      done({ btn: [fr.left, fr.right], shown: [b.right - w, b.right] });
    }));
  }));
  res(Math.abs(r.shown[0] - r.btn[0]) < 2.5 && Math.abs(r.shown[1] - r.btn[1]) < 2.5, `${name}: search opens out of the search button (${r.shown.map(Math.round)} vs ${r.btn.map(Math.round)})`);
  await p.keyboard.press("Escape"); await rest(p);
}

// A search takes the place of the week, 3 days or the day: closed again, also after opening an event it found, the hours
// stand where they were. (They stood at midnight.)
async function searchKeepsHours(p, name) {
  const grid = p.locator(".wk-grid"), top = () => grid.evaluate((e) => e.scrollTop);
  const sizes = name === "phone" ? [["3 days", "Week"], ["Day", "Day"]] : [["Week", "Week"], ["Day", "Day"]];
  for (const [label, v] of sizes) {
    await tabOf(p, v).click(); await rest(p);
    await grid.evaluate((e) => (e.scrollTop = 300)); await rest(p);
    const was = await top();
    await p.locator(".cal-find").click(); await rest(p);
    await p.keyboard.press("Escape"); await rest(p);
    res(was > 0 && await top() === was, `${name}, ${label}: after a search the hours stand where they were (${was} -> ${await top()})`);
    await p.locator(".cal-find").click(); await rest(p);
    await p.locator(".cal-q input").fill("Later 0"); await rest(p);
    await p.locator(".ca-ev").first().click(); await rest(p);
    const opened = await p.locator(".cal-panel").count();
    for (let i = 0; i < 4 && (await p.locator(".cal-panel, .cal-q").count()); i++) { await p.keyboard.press("Escape"); await rest(p); }
    res(opened > 0 && await top() === was, `${name}, ${label}: and after opening an event it found (${was} -> ${await top()})`);
  }
}

async function settings(p, name) {
  await p.locator(".cal-set").click();
  const tabs = p.locator(".set-navb");
  await tabs.first().waitFor();
  const labels = (await tabs.allInnerTexts()).map((t) => t.trim());
  res(["Calendars", "Notifications", "Appearance", "Devices", "Account", "Backup", "About"].every((l) => labels.includes(l)), `${name}: one Settings page with every tab (${labels.join(", ")})`);
  for (const l of labels) {
    await tabs.filter({ hasText: new RegExp(`^${l}$`) }).first().click(); await rest(p);
    res(await p.locator(".set-body").isVisible(), `${name}: the ${l} tab opens`);
  }
  await p.locator("[aria-label='Close settings']").click(); await rest(p);
  res(await p.locator(".set-navb").count() === 0, `${name}: Settings closes`);
}

async function sidebar(p) {
  const btn = p.locator(".cal-sidebtn");
  if (await p.locator(".cal").evaluate((e) => e.classList.contains("side-shut"))) await btn.click();
  await rest(p);
  await btn.click();
  // 60 ms into closing: nothing of the side may show over the month
  await p.waitForTimeout(60);
  const over = await p.evaluate(() => {
    const side = document.querySelector(".cal-side").getBoundingClientRect(), view = document.querySelector(".cal-view").getBoundingClientRect();
    return { gap: side.right - view.left };
  });
  // the side is a column of its own beside the bar and the month, so it can't cover them
  res(over.gap <= 1, `desktop: the sidebar stays out of the month while it closes (${JSON.stringify(over)})`);
  await btn.click();
}

// The phone: the whole-screen month first, a day's list after a tap, Back to the whole month; the sidebar over
// the whole screen, closed by a tap beside it.
async function phoneMonth(p) {
  await p.locator(".cal-views button", { hasText: "Month" }).click(); await rest(p);
  res(await p.locator(".cal-view > .mg:not(.day-open)").isVisible() && (await p.locator(".cal-daylist").count()) === 0, "phone: the month fills the screen");
  // nothing changes by itself while the page sits still: a row of choices once measured itself again every frame,
  // forever (the Light or dark row on a phone), which weighed on every glide (R: choppy)
  // (after the steps before it have settled: a toast leaving, a refresh finishing)
  await p.waitForTimeout(6000);
  const idle = await p.evaluate(() => new Promise((ok) => { const seen = []; const mo = new MutationObserver((l) => l.forEach((m) => seen.push(`${m.attributeName} on ${m.target.nodeName.toLowerCase()}.${String(m.target.className?.baseVal ?? m.target.className).split(" ")[0]}`))); mo.observe(document.body, { subtree: true, attributes: true }); setTimeout(() => { mo.disconnect(); ok(seen); }, 1500); }));
  res(idle.length === 0, `phone: nothing on the page changes while it sits still (${idle.length} changes in 1.5s${idle.length ? ": " + [...new Set(idle)].slice(0, 4).join(", ") : ""})`);
  // opening search lies over the top line: nothing below it moves (R: it nudged the calendar down)
  const y0 = (await p.locator(".cal-view").boundingBox()).y;
  await p.locator(".cal-find").click(); await rest(p);
  res(Math.abs((await p.locator(".cal-view").boundingBox()).y - y0) < 0.5, "phone: opening search leaves the calendar where it is");
  await p.locator("[aria-label='Close search']").click(); await rest(p);
  // a new event opens as a sheet across the whole screen (R: it opened off the screen)
  await p.locator(".cal-new").first().click(); await rest(p);
  // (with no calendar to add to, New event asks for one first: nothing to measure then)
  if (await p.locator(".cal-panel").count()) {
    const sheet = await p.locator(".cal-panel").first().boundingBox(), vw = p.viewportSize().width;
    res(sheet && sheet.x >= -0.5 && Math.abs(sheet.width - vw) < 1, `phone: the New event sheet fits the screen (${JSON.stringify(sheet)})`);
  } else skip("phone: the New event sheet fits the screen (no calendar that can be written to)");
  await p.keyboard.press("Escape"); await rest(p);
  if (await p.locator(".cal-panel, .ask-catch, .set-catch").count()) { await p.keyboard.press("Escape"); await rest(p); }
  await p.locator(".cal-view .mg-day").nth(10).click(); await rest(p);
  res(await p.locator(".cal-daylist").isVisible(), "phone: a tapped day shows its list");
  await p.goBack();
  await rest(p); // (it closes as a drag down would: the month grows, then the list is gone)
  res(await p.locator(".cal-view > .mg:not(.day-open)").isVisible(), "phone: Back goes to the whole month");
  await p.locator(".cal-sidebtn").click();
  await rest(p);
  const box = await p.locator(".cal-side").boundingBox(), page = await p.locator(".cal").boundingBox();
  res(Math.abs(box.y - page.y) < 2 && Math.abs(box.height - page.height) < 2, "phone: the sidebar is full height");
  await p.locator(".cal-scrim").click({ position: { x: page.width - 10, y: page.height / 2 } });
  await rest(p);
  res(!(await p.locator(".cal-side.open").count()), "phone: a tap beside the sidebar closes it");
}

// R: left open over midnight, "today" moves on by itself (it stayed on yesterday, even after Refresh, until a restart);
// and after the computer slept past midnight, coming back to the window moves it on too
async function midnightRolls(b) {
  const pages = [];
  for (const phone of [false, true]) {
    const name = phone ? "phone" : "desktop";
    const p = await b.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone, timezoneId: "Europe/Athens" });
    await p.clock.install({ time: new Date("2026-12-31T23:58:30+02:00") });
    await p.goto(U); await p.clock.runFor(3000);
    const day = () => p.evaluate(() => { const t = document.querySelector(".cal-view .mg-day.today"); return t ? new Date(+t.getAttribute("data-day")).getDate() : null; });
    const before = await day();
    await p.clock.runFor(2 * 60_000); await rest(p);
    const after = await day();
    // asleep: the clock jumps on with no timers run, then the window comes back
    await p.clock.pauseAt(new Date("2027-01-01T23:59:50+02:00")); await p.clock.setSystemTime(new Date("2027-01-02T00:10:00+02:00"));
    await p.evaluate(() => dispatchEvent(new Event("focus"))); await rest(p);
    const woke = await day();
    res(before === 31 && after === 1 && woke === 2, `${name}: today moves on at midnight with the app open (31 → ${after}) and after sleep on coming back (→ ${woke})`);
    pages.push(p);
  }
  // (closed together at the end: the browser here runs in one process, and a closed page could take it with it)
  for (const p of pages) await p.close().catch(() => {});
}

// R: the phone's month had no line under the weekday names (a computer's has one); with a day open the days are in lines too
async function headLine(p) {
  const line = () => p.evaluate(() => { const h = document.querySelector(".cal-view .mg .mg-head"); return h ? getComputedStyle(h).borderBottomWidth : null; });
  const whole = await line();
  await p.locator(".cal-view .mg-day:not(.out)").nth(10).click(); await rest(p);
  const open = await line();
  res(whole === "1px" && open === "1px", `phone: a line under the weekday names, whole month and with a day open (${whole}, ${open})`);
  if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await rest(p); }
}
async function otherSizes(p) {
  await p.setViewportSize({ width: 1280, height: 480 });
  await sideFoot(p, "desktop, a short window");
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.locator(".cal-sidebtn").click();
  await arrows(p, "desktop, sidebar shut");
  await p.locator(".cal-sidebtn").click();
  await p.setViewportSize({ width: 820, height: 800 });
  await arrows(p, "a narrower window");
  await p.setViewportSize({ width: 1280, height: 800 });
}

// (no service worker: putEvents could not reach what it answers)
const PAGE = { serviceWorkers: "block" };
const DESK = { viewport: { width: 1280, height: 800 }, ...PAGE }, PHONE = { ...devices["Pixel 7"], ...PAGE };
// some events on the days the checks open, seven of them on the 21st, and a few from today on
const someEvents = (d) => { const on = (day, h) => new Date(new Date(d).getFullYear(), new Date(d).getMonth(), day, h).getTime();
  return [...Array.from({ length: 7 }, (_, i) => ({ title: `Seven ${i}`, at: on(21, 6 + i), end: on(21, 6 + i) + H / 2 })), ...[2, 9, 10, 11, 12, 15, 24].map((x) => ({ title: `Event ${x}`, at: on(x, 9), end: on(x, 10) })), ...[0, 1, 2, 4].map((n) => ({ title: `Later ${n}`, at: d + n * 24 * H + 14 * H, end: d + n * 24 * H + 15 * H }))]; };
// The parts, each a page of its own: { page, events (put in from the start) , steps } or { steps of the browser }
const PARTS = {
  month: { page: DESK, events: someEvents, steps: [(p) => views(p, "desktop"), (p) => arrows(p, "desktop"), (p) => noCarriedDay(p, "desktop"), wheelWeeks, (p) => monthStates(p, "desktop", false), (p) => roomAfterShort(p, "desktop")] },
  desktop: { page: DESK, events: someEvents, steps: [otherSizes, (p) => searchFromButton(p, "desktop"), (p) => searchKeepsHours(p, "desktop"), (p) => startsInEveryView(p, "desktop"), (p) => deleteAsks(p, "desktop"), (p) => quickSettings(p, "desktop"), (p) => showTasksToggle(p, "desktop"), (p) => moreOpensDay(p, "desktop"), sideNoSideways, (p) => settings(p, "desktop"), sidebar] },
  list: { page: DESK, events: someEvents, steps: [(p) => listSparse(p, "desktop"), (p) => listLinesUp(p, "desktop")], also: [listArrows, overnightAndEscape, calendarList, longList] },
  "list-sizes": { also: [listRests] },
  "list-off": { also: [listNoServer] },
  keys: { also: [keyboardPlace, serverBack, signInEnds] },
  arrows: { also: [arrowsStay] },
  bar: { also: [(b) => periodFits(b, [[700, 1], [900, 1], [1280, 1], [1920, 1]])] },
  "bar-phone": { also: [(b) => periodFits(b, [[320, 1], [360, 1], [390, 1], [412, 1]])] },
  "bar-large": { also: [(b) => periodFits(b, [[320, 1.3], [360, 1.3], [1280, 1.3], [1920, 1.3]])] }, // (larger text)
  "week-drag": { also: [viewDuringDrag, hoursOpenLate] },
  sideways: { also: [sideways] },
  phone: { page: PHONE, events: someEvents, steps: [(p) => views(p, "phone"), (p) => startsInEveryView(p, "phone"), (p) => searchKeepsHours(p, "phone"), (p) => deleteAsks(p, "phone"), (p) => quickSettings(p, "phone"), (p) => showTasksToggle(p, "phone"), (p) => listSparse(p, "phone"), (p) => moreOpensDay(p, "phone"), (p) => arrows(p, "phone"), (p) => noCarriedDay(p, "phone")] },
  "phone-day": { page: PHONE, events: someEvents, steps: [hideDaySmooth, dotsOwnPlaces, dotsEveryTime, slowDragEven, letGoSmooth, (p) => roomAfterShort(p, "phone")] },
  "phone-month": { page: PHONE, events: someEvents, steps: [phoneWeeks, (p) => monthStates(p, "phone", true), pullTurn, (p) => sideFoot(p, "phone", true), headLine, settingsFit, phoneMonth] },
  // (these two save for real, on a server of their own)
  save: { page: DESK, own: true, steps: [(p, own) => quickChanges(p, "desktop", false, own), eventAgain, (p, own) => editKeepsOpen(p, "desktop", false, own), (p, own) => changeHolds(p, "desktop", own), eventAgain, (p, own) => otherCalendar(p, "desktop", own)] },
  "phone-save": { page: PHONE, own: true, steps: [(p, own) => editKeepsOpen(p, "phone", true, own), (p, own) => quickChanges(p, "phone", true, own)] },
  lines: { page: PHONE, steps: [(p) => oneLineUnderNames(p, "phone (412 wide at 2.625)")], also: [sameLineEachWeek, midnightRolls] }, // (last: scaled pages and clocks of their own)
};

(async () => {
  const asked = process.argv.slice(2), unknown = asked.filter((x) => !PARTS[x]);
  if (unknown.length) { console.log(`No part called ${unknown.join(", ")}. The parts: ${Object.keys(PARTS).join(", ")}`); process.exit(2); }
  for (const name of asked.length ? asked : Object.keys(PARTS)) {
    const { page, events, own: ownOne, steps = [], also = [] } = PARTS[name], t0 = Date.now(), errors = [];
    const b = await chromium.launch(), newContext = b.newContext.bind(b);
    b.newContext = async (o) => { const c = await newContext(o); follow(c); return c; };
    let own = null;
    try {
      if (ownOne) own = await ownServer();
      if (page) {
        const p = await (await b.newContext(page)).newPage();
        p.on("pageerror", (e) => errors.push(e.message));
        if (events) await putEvents(p, events);
        await p.goto(own?.url ?? U);
        await p.locator(".cal-views").waitFor({ timeout: 15000 });
        // (the calendars read: before that neither the month nor the welcome is there to look at)
        await p.locator(".cal-first, .cal-view .mg.scroll").first().waitFor({ timeout: 15000 });
        // a step that breaks off fails by itself: the ones after it are still made
        for (const step of steps) try { await step(p, own); } catch (e) { res(false, `${name}: a check broke off: ${e.message.split("\n")[0]}`); }
        res(errors.length === 0, `${name}: no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
      }
      for (const step of also) try { await step(b); } catch (e) { res(false, `${name}: a check broke off: ${e.message.split("\n")[0]}`); }
    } catch (e) { res(false, `${name}: ${e.message.split("\n")[0]}`); }
    await b.close().catch(() => {});
    await own?.stop();
    console.log(`(${name}: ${Math.round((Date.now() - t0) / 1000)}s)`);
  }
  console.log(`${fails ? `${fails} failed` : "all passed"}${skipped.length ? `, ${skipped.length} skipped (not checked on this server)` : ""}`);
  process.exit(fails ? 1 : 0);
})();
