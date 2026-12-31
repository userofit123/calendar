import { ref } from "vue";
import { kept, keep } from "../lib/storage.js";
import { clockNow } from "./today.js";

// Hebrew dates on the days (Settings > Appearance > Calendar view), on this device: "" (off), "en" or "he".
const KEY = "calendar:hebrew-dates";
export const hebrewDays = ref(kept(KEY));
export function setHebrewDays(v) { hebrewDays.value = v ?? ""; keep(KEY, v); }

// The week review at the start of the week (WeekReview.vue), on this device: on unless turned off.
const REVIEW = "calendar:week-review";
export const weekReviewOn = ref(kept(REVIEW) !== "off");
export function setWeekReviewOn(on) { weekReviewOn.value = !!on; keep(REVIEW, on ? "on" : "off"); }

// Tasks (Priore's) in the calendar at all (Settings > Appearance > Calendar view, and Quick settings), on this device:
// shown unless turned off; off hides every task, done or not
const TASKS = "calendar:show-tasks";
export const showTasks = ref(kept(TASKS) !== "off");
export function setShowTasks(on) { showTasks.value = !!on; keep(TASKS, on ? "on" : "off"); }

// Done Priore tasks (Settings > Appearance > Calendar view), on this device: shown on their day, faded and struck
// through, unless turned off
const DONE = "calendar:show-done";
export const showDone = ref(kept(DONE) !== "off");
export function setShowDone(on) { showDone.value = !!on; keep(DONE, on ? "on" : "off"); }
// ...on their due day ("due"), or when they were done ("at": every task done in view, at that time), on this device
const DONE_BY = "calendar:done-by";
export const doneBy = ref(kept(DONE_BY) === "at" ? "at" : "due");
export function setDoneBy(v) { doneBy.value = v === "at" ? "at" : "due"; keep(DONE_BY, doneBy.value); }
// what an ask for events adds for it
export const doneParam = () => (doneBy.value === "at" ? "&done=at" : "");
// what of a list of events shows, by those two
export const withDone = (list) => (!showTasks.value ? list.filter((e) => !e.task) : showDone.value ? list : list.filter((e) => !(e.task && e.done)));

// Past events dimmed (Settings > Appearance > Calendar view): what has ended shows fainter, still readable and pressable
const DIM = "calendar:dim-past";
export const dimPast = ref(kept(DIM) === "on");
export function setDimPast(on) { dimPast.value = !!on; keep(DIM, on ? "on" : "off"); }
// has e ended (dimmed when that is turned on)? end: when it ends (ms). It dims by itself, without a reload
export const dimmed = (end) => dimPast.value && end <= clockNow.value;
