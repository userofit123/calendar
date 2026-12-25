const { chromium, devices } = require("playwright");
// A first look at the real app in a browser: the four views, the one Settings page and its tabs, and the sidebar
// closing cleanly. Run against a server with sign-in off and an empty data folder:
//   npm run build && AUTH=off DATA_DIR=$(mktemp -d) PORT=8099 node server/index.js &
//   CALENDAR_URL=http://localhost:8099/ node e2e/smoke.cjs
const U = process.env.CALENDAR_URL ?? "http://localhost:8099/";
let fails = 0;
const res = (ok, m) => { if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + m); };

// RULE (from the app's owner): Back and Forward ALWAYS sit either side of the period's name (‹ December 2026 ›), in
// every layout and with the sidebar open or shut. See test/bar.test.js and CONTRIBUTING.md.
// Pull to refresh: once the finger lets go the icon goes on turning the same way, never winding back first (R)
// the week-ahead note set aside, if it's up (a click in the page: the note may still be sliding in, and a click that
// waits for it to stand still can wait out its whole time)
const notNow = (p) => p.evaluate(() => document.querySelector(".wr-note [aria-label='Not now']")?.click());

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
  await p.waitForTimeout(1500);
}

// RULE (R): a day reached in Day or Week view isn't marked as picked when Month comes back; only today's mark shows
async function noCarriedDay(p, name) {
  const tab = (v) => p.locator(".cal-views [role=tab]", { hasText: v === "Week" ? /Week|3 days/ : new RegExp(`^${v}$`) }).first();
  for (const v of ["Day", "Week"]) {
    await tab(v).click(); await p.waitForTimeout(300);
    for (let i = 0; i < 3; i++) { await p.locator(".cal-next").click(); await p.waitForTimeout(150); }
    await tab("Month").click(); await p.waitForTimeout(500);
    if (!(await p.locator(".cal-view .mg-day").count())) return;
    const n = await p.locator(".cal-view .mg-day.sel, .cal-daylist").count();
    res(n === 0, `${name}: after ${v} view moves on, Month marks no day as picked (${n})`);
  }
  await p.locator(".cal-today").first().click().catch(() => {});
}

// Settings on a narrow phone (360 wide): no choice's words spill past its button, nothing runs off the screen (R)
async function settingsFit(p) {
  const was = p.viewportSize();
  await p.setViewportSize({ width: 360, height: 760 });
  await p.keyboard.press("Control+,"); await p.waitForTimeout(700);
  for (const n of await p.locator(".set-navb").allInnerTexts()) {
    await p.locator(".set-navb", { hasText: n.trim() }).first().click(); await p.waitForTimeout(400);
    const bad = await p.evaluate(() => [...document.querySelectorAll(".set .seg > button, .set .srow, .set .set-card")]
      .filter((e) => (e.matches(".seg > button") && !e.closest("[role=tablist]") && e.scrollWidth > e.clientWidth + 1) || e.getBoundingClientRect().right > innerWidth + 1)
      .map((e) => e.textContent.trim().slice(0, 24)));
    res(!bad.length, `phone, 360 wide, Settings > ${n.trim()}: everything fits${bad.length ? " (" + bad.join(", ") + ")" : ""}`);
    const tabsOff = await p.evaluate(() => { const nav = document.querySelector(".set-nav"); return nav.scrollWidth > nav.clientWidth + 1 || [...nav.querySelectorAll(".set-navb")].some((b) => { const r = b.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }); });
    res(!tabsOff, `phone, 360 wide, Settings > ${n.trim()}: every page's tab in sight, none cut at the edges`);
  }
  await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  await p.setViewportSize(was);
}

