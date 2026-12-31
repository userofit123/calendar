// The time's form for the whole account (Settings > Appearance: Automatic, 24-hour, 12-hour), kept on the Calendar
// server so every device shows times the same way, and reminders say them so too (server/reminders.js). Each device
// keeps a copy (lib/calendar.js: clockChoice); a device whose copy differs takes the account's and starts again.
import { call, noServer } from "./server.js";
import { save } from "./save.js";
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
  // (with no server, this device's own copy is all there is)
  if (!noServer() && !(await save(call("reminders/settings", { method: "PUT", body: { clock: c } }), { title: "Couldn't change the time format" }))) return;
  keepClock(v);
  location.reload();
}
