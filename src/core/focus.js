import { onBeforeUnmount, onUnmounted, watch } from "vue";
import { phone } from "./device.js";

// The keyboard's place, for everything that opens over the calendar: Tab stays inside it while it is open, and closed,
// the focus goes back to what opened it.

// Tab stays inside e.currentTarget: past the last control the first is next, and the other way round. Every step is
// made here, not only the ones at the ends: Safari's own Tab leaves buttons out.
const CONTROLS = "a[href], button, input, select, textarea, summary, [tabindex]";
export function keepTab(e) {
  const all = [...e.currentTarget.querySelectorAll(CONTROLS)].filter((x) => x.tabIndex >= 0 && !x.matches(":disabled") && (x.checkVisibility?.({ visibilityProperty: true }) ?? true));
  if (!all.length) return;
  e.preventDefault();
  // (the focus can be on something Tab doesn't stop at, the window itself when it has just opened: on from there)
  const at = document.activeElement, i = all.indexOf(at), is = (x, what) => at.compareDocumentPosition(x) & what;
  const next = e.shiftKey ? (i < 0 ? all.findLastIndex((x) => is(x, Node.DOCUMENT_POSITION_PRECEDING)) : i - 1)
    : i < 0 ? all.findIndex((x) => is(x, Node.DOCUMENT_POSITION_FOLLOWING)) : i + 1;
  const to = all[next < 0 ? (e.shiftKey ? all.length - 1 : 0) : next % all.length];
  to.focus();
  if (to.matches("input")) to.select(); // (as the browser's own Tab does)
}

// The focus goes to `el`; where it's gone, hidden or was nothing, to the calendar. (Not back into a text field on a
// phone: its keyboard would come up.)
export function giveFocus(el, calendar = document.querySelector(".cal")) {
  if (el?.isConnected && el !== document.body && !(phone.value && el.matches("input, textarea"))) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
  calendar?.focus({ preventScroll: true });
}

// box: the window's element. Something that took the focus meanwhile keeps it. For a component that is there only while
// it's open; one that is always there gives open, the ref that says so (set before it takes the focus itself).
export function useFocusBack(box, open) {
  const inIt = () => { const at = document.activeElement; return !at || at === document.body || !!box.value?.contains(at); };
  let opener = document.activeElement, ours = false;
  if (open) { watch(open, (o) => { if (o) opener = document.activeElement; else if (inIt()) giveFocus(opener); }, { flush: "sync" }); return; }
  onBeforeUnmount(() => { ours = inIt(); });
  onUnmounted(() => { if (ours) giveFocus(opener); });
}
