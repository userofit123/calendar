// The README's pictures (docs/screenshots/), taken of the demo build with made-up events on a fixed day, so they come
// out the same each time and hold nobody's data. Nothing is asked of the network. Take them again after a change of looks:
//   npm run build:demo
//   npx playwright install chromium         (once)
//   node scripts/screenshots.cjs            (or: node scripts/screenshots.cjs some/other/folder)
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const WEB = path.join(ROOT, "dist-demo");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "docs/screenshots"));
const NOW = "2027-05-12T10:20:00Z"; // a Wednesday in the middle of a month
const COMPUTER = { width: 1280, height: 800 }, PHONE = { width: 390, height: 844 };

// ---- The made-up calendars. Times are UTC, as is the browser below. No places: the app would look them up on a map.
const CALS = [["personal", "Personal", 16], ["work", "Work", 9], ["family", "Family", 12], ["sport", "Sport", 14]];
const url = (cal) => `https://demo.invalid/cal/${cal}/`;
const EVENTS = [
  // [calendar, title, first day, from, to, repeat rule, notes]; a whole day (or several) has no times: [.., last day]
  ["work", "Stand-up", "2027-04-05", "09:30", "09:45", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH"],
  ["work", "Team meeting", "2027-04-06", "11:00", "12:00", "FREQ=WEEKLY"],
  ["work", "Project review", "2027-05-12", "14:00", "15:00", "", "Bring the latest numbers."],
  ["work", "Interview", "2027-05-13", "13:00", "14:00"],
  ["work", "Budget draft", "2027-05-14", "10:00", "11:30"],
  ["work", "Planning", "2027-05-10", "14:00", "15:30"],
  ["work", "Workshop", "2027-05-20", "10:00", "13:00"],
  ["work", "Report due", "2027-05-28"],
  ["work", "Conference", "2027-05-25", "2027-05-26"],
  ["personal", "Dentist", "2027-05-11", "15:30", "16:00"],
  ["personal", "Lunch with a friend", "2027-05-12", "12:30", "13:30"],
  ["personal", "Library books due", "2027-05-13"],
  ["personal", "Haircut", "2027-05-19", "17:00", "17:45"],
  ["personal", "Book club", "2027-05-06", "19:00", "20:30", "FREQ=WEEKLY;INTERVAL=2"],
  ["personal", "Car service", "2027-05-04", "08:30", "09:30"],
  ["family", "Weekend trip", "2027-05-22", "2027-05-23"],
  ["family", "Family dinner", "2027-05-02", "18:00", "20:00", "FREQ=WEEKLY"],
  ["family", "School concert", "2027-05-14", "17:00", "18:30"],
  ["family", "Birthday party", "2027-05-15", "15:00", "18:00"],
  ["sport", "Swimming", "2027-04-07", "18:00", "19:00", "FREQ=WEEKLY"],
  ["sport", "Morning run", "2027-04-10", "08:00", "08:45", "FREQ=WEEKLY;BYDAY=SA"],
  ["sport", "Gym", "2027-04-05", "18:00", "19:00", "FREQ=WEEKLY"],
];
const ymd = (d) => d.replaceAll("-", "");
const dayAfter = (d) => new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10);
const dav = {};
EVENTS.forEach(([cal, title, day, from, to, rule, notes], i) => {
  const timed = !!to;
  const when = timed ? [`DTSTART:${ymd(day)}T${from.replace(":", "")}00Z`, `DTEND:${ymd(day)}T${to.replace(":", "")}00Z`]
    : [`DTSTART;VALUE=DATE:${ymd(day)}`, `DTEND;VALUE=DATE:${ymd(dayAfter(from ?? day))}`];
  dav[`${url(cal)}${i}.ics`] = { etag: `"${i}"`, data: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Calendar//Calendar//EN", "BEGIN:VEVENT",
    `UID:${i}@calendar-app`, "DTSTAMP:20270401T000000Z", ...when, ...(rule ? [`RRULE:${rule}`] : []), `SUMMARY:${title}`,
    ...(notes ? [`DESCRIPTION:${notes}`] : []), "END:VEVENT", "END:VCALENDAR"].join("\r\n") + "\r\n" };
});
const STORE = {
  "calendar-demo:dav": JSON.stringify(dav),
  "calendar-demo:files": JSON.stringify({ "/data/calendar.json": JSON.stringify({ holidaysChosen: true,
    sources: CALS.map(([id, name, color]) => ({ id, kind: "dav", name, color, hidden: false, url: url(id), dav: { server: "demo", user: null, pass: null } })) }) }),
};

