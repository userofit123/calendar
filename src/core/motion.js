import { motionLevel } from "./theme.js";

// For animations made in JS (Web Animations, FLIP): the same motion level as the CSS tokens (tokens.css --dur-*).
// motionMs(240): how long it should take at this level (0 when motion is off: skip the animation).
// moves(): may things travel and grow, or only fade? (false for calm and off).
// level(): "lively", "normal", "calm" or "off".
const SCALE = { lively: 1.15, normal: 1, calm: 0.6, off: 0 };
export const level = () => motionLevel();
export const motionMs = (ms) => Math.round(ms * (SCALE[motionLevel()] ?? 1));
export const moves = () => { const l = motionLevel(); return l === "normal" || l === "lively"; };
// How far things travel, px (the --move token), and the curves (tokens.css), for element.animate().
export const movePx = (px = 12) => ({ lively: px * 4 / 3, normal: px, calm: px / 3, off: 0 })[motionLevel()] ?? px;
export const EASE = { out: "cubic-bezier(.23, 1, .32, 1)", inOut: "cubic-bezier(.77, 0, .175, 1)", drawer: "cubic-bezier(.32, .72, 0, 1)",
  // a phone's day opening and closing (R: one motion, no slowing down part way): eases in and out, no long tail, and
  // the month's height, the dots and rows, and the day's list all go along it together
  day: "cubic-bezier(.4, 0, .2, 1)", settle: "cubic-bezier(.34, 1.18, .64, 1)" };
// element.animate() that respects the level: no animation at all when off (returns null; run what comes after at once).
export function animate(el, frames, opts) {
  const ms = motionMs(opts?.duration ?? 200);
  if (!el || !ms) return null;
  return el.animate(frames, { easing: EASE.out, ...opts, duration: ms });
}