// Phone: hiding a day's list, each day's dots turn into its event rows as the days grow (R): the rows widen out of the
// dots while the days are still growing, the names come in last, and all is done as the days are, nothing after
async function hideDaySmooth(p) {
  const days = p.locator(".cal-view .mg-day:not(.out)");
  if (!(await days.count())) return;
  await days.nth(10).click(); await p.waitForTimeout(800);
  if (!(await p.locator(".dl-hide").count())) return;
  const f = await p.evaluate(() => new Promise((done) => {
    const d = [...document.querySelectorAll(".cal-view .mg-day")].find((x) => x.querySelector(".mg-ev") && x.getBoundingClientRect().height > 0);
    if (!d) return done(null);
    const ev = d.querySelector(".mg-ev"), b = ev.querySelector("b"), out = [];
    // (how much of the row is drawn: cut to the dot's size as it starts, R, then all of it)
    const read = () => { const c = getComputedStyle(ev), w = ev.getBoundingClientRect().width, cut = /inset\(([\d.]+)px ([\d.]+)px/.exec(c.clipPath), t = cut && w ? (w - 2 * +cut[2]) / w : 1;
      out.push([d.getBoundingClientRect().height, c.visibility === "hidden" ? 0 : +c.opacity, t, c.visibility === "hidden" ? 0 : +c.opacity * +getComputedStyle(b).opacity]); };
    read(); document.querySelector(".dl-hide").click();
    const step = () => { read(); if (out.length < 45) requestAnimationFrame(step); else done(out); };
    requestAnimationFrame(step);
  }));
  if (!f) { console.log("SKIP phone: hiding a day's list, the dots turn into rows (no events to see)"); return; }
  const h0 = f[0][0], full = Math.max(...f.map((x) => x[0])), k = (h) => (h - h0) / Math.max(1, full - h0);
  const growing = f.filter((x) => k(x[0]) > 0.05 && k(x[0]) < 0.99);
  const widening = growing.some((x) => x[1] > 0.05 && x[2] < 0.95);
  const namesEarly = f.filter((x) => k(x[0]) < 0.5 && x[3] > 0.05).length;
  const doneAt = f.findIndex((x) => k(x[0]) >= 0.99), late = doneAt < 0 ? -1 : f.slice(doneAt + 1).filter((x) => x[1] < 0.95 || x[3] < 0.95).length;
  res(widening && namesEarly === 0 && late === 0, `phone: hiding a day's list, the dots turn into the rows as the days grow (${widening ? "rows widen as they grow" : "no rows while growing"}, ${namesEarly} frames of names early, ${late} frames late)`);
  await p.waitForTimeout(400);
}

// Phone: a day with seven events. Hiding its list, every dot goes to its own place in one stack down the day's middle,
// none left behind or stuck (R, 0.4.20); then the week review closes with a drag down, and a pull from the top bar
// with a day open refreshes instead of doing nothing (R)
async function dotsOwnPlaces(p) {
  const ok = await p.evaluate(async () => {
    const api = (x) => new URL("api/" + x, location.href).href, h = { "content-type": "application/json" };
    const s = await (await fetch(api("calendar/sources"), { headers: h })).json().catch(() => null);
    const src = s?.sources?.find((x) => x.id === "personal") ?? s?.sources?.[0];
    if (!src) return false;
    const d = new Date(); d.setDate(21);
    for (let i = 0; i < 7; i++) { const at = new Date(d.getFullYear(), d.getMonth(), 21, 6 + i).getTime(); const r = await fetch(api("calendar/event"), { method: "POST", headers: h, body: JSON.stringify({ src: src.id, title: "Seven " + i, allDay: false, at, end: at + 1800000 }) }); if (!r.ok) return false; }
    return true;
  });
  if (!ok) { console.log("SKIP phone: seven events' dots (couldn't add them)"); return; }
  await p.reload(); await p.waitForTimeout(2000);
  const day = p.locator(".cal-view .mg-day:not(.out)").filter({ has: p.locator(".mg-n", { hasText: /^21$/ }) }).first();
  await day.click(); await p.waitForTimeout(1000);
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
  await p.waitForTimeout(600);
  // the week review: a drag down closes it
  const wr = p.locator(".cal-wrev").first();
  if (await wr.count()) {
    await wr.click(); await p.waitForTimeout(800);
    const b = await p.locator(".wr-body").boundingBox(), cdp = await p.context().newCDPSession(p);
    const drag = async (x, y0, y1) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] }); for (let y = y0 + 12; y <= y1; y += 12) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }); await p.waitForTimeout(16); } await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
    await drag(b.x + 100, b.y + 80, b.y + 330); await p.waitForTimeout(900);
    res(!(await p.locator(".wr").count()), "phone: a drag down closes the week review");
    // a day open: a pull from the top bar refreshes, and the day stays open
    await day.click(); await p.waitForTimeout(900);
    await p.evaluate(() => { window.__pulled = 0; const o = window.fetch; window.fetch = (...a) => { if (String(a[0]).includes("calendar/events")) window.__pulled++; return o(...a); }; });
    const bar = await p.locator(".cal-bar").boundingBox();
    await drag(bar.x + bar.width / 2, bar.y + 10, bar.y + 260); await p.waitForTimeout(1500);
    const pulled = await p.evaluate(() => window.__pulled), open = await p.locator(".cal-daylist").count();
    res(pulled > 0 && open > 0, `phone: with a day open, a pull down from the top bar refreshes (${pulled} loads, the day ${open ? "still open" : "closed"})`);
    if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(800); }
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
    await p.waitForTimeout(1200);
    for (let t = 0; t < 3 && !(await isOpen()); t++) { await tap(); await p.waitForTimeout(900); }
    const [all, off, why] = await hidden(); n++; seen = Math.max(seen, all); if (!all || off) { bad++; if (!last) last = `${i}: ${off} of ${all}, ${why}`; }
    await hide(); await p.waitForTimeout(700);
  }
  if (!seen) { console.log("SKIP phone: a day opened and closed 10 times (no events to see)"); return; }
  res(bad === 0, `phone: a day opened and closed 10 times, slowly, quickly and cut short: its dots show every time (${bad} of ${n} times some hidden${last ? ", first: " + last : ""})`);
}

// Phone: a finger drags an open day's list down slowly, 2px a move, and back up without letting go: the month follows
// it evenly, every move, with no jump as it starts and no week moving in steps (R: "like it moves a few pixels at a
// time"). A phone sends no moves for the first few pixels, then one far along.
async function slowDragEven(p) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-view .mg-day:not(.out)")].find((x) => x.querySelector(".mg-n")?.textContent.trim() === "15")?.click());
  await p.waitForTimeout(900);
  if (!(await p.locator(".cal-daylist header").count())) { console.log("SKIP phone: a slow drag (no day list)"); return; }
  const cdp = await p.context().newCDPSession(p), hd = await p.locator(".cal-daylist header").boundingBox(), x = hd.x + 60, y0 = hd.y + 10;
  const look = () => p.evaluate(() => { const b = document.querySelector(".cal-view .mg-body"), t = b.getBoundingClientRect().top;
    const days = [...b.querySelectorAll(".mg-day")].filter((d) => d.getBoundingClientRect().top >= t - 1);
    return [b.getBoundingClientRect().height, days[days.length > 35 ? 35 : days.length - 1]?.getBoundingClientRect().bottom ?? 0]; });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
  const f = [await look()];
  const go = async (dy) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + dy }] }); await p.waitForTimeout(20); f.push(await look()); };
  await go(16); for (let dy = 18; dy <= 70; dy += 2) await go(dy); for (let dy = 68; dy >= 24; dy -= 2) await go(dy);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await p.waitForTimeout(700);
  const jump = f[1][0] - f[0][0];
  const steps = f.slice(2).map((v, i) => [Math.abs(v[0] - f[i + 1][0]), Math.abs(v[1] - f[i + 1][1])]);
  const uneven = steps.filter(([h, w]) => Math.abs(h - 2) > 0.6 || Math.abs(w - 2) > 0.9).length;
  res(jump <= 8 && uneven === 0, `phone: a slow drag on a day's list, the month follows every move evenly (starts ${jump.toFixed(1)}px on, ${uneven} of ${steps.length} moves uneven)`);
  if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(800); }
}

