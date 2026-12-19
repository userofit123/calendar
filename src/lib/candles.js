// Shabbat and holiday candle-lighting and Havdalah times for a place, as a calendar link from Hebcal.com (its
// Jewish calendar REST API, iCalendar out: hebcal.com/home/195), subscribed like any web link. Only the place's
// point, its time zone and the minutes before sunset are in the link. Times by Hebcal.com (CC BY 4.0).
export const CANDLE_MINUTES = [18, 20, 30, 40];

export function candlesUrl({ lat, lon, tzid, minutes = 18 }) {
  const q = new URLSearchParams({ v: "1", cfg: "ics", c: "on", b: String(CANDLE_MINUTES.includes(minutes) ? minutes : 18), M: "on",
    latitude: Number(lat).toFixed(4), longitude: Number(lon).toFixed(4), tzid, year: "now" });
  return `https://www.hebcal.com/hebcal?${q}`;
}