// ---- The pictures: [name, size, view, what to do first]
const view = (name) => async (p) => { await p.locator(".cal-views [role=tab]", { hasText: name }).first().click(); };
const edit = async (p) => {
  await view("Week")(p);
  await p.waitForTimeout(500);
  await p.locator(".cal-view [class*='-ev']", { hasText: "Project review" }).first().click();
  await p.locator(".cal-panel .cp-main").click();
};
const settings = async (p) => { await p.keyboard.press("Control+,"); await p.locator(".set-navb", { hasText: "Appearance" }).first().click(); };
const openDay = async (p) => { await p.locator(".cal-view .mg-day.today:not(.out)").first().click(); };
const SHOTS = [
  ["computer-month", COMPUTER, view("Month")],
  ["computer-week", COMPUTER, view("Week")],
  ["computer-day", COMPUTER, view("Day")],
  ["computer-list", COMPUTER, view("List")],
  ["computer-edit", COMPUTER, edit],
  ["computer-settings", COMPUTER, settings],
  ["phone-month", PHONE, view("Month")],
  ["phone-day", PHONE, async (p) => { await view("Month")(p); await p.waitForTimeout(500); await openDay(p); }],
];

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const f = path.join(WEB, path.normalize(new URL(req.url, "http://x").pathname));
  const file = f.startsWith(WEB + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : path.join(WEB, "index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  if (!fs.existsSync(path.join(WEB, "index.html"))) throw new Error("No dist-demo: run `npm run build:demo` first.");
  fs.mkdirSync(OUT, { recursive: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const png = {};
  let bad = 0;

  for (const mode of ["light", "dark"]) for (const [name, size, go] of SHOTS) {
    const phone = size === PHONE;
    const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, colorScheme: mode, locale: "en-GB", timezoneId: "UTC",
      reducedMotion: "reduce", serviceWorkers: "block", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    await ctx.route((u) => u.origin !== new URL(base).origin, (r) => r.abort());
    await ctx.addInitScript((store) => { for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v); }, STORE);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => { bad++; console.error(`${name}-${mode}: ${e.message}`); });
    await p.clock.install({ time: new Date(NOW) });
    await p.goto(base);
    await p.locator(".cal-view").first().waitFor();
    await go(p);
    await p.mouse.move(size.width - 2, size.height - 2); // no button left looking pressed or pointed at
    await p.evaluate(() => { document.activeElement?.blur(); return document.fonts.ready; });
    await p.waitForTimeout(900);
    png[`${name}-${mode}`] = await p.screenshot();
    await ctx.close();
  }

  // Saved as WebP by the browser itself, so nothing else is needed.
  const tool = await (await browser.newContext()).newPage();
  const webp = async (name, buf, width, quality = 0.86) => {
    const data = await tool.evaluate(async ({ src, width, quality }) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement("canvas");
      c.width = Math.min(width, img.width); c.height = Math.round(img.height * c.width / img.width);
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/webp", quality).split(",")[1];
    }, { src: `data:image/png;base64,${buf.toString("base64")}`, width, quality });
    fs.writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(data, "base64"));
  };
  for (const [name, buf] of Object.entries(png)) await webp(name, buf, name.startsWith("phone") ? 780 : 1920);

  // The first picture: the month on a computer with the phone in front of it, on nothing (it sits on GitHub's own page).
  for (const mode of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 740 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    const src = (n) => `data:image/png;base64,${png[`${n}-${mode}`].toString("base64")}`;
    const line = mode === "dark" ? "#ffffff2e" : "#0000001f", shade = mode === "dark" ? "#000000b3" : "#1b1f2440";
    await p.setContent(`<style>body{margin:0;background:none}img{position:absolute;display:block;outline:1px solid ${line}}
      .c{left:8px;top:8px;width:1104px;border-radius:12px;box-shadow:0 2px 6px ${shade}}
      .p{right:8px;bottom:16px;width:252px;border-radius:26px;box-shadow:0 10px 24px ${shade}}</style>
      <img class="c" src="${src("computer-month")}"><img class="p" src="${src("phone-day")}">`);
    await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
    await webp(`hero-${mode}`, await p.screenshot({ omitBackground: true }), 2000);
    await ctx.close();
  }
  await browser.close();
  server.close();

  const files = fs.readdirSync(OUT).filter((f) => f.endsWith(".webp"));
  for (const f of files) console.log(`${String(Math.round(fs.statSync(path.join(OUT, f)).size / 1024)).padStart(5)} KB  ${f}`);
  console.log(`${files.length} pictures, ${Math.round(files.reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0) / 1024)} KB`);
  if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