// Phone: a finger drags the day's list down and lets go: the month carries on from where it was, at the finger's
// speed, with no wait and no rush (R: "it doesn't just continue on from where i let go"). The finger is driven in the
// page, one move a frame, 12px each.
async function letGoSmooth(p) {
  const days = p.locator(".cal-view .mg-day:not(.out)");
  if (!(await days.count())) return;
  await days.nth(10).click(); await p.waitForTimeout(900);
  if (!(await p.locator(".dl-hide").count())) return;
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
  if (!r) { console.log("SKIP phone: letting go of a drag on the day's list (no list)"); return; }
  // speeds in px per ms over two frames (by the frames' own times: the test browser drops some), the finger's just
  // before the let-go, the month's right after it (then it may speed up on its own way to the full screen)
  const v = (k) => (r.f[k + 2][1] - r.f[k][1]) / Math.max(1, r.f[k + 2][0] - r.f[k][0]);
  const finger = v(r.rel - 4), after = [0, 1, 2, 3].map((k) => v(r.rel - 1 + k));
  const back = r.f.slice(r.rel - 1, r.rel + 25).some(([, h], k, a) => k && h < a[k - 1][1] - 0.5), still = after[0] < 0.01;
  const rush = Math.max(...after) / finger;
  res(!back && !still && rush <= 2.2, `phone: letting go of a drag, the month carries on at the finger's speed (right after it: ${rush.toFixed(1)} times the finger's${back ? ", went back" : ""}${still ? ", waited" : ""})`);
  await p.waitForTimeout(600);
}

// The sidebar's bottom row (Settings, light or dark) is always in view at the bottom, however short the window: only
// the list above it scrolls (R)
async function sideFoot(p, name, phone) {
  if (phone) { await p.locator(".cal-sidebtn").click(); await p.waitForTimeout(500); }
  const m = await p.evaluate(() => {
    const side = document.querySelector(".cal-side"), foot = document.querySelector(".cal-side-foot"), list = document.querySelector(".cal-side-list");
    if (!side || !foot || !list) return null;
    const s = side.getBoundingClientRect(), f = foot.getBoundingClientRect();
    list.scrollTop = list.scrollHeight;
    const after = foot.getBoundingClientRect();
    return { gap: s.bottom - f.bottom, moved: Math.abs(after.top - f.top), scrolls: getComputedStyle(side).overflowY === "hidden" };
  });
  res(!!m && m.gap >= 0 && m.gap < 40 && m.moved < 1 && m.scrolls, `${name}: the sidebar's row with Settings stays at its bottom${m ? ` (${m.gap.toFixed(0)}px from the bottom)` : ""}`);
  if (phone) { await p.keyboard.press("Escape"); await p.waitForTimeout(400); if (await p.locator(".cal-side.open").count()) await p.locator(".cal-side-top .ib").click(); await p.waitForTimeout(400); }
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
    if (!(await body.count())) { await p.close(); continue; }
    if (await p.locator(".cal-first").count()) { console.log(`SKIP desktop at ${name}: the line under the weekday names (no calendars)`); await p.close(); continue; }
    await notNow(p);
    await p.addStyleTag({ content: ".mg-day, .mg-day * { background: none !important; color: transparent !important; } .mg-day > * { visibility: hidden !important; }" });
    const looks = new Set();
    for (let i = 0; i < 4; i++) {
      const box = await body.boundingBox();
      await p.mouse.move(box.x + 300, box.y + 200); await p.mouse.wheel(0, 100); await p.mouse.move(2, 2);
      await p.waitForTimeout(900);
      const shot = await p.screenshot({ clip: { x: box.x + 40, y: box.y - 3, width: 1, height: 9 } });
      looks.add(shot.toString("base64"));
    }
    res(looks.size === 1, `desktop at ${name}: the line under the weekday names looks the same at every week${looks.size > 1 ? ` (${looks.size} looks)` : ""}`);
  }
}

