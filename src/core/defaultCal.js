import { ref } from "vue";

// The calendar new events go to, on this device (Settings > Calendars): a calendar's id, or "" for the first one you
// can write to. A calendar that can't be written to, or is gone, counts as unset.
const KEY = "calendar:default-cal";
export const defaultCal = ref(localStorage.getItem(KEY) ?? "");
export function setDefaultCal(id) { defaultCal.value = id ?? ""; if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); }
// writable: the calendars that can be written to, in their order → the one to use
export const pickCal = (writable) => writable.find((s) => s.id === defaultCal.value) ?? writable[0] ?? null;
