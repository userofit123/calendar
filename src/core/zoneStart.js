// First of all (main.js imports it first): the time zone chosen in Settings, so every date made after it reads on
// that zone's clock (core/zone.js).
import { startZone } from "./zone.js";
startZone();
