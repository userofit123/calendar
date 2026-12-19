import { hourOpts } from "../lib/calendar.js";
import { ref } from "vue";

// A second time zone beside the hours of the week and day views (Settings > Appearance), on this device: an IANA name
// like "America/New_York", or "" for none.
const KEY = "calendar:zone2";
export const zone2 = ref(localStorage.getItem(KEY) ?? "");
export function setZone2(z) { zone2.value = z ?? ""; if (z) localStorage.setItem(KEY, z); else localStorage.removeItem(KEY); }
// The zone's short name on a day ("EST", "GMT+2"), as the language writes it
export function zoneShort(zone, at = Date.now()) {
  try { return new Intl.DateTimeFormat([], { timeZone: zone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? zone; }
  catch { return zone; }
}
// The time in that zone at a moment, as the hours are written there ("3 PM", "15:30")
export function timeIn(zone, at) {
  try {
    const d = new Date(at), o = { timeZone: zone, hour: "numeric", ...hourOpts };
    const min = Number(new Intl.DateTimeFormat("en", { timeZone: zone, minute: "numeric" }).format(d));
    return new Intl.DateTimeFormat([], min ? { ...o, minute: "2-digit" } : o).format(d);
  } catch { return ""; }
}
