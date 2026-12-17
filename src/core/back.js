import { watch, onUnmounted, inject, provide, reactive, nextTick } from "vue";
// (no lock screen in this app: nothing is ever locked)
const lock = { locked: false };

// One way to close whatever is on top: Escape on a computer, the Back button or gesture on a phone.
// Each open panel registers how to close itself; the newest one *that is on screen* closes first.
// A panel inside an app that is in the background (another app in front, or the home screen) is skipped,
// so Back never changes something you can't see.
//
// Every step adds one entry to the browser history (a "token"), so the phone's Back button has something to
// pop instead of leaving Calendar. Tokens aren't tied to a step: Back spends one and closes the newest step on screen.
const stack = [];
let tokens = 0, seq = 0;
const SCOPE = Symbol("back-scope");
const TITLES = Symbol("back-titles");

// History changes go one at a time: history.back() finishes later (with a popstate), and a pushState made
// meanwhile would be undone by it instead, leaving the next back() to walk out of Calendar. So while one of our
// own back() calls is on its way, the next changes wait for it. And back() is only ever used on an entry that
// Calendar itself added (it carries { calendar }), so it can never leave the page.
let pending = null;
const queue = [];
const run = (op) => (pending ? queue.push(op) : op());
function settled() { clearTimeout(pending); pending = null; while (!pending && queue.length) queue.shift()(); }
// A browser skips, on Back, history entries that were added without a tap or a key just before (Chrome's guard
// against pages that trap Back). Something opened by a press-and-hold (a menu) opens from a timer, with no tap yet:
// its entry waits for the finger to lift (that counts as a tap), so Back really closes it.
let waiting = false;
const EVENTS = ["pointerup", "touchend", "keydown", "click"];
function entryOnNextTap() {
  if (waiting) return;
  waiting = true;
  const go = () => { EVENTS.forEach((t) => removeEventListener(t, go, true)); waiting = false; ensureTokens(); };
  EVENTS.forEach((t) => addEventListener(t, go, true));
}
const addEntry = () => run(() => {
  if (navigator.userActivation && !navigator.userActivation.isActive) return entryOnNextTap();
  try { history.pushState({ calendar: ++seq }, ""); tokens++; } catch { /* history not allowed here */ }
});
const takeEntry = (wanted) => run(() => {
  if (!(tokens > wanted()) || !history.state?.calendar) return;
  tokens--;
  pending = setTimeout(settled, 600); // in case no popstate ever comes
  history.back();
});

const active = (e) => !e.visible || e.visible();
const activeCount = () => stack.filter(active).length;
// Make sure every step on screen has a history entry to pop (one may have been spent while its app was hidden).
const ensureTokens = () => run(() => { while (tokens < activeCount()) { try { history.pushState({ calendar: ++seq }, ""); tokens++; } catch { return; } } });
function push(close, visible, last, { low = false, esc = true } = {}) {
  const entry = { close, visible, last, low, esc };
  stack.push(entry);
  addEntry();
  return entry;
}
function drop(entry) {
  const i = stack.indexOf(entry);
  if (i < 0) return;
  stack.splice(i, 1);
  // Closed by a button: take back a history entry it added, without closing anything else.
  takeEntry(() => stack.length);
}
// Which step Back takes: the newest one on screen, but something open (an event, a dialog, Settings) always closes
// before a "low" step (going back to the view or day shown before), and a "last" step (leaving the app in front
// for the home screen) waits until nothing inside that app is left. Escape only closes things: it skips the steps
// that aren't (esc: false), so it never takes you to another month.
const rank = (e) => (e.last ? 2 : e.low ? 1 : 0);
function newestActive(byEscape = false) {
  let best = null;
  for (const e of stack) if (active(e) && !(byEscape && !e.esc) && (!best || rank(e) <= rank(best))) best = e;
  return best;
}

addEventListener("popstate", () => {
  if (pending) return settled(); // our own back()
  tokens = Math.max(0, tokens - 1);
  // While the lock screen is up, Back must not change anything underneath: put the step back.
  if (lock.locked) return addEntry();
  const top = newestActive();
  if (!top) return; // nothing on screen to close: Back leaves, like it would without Calendar
  stack.splice(stack.indexOf(top), 1);
  top.close();
});
addEventListener("keydown", (e) => {
  // An app that already did something with this Escape (closed its own event, stopped a drag) keeps it.
  if (e.key !== "Escape" || lock.locked || e.defaultPrevented) return;
  const top = newestActive(true);
  if (!top) return;
  e.preventDefault();
  // Like a button: the step leaves the stack and gives back its history entry (else it stays on top, closed,
  // and the next Escape closes nothing).
  stack.splice(stack.indexOf(top), 1);
  takeEntry(() => stack.length);
  top.close();
});

