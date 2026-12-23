import { ref } from "vue";

// Hebrew dates on the days (Settings > Appearance > Calendar view), on this device: "" (off), "en" or "he".
const KEY = "calendar:hebrew-dates";
export const hebrewDays = ref(localStorage.getItem(KEY) ?? "");
export function setHebrewDays(v) { hebrewDays.value = v ?? ""; if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); }

// The week review at the start of the week (WeekReview.vue), on this device: on unless turned off.
const REVIEW = "calendar:week-review";
export const weekReviewOn = ref(localStorage.getItem(REVIEW) !== "off");
export function setWeekReviewOn(on) { weekReviewOn.value = !!on; localStorage.setItem(REVIEW, on ? "on" : "off"); }

// Tasks (Priore's) in the calendar at all (Settings > Appearance > Calendar view, and Quick settings), on this device:
// shown unless turned off; off hides every task, done or not
const TASKS = "calendar:show-tasks";
export const showTasks = ref(localStorage.getItem(TASKS) !== "off");
export function setShowTasks(on) { showTasks.value = !!on; localStorage.setItem(TASKS, on ? "on" : "off"); }

// Done Priore tasks (Settings > Appearance > Calendar view), on this device: shown on their day, faded and struck
// through, unless turned off
const DONE = "calendar:show-done";
export const showDone = ref(localStorage.getItem(DONE) !== "off");
export function setShowDone(on) { showDone.value = !!on; localStorage.setItem(DONE, on ? "on" : "off"); }
// ...on their due day ("due"), or when they were done ("at": every task done in view, at that time), on this device
const DONE_BY = "calendar:done-by";
export const doneBy = ref(localStorage.getItem(DONE_BY) === "at" ? "at" : "due");
export function setDoneBy(v) { doneBy.value = v === "at" ? "at" : "due"; localStorage.setItem(DONE_BY, doneBy.value); }
// what an ask for events adds for it
export const doneParam = () => (doneBy.value === "at" ? "&done=at" : "");
// what of a list of events shows, by those two
export const withDone = (list) => (!showTasks.value ? list.filter((e) => !e.task) : showDone.value ? list : list.filter((e) => !(e.task && e.done)));

// Past events dimmed (Settings > Appearance > Calendar view): what has ended shows fainter, still readable and pressable
const DIM = "calendar:dim-past";
export const dimPast = ref(localStorage.getItem(DIM) === "on");
export function setDimPast(on) { dimPast.value = !!on; localStorage.setItem(DIM, on ? "on" : "off"); }
// the time, a minute at a time, so what has just ended dims without a reload
export const nowMin = ref(Date.now());
setInterval(() => (nowMin.value = Date.now()), 60_000);
// has e ended (dimmed when that is turned on)? end: when it ends (ms)
export const dimmed = (end) => dimPast.value && end <= nowMin.value;
