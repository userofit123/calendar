import { ref } from "vue";
import { kept, keep } from "../lib/storage.js";

// The calendar new events go to, on this device (Settings > Calendars): a calendar's id, or "" for the first one you
// can write to. A calendar that can't be written to, or is gone, counts as unset.
const KEY = "calendar:default-cal";
export const defaultCal = ref(kept(KEY));
export function setDefaultCal(id) { defaultCal.value = id ?? ""; keep(KEY, id); }
// writable: the calendars that can be written to, in their order → the one to use
export const pickCal = (writable) => writable.find((s) => s.id === defaultCal.value) ?? writable[0] ?? null;