// Is anything on screen that Back would close?
export const canGoBack = () => !!newestActive();
// Back from the app's own gestures (the swipe in from the left edge): like the Back button, through history
// when the entry on top is one of ours, else straight away. Never leaves the page.
export function goBack() {
  const top = newestActive();
  if (!top || lock.locked) return;
  if (history.state?.calendar && tokens > 0 && !pending) return history.back();
  stack.splice(stack.indexOf(top), 1);
  top.close();
}

// An app's view says whether it is on screen; Back steps registered inside it only count while it is.
// (AppView on a phone; a window on a computer.)
export const provideBackScope = (visible) => provide(SCOPE, visible);

// Back for one app only (the back arrow in a phone app's bar): closes the newest step inside that app,
// even when another app shares the screen (split screen). Returns false when the app has nothing left to close.
export function goBackIn(visible) {
  if (lock.locked) return false;
  const i = stack.findLastIndex((e) => e.visible === visible && !e.last);
  if (i < 0) return false;
  const e = stack[i];
  if (e === newestActive()) { goBack(); return true; }
  stack.splice(i, 1);
  takeEntry(() => stack.length);
  e.close();
  return true;
}

export const hasBackIn = (visible) => stack.some((e) => e.visible === visible && !e.last);

// The title of the pane on screen inside an app (a phone app's bar shows it instead of the app's name).
// The app view calls provideTitleSlot(); anything inside the app calls provideTitle(() => "Appearance"),
// returning "" (or null) at its top level. The newest one with a title wins, so a pane inside a pane works too.
export function provideTitleSlot() {
  const slot = reactive({ fns: [] });
  provide(TITLES, slot);
  return () => { for (let i = slot.fns.length - 1; i >= 0; i--) { const t = slot.fns[i](); if (t) return t; } return ""; };
}
export function provideTitle(fn) {
  const slot = inject(TITLES, null);
  if (!slot) return; // on a computer: windows have their own title bar
  slot.fns.push(fn);
  onUnmounted(() => { const i = slot.fns.indexOf(fn); if (i >= 0) slot.fns.splice(i, 1); });
}

// Back through a series of places, like an app does: the calendar's view and day, the tab in Settings. key() says
// where you are; each time it changes, Back gets a step that puts back what snap() read before the change, through
// restore(). A change made by such a step adds none. Only the newest `max` are kept. low: anything open closes first.
export function useBackTrail(key, snap, restore, { low = false, max = 40 } = {}) {
  const visible = inject(SCOPE, null);
  const trail = [];
  let last = snap(), quiet = false;
  const stop = watch(key, () => {
    if (quiet) return;
    const step = { was: last };
    last = snap();
    step.entry = push(() => {
      const i = trail.indexOf(step);
      if (i >= 0) trail.splice(i, 1);
      quiet = true;
      restore(step.was);
      nextTick(() => { quiet = false; last = snap(); });
    }, visible, false, { low, esc: false });
    trail.push(step);
    if (trail.length > max) drop(trail.shift().entry);
  });
  onUnmounted(() => { stop(); for (const t of trail.splice(0)) drop(t.entry); });
}

// While open() is true, Escape / Back runs close(). open() may give a level (1, 2...): going down a level
// with Back adds a new step for the level below, so each Back goes up one level.
// last: this step comes after every other one on screen, however old they are (the phone's "close the app").
export function useBack(open, close, { last = false } = {}) {
  const visible = inject(SCOPE, null);
  let entry = null;
  const stop = watch(open, (on) => {
    if (on && !entry) entry = push(() => { entry = null; close(); }, visible, last);
    else if (!on && entry) { drop(entry); entry = null; }
  }, { immediate: true });
  // Its app came back to the front: it needs a history entry again for Back to have something to pop.
  const stopVis = visible ? watch(visible, (v) => v && entry && ensureTokens()) : null;
  onUnmounted(() => { stop(); stopVis?.(); if (entry) drop(entry); entry = null; });
}