// R: after changing an event and pressing Save, the event stays open, showing it as it is now (it closed before)
async function editKeepsOpen(p, name, phone) {
  await notNow(p);
  if (phone) {
    await p.locator(".cal-view .mg-day:not(.out)").nth(13).click(); await p.waitForTimeout(800);
    const ev = p.locator(".cal-daylist .dl-ev:not(.task)").first();
    if (!(await ev.count())) {
      console.log(`SKIP ${name}: Save keeps the event open (no event)`);
      if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(800); }
      return;
    }
    await ev.click();
  } else {
    const ev = p.locator(".cal-view .mg-ev").first();
    if (!(await ev.count())) { console.log(`SKIP ${name}: Save keeps the event open (no event)`); return; }
    await ev.click();
  }
  await p.waitForTimeout(700);
  const change = p.locator(".cal-panel .cp-main");
  if (!(await change.count()) || !/Change/.test(await change.innerText())) { console.log(`SKIP ${name}: Save keeps the event open (read only)`); await p.keyboard.press("Escape"); return; }
  await change.click(); await p.waitForTimeout(500);
  const title = p.locator(".cal-panel input").first();
  const was = await title.inputValue(), now = `${was} (moved)`;
  await title.fill(now);
  await p.locator(".cal-panel button", { hasText: /^Save$/ }).first().click();
  await p.waitForTimeout(400);
  const which = p.locator(".cp-which button").first(); if (await which.count()) { await which.click(); }
  await p.waitForTimeout(1500);
  const open = await p.locator(".cal-panel").count(), text = open ? await p.locator(".cal-panel").innerText() : "";
  res(open > 0 && text.includes(now) && !(await p.locator(".cal-panel input").count()), `${name}: after Save the changed event stays open, as it is now`);
  // (put it back)
  if (open) {
    await p.locator(".cal-panel .cp-main").click(); await p.waitForTimeout(400);
    await p.locator(".cal-panel input").first().fill(was);
    await p.locator(".cal-panel button", { hasText: /^Save$/ }).first().click(); await p.waitForTimeout(400);
    if (await which.count()) await which.click();
    await p.waitForTimeout(1200);
  }
  for (let i = 0; i < 3 && (await p.locator(".cal-panel").count()); i++) { await p.keyboard.press("Escape"); await p.waitForTimeout(500); }
  if (phone && (await p.locator(".cal-daylist").count())) { await p.locator(".dl-hide").click(); await p.waitForTimeout(700); }
}

// R: on a phone, after opening New event and closing it, days showed "3 more" or no events at all. The phone's
// keyboard (for Quick add) made the page short; when it grew back, the days kept the short page's room. Here the page
// is made short while the form is open (as a keyboard does), then the form closed and the page given its height back.
async function roomAfterShort(p, name) {
  await notNow(p);
  const vp = p.viewportSize();
  const look = () => p.evaluate(() => ({ bars: document.querySelectorAll(".cal-view .mg-ev").length, more: document.querySelectorAll(".cal-view .mg-more").length, row: document.querySelector(".cal-view .mg-body")?.dataset.row ?? null }));
  const was = await look();
  if (!was.bars) { console.log(`SKIP ${name}: the days' events after a short page (no events)`); return; }
  await p.locator(".cal-new").first().click(); await p.waitForTimeout(300);
  await p.setViewportSize({ width: vp.width, height: Math.round(vp.height / 2) }); await p.waitForTimeout(500);
  // (R, 0.4.17: behind the open form, the days shrank to "3 more" while the keyboard was up)
  const row = () => p.evaluate(() => document.querySelector(".cal-view .mg-body")?.dataset.row ?? null);
  if (name.startsWith("phone")) {
    const open = await look(), r0 = was.row;
    res(open.more === was.more && (await row()) === r0, `${name}: behind the open form, with the keyboard up, the days keep their size (${open.more} "more", weeks ${await row()} high, was ${r0})`);
  }
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
  if (name.startsWith("phone")) res((await look()).more === was.more, `${name}: as the form goes, before the keyboard does, the days keep their size`);
  await p.setViewportSize(vp); await p.waitForTimeout(1000);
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
    await p.waitForTimeout(500);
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
      await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(600);
      const size = w === was.width && h === was.height ? "" : ` (${w} by ${h})`;
      await look("whole month" + size);
      await p.locator(".cal-view .mg-day:not(.out)").nth(10).click(); await p.waitForTimeout(1000);
      await look("a day open" + size);
      if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(800); }
    }
    await p.setViewportSize(was); await p.waitForTimeout(400);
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
  await p.waitForTimeout(900);
  const now = await top();
  res(now > was, `phone: a finger scrolls the month's weeks up and down (${Math.round((now - was) / 86400000)} days on)`);
  const snapped = await body.evaluate((b) => { const r = b.scrollTop / parseFloat(b.dataset.row); return Math.abs(r - Math.round(r)); });
  res(snapped < 0.02, `phone: the weeks snap into place (${snapped.toFixed(2)} off)`);
  const title = await p.locator(".cal-title").innerText();
  await t("touchStart", 330, 400); for (let x = 310; x >= 60; x -= 25) { await t("touchMove", x, 405); await p.waitForTimeout(16); } await t("touchEnd");
  await p.waitForTimeout(900);
  res((await p.locator(".cal-title").innerText()) !== title, "phone: a swipe sideways still goes to another month");
  const first = () => body.evaluate((b) => { const y = b.getBoundingClientRect().top; return [...b.querySelectorAll(".mg-day")].find((d) => d.getBoundingClientRect().bottom > y + 2)?.dataset.day; });
  const bb = await body.boundingBox(), before = await first();
  await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * 0.5); await p.waitForTimeout(900);
  if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(900); }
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
  await pick("Month"); await p.waitForTimeout(800);
  const body = p.locator(".cal-view .mg.scroll .mg-body");
  if (await p.locator(".cal-first").count()) { console.log(`SKIP ${name}: the month in every state (no calendars yet: the welcome shows instead)`); return; }
  if (!(await body.count())) { res(false, `${name}: the month is a page of weeks`); return; }
  const look = () => body.evaluate((b) => { const r = parseFloat(b.dataset.row); return { weeks: Math.round((b.clientHeight / r) * 100) / 100, off: Math.abs(b.scrollTop / r - Math.round(b.scrollTop / r)) }; });
  const want = phone ? 6 : (await look()).weeks;
  const check = async (when) => {
    await p.waitForTimeout(1000);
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
    await p.mouse.wheel(0, 100); await p.waitForTimeout(400); await p.mouse.wheel(0, 100);
    await check("after scrolling");
    await p.locator(".cal-next").first().click();
    await check("after Next");
  }
  for (const v of await views.allInnerTexts()) {
    const label = v.trim();
    if (!label || label === "Month") continue;
    await pick(label); await p.waitForTimeout(500); await pick("Month");
    await check(`after ${label} and back`);
  }
  await p.locator(".cal-today").first().click().catch(() => {});
}

