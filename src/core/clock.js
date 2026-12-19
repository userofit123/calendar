// The time's form for the whole account (Settings > Appearance: Automatic, 24-hour, 12-hour), kept on the Calendar
// server so every device shows times the same way, and reminders say them so too (server/reminders.js). Each device
// keeps a copy (lib/calendar.js: clockChoice); a device whose copy differs takes the account's and starts again.
import { call } from "./server.js";
import { clockChoice, keepClock } from "../lib/calendar.js";

const mine = () => (clockChoice === "auto" ? "" : clockChoice);
export async function syncClock() {
  try {
    const s = await call("reminders/settings");
    if (typeof s?.clock === "string" && s.clock !== mine()) { keepClock(s.clock || "auto"); location.reload(); }
  } catch {}
}
export async function setClock(v) {
  const c = v === "auto" ? "" : v;
  try { await call("reminders/settings", { method: "PUT", body: { clock: c } }); } catch {}
  keepClock(v);
  location.reload();
}
