import { ref } from "vue";

// Hebrew dates on the days (Settings > Appearance > Calendar view), on this device: "" (off), "en" or "he".
const KEY = "calendar:hebrew-dates";
export const hebrewDays = ref(localStorage.getItem(KEY) ?? "");
export function setHebrewDays(v) { hebrewDays.value = v ?? ""; if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); }