// Computer: the mouse wheel scrolls the page of weeks (a real wheel, not a script's scroll), and it comes to rest with a
// whole week at the top (R: the weeks snap into place)
async function wheelWeeks(p) {
  const body = p.locator(".cal-view .mg.scroll .mg-body");
  if (!(await body.count()) || (await p.locator(".cal-first").count())) return;
  const bb = await body.boundingBox();
  await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  const at = () => body.evaluate((b) => [b.scrollTop, parseFloat(b.dataset.row)]);
  const [a] = await at();
  await body.evaluate((b) => { window.__wf = []; const t0 = performance.now(); const tick = () => { window.__wf.push(b.scrollTop); if (performance.now() - t0 < 800) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await p.mouse.wheel(0, 100); await p.waitForTimeout(1000);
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
    await p.waitForTimeout(250); // (the bar settles a frame after the view changes)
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
    await p.locator(".cal-views [role=tab]", { hasText: label === "Week" ? /Week|3 days/ : new RegExp(`^${label}$`) }).click();
    res(await p.locator(`.cal-view.${cls}`).isVisible(), `${name}: the ${label} view shows`);
  }
  // the keys: m w d a
  await p.locator(".cal").focus();
  await p.keyboard.press("w");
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
      await p.waitForTimeout(400);
      res((await p.locator(".cal-title").innerText()) !== was, `${name}: the month scrolls like a page, and the bar follows it`);
      await body.evaluate((b) => b.scrollBy(0, -b.clientHeight * 2));
      await p.waitForTimeout(300);
    } else res(false, `${name}: the month is one page of weeks`);
  }
}

// List: today's tinted row lines up with every other day (its day number and times at the same place, R)
async function listLinesUp(p, name) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "List")?.click());
  await p.waitForTimeout(900);
  const r = await p.evaluate(() => { const d = [...document.querySelectorAll(".ca-day")]; const t = d.find((x) => x.classList.contains("today")), o = d.find((x) => !x.classList.contains("today") && !x.classList.contains("ca-month"));
    return t && o ? [t.querySelector("h4 b").getBoundingClientRect().left, o.querySelector("h4 b").getBoundingClientRect().left, t.getBoundingClientRect().width, o.getBoundingClientRect().width] : null; });
  if (!r) res(true, `${name}: list lines up (SKIP: no today row)`);
  else res(Math.abs(r[0] - r[1]) < 0.5 && Math.abs(r[2] - r[3]) < 0.5, `${name}: today's row in the list lines up with the others (${r.map(Math.round)})`);
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
  await p.waitForTimeout(700);
}
// Desktop: the search box opens out of the search button's own place, not from past it (R)
// Quick settings (R): the top bar's button opens a small popup under it, inside the window, the period still in the
// bar's middle; a choice there is kept on this device; Esc and a press outside close it
async function quickSettings(p, name) {
  const mid = await p.evaluate(() => { const t = document.querySelector(".cal-title").getBoundingClientRect(), b = document.querySelector(".cal-bar").getBoundingClientRect(); return Math.abs((t.left + t.right) / 2 - (b.left + b.right) / 2); });
  res(mid < 3, `${name}: the period stays in the bar's middle with Quick settings there (${mid.toFixed(1)}px off)`);
  await p.locator(".cal-quick").click(); await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const q = document.querySelector(".qs")?.getBoundingClientRect(), b = document.querySelector(".cal-quick").getBoundingClientRect(); return q && { inside: q.left >= 0 && q.right <= innerWidth && q.bottom <= innerHeight, under: q.top >= b.bottom }; });
  res(!!r && r.inside && r.under, `${name}: Quick settings opens under its button, inside the window`);
  await p.locator(".qs button", { hasText: "When done" }).click(); await p.waitForTimeout(200);
  const kept = await p.evaluate(() => localStorage.getItem("calendar:done-by"));
  await p.locator(".qs button", { hasText: "On due date" }).click(); await p.waitForTimeout(200);
  res(kept === "at", `${name}: "When done" is kept on this device (${kept})`);
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  const a = await p.locator(".qs").count();
  await p.locator(".cal-quick").click(); await p.waitForTimeout(400);
  const box = await p.locator(".cal-view").boundingBox();
  await p.mouse.click(box.x + 20, box.y + box.height - 20); await p.waitForTimeout(400);
  const b = await p.locator(".qs").count(), panel = await p.locator(".cal-panel").count();
  res(a === 0 && b === 0 && panel === 0, `${name}: Esc and a press outside close Quick settings, and the press goes no further`);
}

