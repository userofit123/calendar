// The time zone the calendar shows (Settings > Appearance > Time and place): this device's own ("auto"), or one
// chosen there, kept on this device. With one chosen, every day and time in the app is on that zone's clock: the
// device's "local" time is made that zone's for the whole page, before anything else runs (main.js), so the calendar's
// own day and hour sums, and every date shown, follow it without each knowing. Moments themselves (Date.now(), a
// date's getTime(), what the server sends and gets) stay the same: only how a moment reads as a day and an hour
// changes. A new choice starts the app again.
const KEY = "calendar:zone";
const RealDate = Date, RealDTF = Intl.DateTimeFormat;
const deviceZone = (() => { try { return new RealDTF().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } })();

export const zoneChoice = (() => { try { return globalThis.localStorage?.getItem(KEY) || "auto"; } catch { return "auto"; } })();
export const zoneOk = (z) => { try { new RealDTF("en", { timeZone: z }); return true; } catch { return false; } };
export const deviceTimeZone = deviceZone;
// the zone the app shows
export const appZone = zoneChoice !== "auto" && zoneOk(zoneChoice) ? zoneChoice : deviceZone;
export function setZone(v) {
  try { if (!v || v === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch {}
  location.reload();
}

// Makes the page's "local" time the given zone's. Returns false when it is the device's own (nothing to do).
export function useZone(zone, G = globalThis) {
  if (!zone || !zoneOk(zone)) return false;
  const Real = G.Date, DTF = G.Intl.DateTimeFormat, P = Real.prototype;
  const parts = new DTF("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  // minutes the zone's clock is ahead of UTC at a moment; a zone's offset only changes on a whole minute, and the
  // answer is kept by the quarter hour around it (a day's sums ask the same few hundred times)
  const cache = new Map();
  const offsetAt = (ms) => {
    if (!Number.isFinite(ms)) return 0;
    const k = Math.floor(ms / 900_000);
    let o = cache.get(k);
    if (o === undefined) {
      const at = k * 900_000, p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, +x.value]));
      o = Math.round((Real.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - at) / 60_000);
      if (cache.size > 5000) cache.clear();
      cache.set(k, o);
    }
    return o;
  };
  // a moment's wall clock, as a UTC date (its getUTC… are the zone's fields)
  const wall = (ms) => new Real(ms + offsetAt(ms) * 60_000);
  // the moment a wall clock reading is at (the zone's clock; a reading that the clocks skip lands after the change)
  const fromWall = (w) => {
    if (!Number.isFinite(w)) return NaN;
    let t = w - offsetAt(w) * 60_000;
    for (let i = 0; i < 2; i++) { const t2 = w - offsetAt(t) * 60_000; if (t2 === t) break; t = t2; }
    return t;
  };
  const time = (d) => P.getTime.call(d);
  const get = (name) => function () { const t = time(this); return Number.isNaN(t) ? NaN : wall(t)[`getUTC${name}`](); };
  for (const n of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes", "Seconds", "Milliseconds"]) P[`get${n}`] = get(n);
  P.getYear = function () { return this.getFullYear() - 1900; };
  P.getTimezoneOffset = function () { const t = time(this); return Number.isNaN(t) ? NaN : -offsetAt(t); };
  const set = (name) => function (...a) {
    const t = time(this);
    const w = wall(Number.isNaN(t) && name === "FullYear" ? 0 : t);
    w[`setUTC${name}`](...a);
    return P.setTime.call(this, fromWall(w.getTime()));
  };
  for (const n of ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"]) P[`set${n}`] = set(n);
  // what a date says, in words: in the zone unless asked for another
  const withZone = (o) => (o && o.timeZone ? o : { ...(o ?? {}), timeZone: zone });
  const rTLS = P.toLocaleString, rTLD = P.toLocaleDateString, rTLT = P.toLocaleTimeString;
  P.toLocaleString = function (l, o) { return rTLS.call(this, l, withZone(o)); };
  P.toLocaleDateString = function (l, o) { return rTLD.call(this, l, withZone(o)); };
  P.toLocaleTimeString = function (l, o) { return rTLT.call(this, l, withZone(o)); };
  P.toString = function () { return Number.isNaN(time(this)) ? "Invalid Date" : rTLS.call(this, "en-US", { timeZone: zone, dateStyle: "full", timeStyle: "long" }); };
  P.toDateString = function () { return Number.isNaN(time(this)) ? "Invalid Date" : rTLD.call(this, "en-US", { timeZone: zone, weekday: "short", year: "numeric", month: "short", day: "2-digit" }); };
  P.toTimeString = function () { return Number.isNaN(time(this)) ? "Invalid Date" : rTLT.call(this, "en-US", { timeZone: zone, timeStyle: "long" }); };
  // new Date(2027, 0, 5, 9) is 9:00 on the zone's clock; so is a date and time written without a zone ("2027-01-05T09:00")
  const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
  const parseLocal = (s) => { const m = LOCAL.exec(String(s).trim()); return m ? fromWall(Real.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0), +(m[7] ?? 0))) : null; };
  class ZDate extends Real {
    constructor(...a) {
      if (!new.target) return new Real().toString();
      if (a.length >= 2) {
        const n = a.map(Number), y = n[0] >= 0 && n[0] <= 99 ? 1900 + n[0] : n[0];
        super(fromWall(Real.UTC(y, n[1], n[2] ?? 1, n[3] ?? 0, n[4] ?? 0, n[5] ?? 0, n[6] ?? 0)));
      } else if (a.length === 1 && typeof a[0] === "string" && parseLocal(a[0]) !== null) super(parseLocal(a[0]));
      else super(...a);
    }
    static parse(s) { const l = parseLocal(s); return l !== null ? l : Real.parse(s); }
    static [Symbol.hasInstance](x) { return x instanceof Real; }
  }
  ZDate.now = Real.now; ZDate.UTC = Real.UTC;
  G.Date = ZDate;
  // a formatter made without a zone is on the zone's clock too (and says so: resolvedOptions().timeZone)
  function ZDTF(l, o) { return new DTF(l, withZone(o)); }
  ZDTF.prototype = DTF.prototype; ZDTF.supportedLocalesOf = DTF.supportedLocalesOf.bind(DTF);
  G.Intl.DateTimeFormat = ZDTF;
  return true;
}

// Every date in words is in the calendar the grids are drawn in, the Gregorian one, also on a device whose language has
// its own (Persian, Thai): else the title names another month or year than the days under it. The language stays the
// device's. One that asks for a calendar (lib/hebrewDate.js) gets it. Returns false when it is Gregorian already.
export function useGregorian(G = globalThis) {
  const DTF = G.Intl.DateTimeFormat, P = G.Date.prototype;
  if (new DTF().resolvedOptions().calendar === "gregory") return false;
  const greg = (l, o) => (o?.calendar || /-u-(.+-)?ca-/.test(String(l ?? "")) ? o : { ...(o ?? {}), calendar: "gregory" });
  for (const n of ["toLocaleString", "toLocaleDateString"]) { const real = P[n]; P[n] = function (l, o) { return real.call(this, l, greg(l, o)); }; }
  function GDTF(l, o) { return new DTF(l, greg(l, o)); }
  GDTF.prototype = DTF.prototype; GDTF.supportedLocalesOf = DTF.supportedLocalesOf.bind(DTF);
  G.Intl.DateTimeFormat = GDTF;
  return true;
}

// at start (main.js, before anything else): the chosen zone, when it isn't the device's own; and the calendar dates are named in
export function startZone() { useGregorian(); if (appZone !== deviceZone) useZone(appZone); }