// Show tasks (R): off in Quick settings hides every task in the month (done or not) and greys out the completed-task
// choices; on brings them back (skipped where the month has no tasks)
async function showTasksToggle(p, name) {
  const tasks = () => p.locator(".cal-view .mg-ev.task, .cal-view .wg-ev.task, .cal-daylist .dl-ev.task").count();
  // two tasks today, one done (as Priore's come), whatever the month has
  await p.evaluate(() => {
    window.__realFetch = window.__realFetch || window.fetch; const real = window.__realFetch, was = window.fetch;
    window.__beforeTasks = was;
    window.fetch = async (u, o) => {
      const r = await was(u, o); if (!String(u).includes("api/calendar/events")) return r;
      const j = await r.clone().json(), d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const n = new Date(d); n.setDate(n.getDate() + 1); const next = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
      const at = new Date(day + "T00:00").getTime();
      for (const [t, done] of [["Pay the bill", false], ["Call the bank", true]]) j.events.push({ title: t, src: "focus", color: 5, allDay: true, day, endDay: next, at, end: at + 864e5, task: true, done, uid: "t-" + t });
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    };
  });
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click()); await p.waitForTimeout(2500);
  const before = await tasks();
  if (!before) { res(false, `${name}: the tasks put in for the check show`); return; }
  await p.locator(".cal-quick").click(); await p.waitForTimeout(400);
  const tog = p.locator(".qs .qs-tog", { hasText: "Show tasks" }).locator("input");
  await tog.uncheck(); await p.waitForTimeout(1200);
  const off = await tasks();
  const greyed = await p.evaluate(() => { const r = [...document.querySelectorAll(".qs .qs-tog")].find((x) => /completed/.test(x.textContent)); return !!r && r.classList.contains("off") && r.querySelector("input").disabled && [...document.querySelectorAll(".qs .qs-sub button")].every((b) => b.disabled); });
  const kept = await p.evaluate(() => localStorage.getItem("calendar:show-tasks"));
  await tog.check(); await p.waitForTimeout(1200);
  const back = await tasks();
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  await p.evaluate(() => { window.fetch = window.__beforeTasks; });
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
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click()); await p.waitForTimeout(2500);
  const m = await p.evaluate(() => { const today = document.querySelector(".cal-view .mg-day.today"), more = today?.querySelector(".mg-more"), ev = today?.querySelector(".mg-ev");
    return more && ev ? { mh: more.getBoundingClientRect().height, eh: ev.getBoundingClientRect().height, cut: today.scrollHeight > today.clientHeight + 1 } : null; });
  res(!!m && Math.abs(m.mh - m.eh) <= 1.5, `${name}: a busy day shows "more" as a row the events' height (${m ? m.mh.toFixed(1) + " vs " + m.eh.toFixed(1) : "no more row"})`);
  if (m) {
    await p.locator(".cal-view .mg-day.today .mg-more").click(); await p.waitForTimeout(900);
    const v = await p.evaluate(() => document.querySelector(".cal-views [aria-selected=true]")?.textContent.trim());
    // (R: a computer goes to the day in Day view; a phone opens the day's list under the month, as before)
    if (name === "phone") {
      const sheet = await p.locator(".cal-daylist").count();
      res(v === "Month" && sheet === 1, `phone: pressing "more" opens the day under the month, not Day view (${v}, day list ${sheet})`);
      if (await p.locator(".dl-hide").count()) { await p.locator(".dl-hide").click(); await p.waitForTimeout(800); }
    } else res(v === "Day", `${name}: pressing "more" opens that day in Day view (${v})`);
  }
  await p.evaluate(() => { window.fetch = window.__realFetch; [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click(); document.querySelector(".cal-refresh, .cal-side-refresh")?.click(); });
  await p.waitForTimeout(2000);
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
  await p.evaluate(() => document.querySelector(".cal-refresh, .cal-side-refresh")?.click()); await p.waitForTimeout(2500);
  const title = () => p.evaluate(() => document.querySelector(".cal-title")?.childNodes[0]?.textContent?.trim() ?? "");
  const box = await p.locator(".cal-agenda").boundingBox();
  const t0 = await title();
  if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); for (let i = 0; i < 4; i++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(700); } }
  const t1 = await title();
  const months = [];
  for (let i = 0; i < 4; i++) { await p.locator(".cal-next, [aria-label^='Next']").first().click(); await p.waitForTimeout(1100); months.push(await title()); }
  for (let i = 0; i < 4; i++) { await p.locator(".cal-prev, [aria-label^='Previous']").first().click(); await p.waitForTimeout(1100); months.push(await title()); }
  const n = (t) => { const d = new Date("1 " + t); return d.getFullYear() * 12 + d.getMonth(); };
  const steps = months.map((m, i) => n(m) - n(i ? months[i - 1] : t1));
  const ok = n(t1) > n(t0) && steps.slice(0, 4).every((x) => x === 1) && steps.slice(4).every((x) => x === -1);
  res(ok, `${name}: List with one sparse calendar scrolls (${t0} → ${t1}) and the arrows go a month at a time (${months.join(", ")})`);
  await p.evaluate(() => { window.fetch = window.__beforeSparse; });
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click()); await p.waitForTimeout(800);
}

async function startsInEveryView(p, name) {
  for (const v of ["agenda", "week", "day", "month"]) {
    const errs = []; const on = (e) => errs.push(e.message); p.on("pageerror", on);
    await p.evaluate((v) => localStorage.setItem("calendar:view", v), v); await p.reload(); await p.locator(".cal-views").waitFor({ timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(800);
    const ok = (await p.locator(".cal-bar").count()) === 1 && (await p.locator(".crash").count()) === 0;
    p.off("pageerror", on);
    res(ok && !errs.length, `${name}: the app starts in ${v === "agenda" ? "List" : v} view${errs.length ? ` (${errs[0]})` : ""}`);
  }
}

// Deleting an event asks first (R): a window names it and its calendar; Cancel keeps it
async function deleteAsks(p, name) {
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "List")?.click());
  await p.waitForTimeout(1200);
  // the first event that can be changed (one with Delete); none in this setup (the release's own server has no calendar): skipped
  const evs = p.locator(".ca-ev"), n = Math.min(await evs.count(), 12);
  let title = null;
  for (let i = 0; i < n && title == null; i++) {
    await evs.nth(i).click(); await p.waitForTimeout(600);
    if (await p.locator(".cal-panel .cp-del").count()) title = (await evs.nth(i).locator("b").first().innerText()).trim();
    else { await p.keyboard.press("Escape"); await p.waitForTimeout(300); }
  }
  if (title == null) {
    console.log(`SKIP ${name}: Delete asks first (no event that can be changed)`);
    await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
    await p.waitForTimeout(800);
    return;
  }
  const del = p.locator(".cal-panel .cp-del");
  await del.click(); await p.waitForTimeout(500);
  let which = p.locator(".cal-panel .cp-which button.danger");
  if (await which.count()) { await which.first().click(); await p.waitForTimeout(500); }
  const dlg = p.locator(".ask[role=alertdialog]");
  const text = (await dlg.innerText().catch(() => "")).replace(/\n/g, " ");
  res(/Delete/.test(text) && text.includes(title.slice(0, 10)), `${name}: Delete asks first, naming it ("${text.slice(0, 80)}")`);
  await dlg.locator("button", { hasText: /Cancel|Keep|No/ }).first().click().catch(() => p.keyboard.press("Escape"));
  await p.waitForTimeout(600);
  res((await dlg.count()) === 0 && (await p.locator(".cal-panel").count()) === 1, `${name}: Cancel keeps the event`);
  await p.keyboard.press("Escape"); await p.waitForTimeout(400);
  await p.evaluate(() => [...document.querySelectorAll(".cal-views [role=tab]")].find((t) => t.textContent.trim() === "Month")?.click());
  await p.waitForTimeout(800);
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
  await p.keyboard.press("Escape"); await p.waitForTimeout(500);
}

async function settings(p, name) {
  await p.locator(".cal-set").click();
  const tabs = p.locator(".set-navb");
  await tabs.first().waitFor();
  const labels = (await tabs.allInnerTexts()).map((t) => t.trim());
  res(["Calendars", "Notifications", "Appearance", "Devices", "Account", "Backup", "About"].every((l) => labels.includes(l)), `${name}: one Settings page with every tab (${labels.join(", ")})`);
  for (const l of labels) {
    await tabs.filter({ hasText: new RegExp(`^${l}$`) }).first().click();
    res(await p.locator(".set-body").isVisible(), `${name}: the ${l} tab opens`);
  }
  await p.locator("[aria-label='Close settings']").click();
  res(await p.locator(".set-navb").count() === 0, `${name}: Settings closes`);
}

async function sidebar(p) {
  const btn = p.locator(".cal-sidebtn");
  if (await p.locator(".cal").evaluate((e) => e.classList.contains("side-shut"))) await btn.click();
  await p.waitForTimeout(600);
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
  await p.locator(".cal-views button", { hasText: "Month" }).click();
  res(await p.locator(".cal-view > .mg:not(.day-open)").isVisible() && (await p.locator(".cal-daylist").count()) === 0, "phone: the month fills the screen");
  // nothing changes by itself while the page sits still: a row of choices once measured itself again every frame,
  // forever (the Light or dark row on a phone), which weighed on every glide (R: choppy)
  // (after the steps before it have settled: a toast leaving, a refresh finishing)
  await p.waitForTimeout(6000);
  const idle = await p.evaluate(() => new Promise((ok) => { const seen = []; const mo = new MutationObserver((l) => l.forEach((m) => seen.push(`${m.attributeName} on ${m.target.nodeName.toLowerCase()}.${String(m.target.className?.baseVal ?? m.target.className).split(" ")[0]}`))); mo.observe(document.body, { subtree: true, attributes: true }); setTimeout(() => { mo.disconnect(); ok(seen); }, 1500); }));
  res(idle.length === 0, `phone: nothing on the page changes while it sits still (${idle.length} changes in 1.5s${idle.length ? ": " + [...new Set(idle)].slice(0, 4).join(", ") : ""})`);
  // opening search lies over the top line: nothing below it moves (R: it nudged the calendar down)
  const y0 = (await p.locator(".cal-view").boundingBox()).y;
  await p.locator(".cal-find").click(); await p.waitForTimeout(500);
  res(Math.abs((await p.locator(".cal-view").boundingBox()).y - y0) < 0.5, "phone: opening search leaves the calendar where it is");
  await p.locator("[aria-label='Close search']").click(); await p.waitForTimeout(500);
  // a new event opens as a sheet across the whole screen (R: it opened off the screen)
  await p.locator(".cal-new").first().click(); await p.waitForTimeout(700);
  // (with no calendar to add to, New event asks for one first: nothing to measure then)
  if (await p.locator(".cal-panel").count()) {
    const sheet = await p.locator(".cal-panel").first().boundingBox(), vw = p.viewportSize().width;
    res(sheet && sheet.x >= -0.5 && Math.abs(sheet.width - vw) < 1, `phone: the New event sheet fits the screen (${JSON.stringify(sheet)})`);
  }
  await p.keyboard.press("Escape"); await p.waitForTimeout(600);
  if (await p.locator(".cal-panel, .ask-catch, .set-catch").count()) { await p.keyboard.press("Escape"); await p.waitForTimeout(600); }
  await p.locator(".cal-view .mg-day").nth(10).click();
  res(await p.locator(".cal-daylist").isVisible(), "phone: a tapped day shows its list");
  await p.goBack();
  await p.waitForTimeout(800); // (it closes as a drag down would: the month grows, then the list is gone)
  res(await p.locator(".cal-view > .mg:not(.day-open)").isVisible(), "phone: Back goes to the whole month");
  await p.locator(".cal-sidebtn").click();
  await p.waitForTimeout(500);
  const box = await p.locator(".cal-side").boundingBox(), page = await p.locator(".cal").boundingBox();
  res(Math.abs(box.y - page.y) < 2 && Math.abs(box.height - page.height) < 2, "phone: the sidebar is full height");
  await p.locator(".cal-scrim").click({ position: { x: page.width - 10, y: page.height / 2 } });
  await p.waitForTimeout(500);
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
    await p.clock.runFor(2 * 60_000); await p.waitForTimeout(300);
    const after = await day();
    // asleep: the clock jumps on with no timers run, then the window comes back
    await p.clock.pauseAt(new Date("2027-01-01T23:59:50+02:00")); await p.clock.setSystemTime(new Date("2027-01-02T00:10:00+02:00"));
    await p.evaluate(() => dispatchEvent(new Event("focus"))); await p.waitForTimeout(300);
    const woke = await day();
    res(before === 31 && after === 1 && woke === 2, `${name}: today moves on at midnight with the app open (31 → ${after}) and after sleep on coming back (→ ${woke})`);
    pages.push(p);
  }
  // (closed together at the end: the browser here runs in one process, and a closed page could take it with it)
  for (const p of pages) await p.close().catch(() => {});
}

(async () => {
  const b = await chromium.launch();
  try {
    const errors = [];
    const desk = await b.newPage({ viewport: { width: 1280, height: 800 } });
    desk.on("pageerror", (e) => errors.push(e.message));
    await desk.goto(U);
    await desk.locator(".cal-views").waitFor({ timeout: 15000 });
    await views(desk, "desktop");
    await arrows(desk, "desktop");
    await noCarriedDay(desk, "desktop");
    await wheelWeeks(desk);
    await monthStates(desk, "desktop", false);
    await desk.setViewportSize({ width: 1280, height: 480 });
    await sideFoot(desk, "desktop, a short window");
    await desk.setViewportSize({ width: 1280, height: 800 });
    await editKeepsOpen(desk, "desktop");
    await roomAfterShort(desk, "desktop");
    await desk.locator(".cal-sidebtn").click();
    await arrows(desk, "desktop, sidebar shut");
    await desk.locator(".cal-sidebtn").click();
    await desk.setViewportSize({ width: 820, height: 800 });
    await arrows(desk, "a narrower window");
    await desk.setViewportSize({ width: 1280, height: 800 });
    await searchFromButton(desk, "desktop");
    await startsInEveryView(desk, "desktop");
    await deleteAsks(desk, "desktop");
    await quickSettings(desk, "desktop");
    await showTasksToggle(desk, "desktop");
    await listSparse(desk, "desktop");
    await moreOpensDay(desk, "desktop");
    await sideNoSideways(desk);
    await listLinesUp(desk, "desktop");
    await settings(desk, "desktop");
    await sidebar(desk);
    const ctx = await b.newContext({ ...devices["Pixel 7"] });
    const phone = await ctx.newPage();
    phone.on("pageerror", (e) => errors.push(e.message));
    await phone.goto(U);
    await phone.locator(".cal-views").waitFor({ timeout: 15000 });
    await views(phone, "phone");
    await startsInEveryView(phone, "phone");
    await deleteAsks(phone, "phone");
    await quickSettings(phone, "phone");
    await showTasksToggle(phone, "phone");
    await listSparse(phone, "phone");
    await moreOpensDay(phone, "phone");
    await arrows(phone, "phone");
    await noCarriedDay(phone, "phone");
    await hideDaySmooth(phone);
    await dotsOwnPlaces(phone);
    await dotsEveryTime(phone);
    await slowDragEven(phone);
    await letGoSmooth(phone);
    await phoneWeeks(phone);
    await monthStates(phone, "phone", true);
    await pullTurn(phone);
    await sideFoot(phone, "phone", true);
    await editKeepsOpen(phone, "phone", true);
    await roomAfterShort(phone, "phone");
    await oneLineUnderNames(phone, "phone (412 wide at 2.625)");
    // R: the phone's month had no line under the weekday names (a computer's has one)
    const headLine = async () => phone.evaluate(() => { const h = document.querySelector(".cal-view .mg .mg-head"); return h ? getComputedStyle(h).borderBottomWidth : null; });
    const whole = await headLine();
    await phone.locator(".cal-view .mg-day:not(.out)").nth(10).click(); await phone.waitForTimeout(900);
    const open = await headLine(); // (R: with a day open the days are in lines too)
    res(whole === "1px" && open === "1px", `phone: a line under the weekday names, whole month and with a day open (${whole}, ${open})`);
    if (await phone.locator(".dl-hide").count()) { await phone.locator(".dl-hide").click(); await phone.waitForTimeout(800); }
    await settingsFit(phone);
    await phoneMonth(phone);
    res(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
    await sameLineEachWeek(b); // (last: its page, scaled, is a window of its own)
    await midnightRolls(b);
  } catch (e) { fails++; console.log("FAIL " + e.message); }
  await b.close();
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
})();
