// A sliding highlight under the chosen button of a segmented control or a row of tabs: when the choice changes,
// the highlight glides from the old button to the new one (at the motion level's speed; at once when it's off).
//
// Every `.seg` with a `button.on` gets it by itself (startSegGlide(), called once by App.vue): nothing to add.
// Any other row of tabs can ask for it with the directive:
//   import { vSegGlide } from "../../core/segGlide.js";
//   <nav class="my-tabs" v-seg-glide>                  the chosen one is button.on or [aria-selected="true"]
//   <nav v-seg-glide="{ active: '.tab.current' }">     another way to tell the chosen one
//   <nav v-seg-glide="{ line: true }">                 an underline that slides, instead of a pill
// The highlight is the container's ::before (no extra element). Pill: --glide-bg, --glide-sh to colour it
// (default: the .seg look, ground with a hairline shadow). Line: --glide-line (default the accent).
// While a pill is on, the chosen button's own background is turned off (shell.css: .glide), so the pill shows.

const DEFAULT = "button.on, [aria-selected='true']";
const opts = new WeakMap(); // container → { active }
const tracked = new Set();
let ro = null;

// A choice whose words are wider than its button (a narrow screen): .seg-tight lets them wrap inside it (shared.css),
// so nothing spills past the button or the row, and the highlight covers its words. Asked with the words on one line
// (the class off for that moment, within one frame), so the answer is the same every time for the same width.
function fitWords(el) {
  if (!el.matches(".seg") || el.matches(TABS)) return;
  el.classList.remove("seg-tight");
  const over = [...el.children].some((b) => b.tagName === "BUTTON" && b.scrollWidth > b.clientWidth + 1) || el.scrollWidth > el.clientWidth + 1;
  el.classList.toggle("seg-tight", over);
}
function measure(el) {
  if (!el.isConnected) { forget(el); return; }
  const o = opts.get(el);
  if (!o) return;
  fitWords(el);
  const b = [...el.querySelectorAll(o.active)].find((x) => x.parentElement === el || x.closest(".glide") === el);
  if (!b || !b.offsetWidth) { el.style.setProperty("--glide-o", "0"); return; }
  const s = el.style;
  s.setProperty("--glide-x", b.offsetLeft + "px");
  s.setProperty("--glide-y", b.offsetTop + "px");
  s.setProperty("--glide-w", b.offsetWidth + "px");
  s.setProperty("--glide-h", b.offsetHeight + "px");
  s.setProperty("--glide-r", getComputedStyle(b).borderRadius || "999px");
  s.setProperty("--glide-o", "1");
  // a row wider than its room scrolls sideways (a tab row in a narrow window): the chosen one, when it changes, comes into view
  if (o.shown !== b) { o.shown = b; if (el.matches(TABS)) reveal(el, b); }
  // the first placement is at once; after that it glides
  if (!el.classList.contains("glide-ready")) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("glide-ready")));
}
// The box that scrolls the row sideways when it is too long for its room: the row itself, or the bar it sits in.
const scrolls = (x) => x && x.scrollWidth > x.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(x).overflowX);
const scrollerOf = (el) => [el, el.parentElement].find(scrolls) ?? null;
function reveal(el, b) {
  const box = scrollerOf(el);
  if (!box) return;
  const r = b.getBoundingClientRect(), s = box.getBoundingClientRect(); // in screen terms, so right-to-left works the same
  if (r.left < s.left + 16) box.scrollLeft -= s.left + 16 - r.left;
  else if (r.right > s.right - 16) box.scrollLeft += r.right - (s.right - 16);
  edges(el);
}

// Fitting a row of tabs into its room. Too long with every tab's words (not on a phone): the tabs that aren't open show only
// their icon (the words stay their name and become their tip), the open one keeps its words and count. Still too long:
// the row scrolls sideways, faded (not cut) at the side or sides with more. The need is always measured with the words
// (put back for that moment, within one frame, so nothing flickers) and the room is the bar's, which the row doesn't
// change: the answer is the same every time for the same width, so it never flips back and forth.
const words = (b) => [...b.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
function fitRow(el) {
  const box = el.parentElement, tabs = [...el.children].filter((c) => c.tagName === "BUTTON");
  if (box && tabs.length > 1 && tabs.every((b) => b.querySelector("svg") && words(b))) {
    const was = el.classList.contains("seg-icons");
    el.classList.remove("seg-icons");
    const cs = getComputedStyle(box), room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    // on a phone the words always stay; a row too long for the screen scrolls instead
    const small = !document.documentElement.classList.contains("phone") && Math.max(el.scrollWidth, el.offsetWidth) > room + 0.5;
    el.classList.toggle("seg-icons", small);
    for (const b of tabs) {
      if (small && b.dataset.tip == null) { b.dataset.tip = words(b); b.dataset.fitTip = ""; }
      else if (!small && b.dataset.fitTip != null) { delete b.dataset.tip; delete b.dataset.fitTip; }
    }
    if (small !== was) soon(el);
  }
  edges(el);
}
// soft edges where the row goes on out of sight
function edges(el) {
  for (const x of [el, el.parentElement]) if (x) x.classList.remove("fade-l", "fade-r");
  const box = scrollerOf(el);
  if (!box) return;
  // (once per box: the mark is an empty attribute, so it is asked for by presence; "" is falsy, and asking `!fadeWatch` added
  // a listener on every call, each scroll then running all of them and adding more, until the page stopped answering)
  if (box.dataset.fadeWatch == null) { box.dataset.fadeWatch = ""; box.addEventListener("scroll", () => edges(el), { passive: true }); }
  const cs = getComputedStyle(box), s = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (box === el) {
    // the row scrolls itself: what is left of it out of sight, in screen terms
    const max = box.scrollWidth - box.clientWidth, at = Math.abs(box.scrollLeft), rtl = cs.direction === "rtl";
    box.classList.toggle(rtl ? "fade-r" : "fade-l", at > 1);
    box.classList.toggle(rtl ? "fade-l" : "fade-r", at < max - 1);
    return;
  }
  box.classList.toggle("fade-l", r.left < s.left + parseFloat(cs.paddingLeft) - 1);
  box.classList.toggle("fade-r", r.right > s.right - parseFloat(cs.paddingRight) + 1);
}
const queued = new Set();
function soon(el) {
  if (!queued.size) requestAnimationFrame(() => { const list = [...queued]; queued.clear(); list.forEach(measure); });
  queued.add(el);
}

export function glide(el, { active = DEFAULT, line = false } = {}) {
  if (!el) return;
  opts.set(el, { ...opts.get(el), active });
  el.classList.add("glide");
  el.classList.toggle("glide-line", !!line);
  if (!tracked.has(el)) {
    tracked.add(el);
    ro ??= new ResizeObserver((list) => list.forEach((e) => (bars.has(e.target) ? fitRow(bars.get(e.target)) : soon(e.target))));
    ro.observe(el);
    // the room it has: the bar it sits in, when that bar changes width
    if (el.matches(TABS) && el.parentElement && !bars.has(el.parentElement)) { bars.set(el.parentElement, el); ro.observe(el.parentElement); }
    // its buttons change size too (a label changing, a font loading)
    for (const c of el.children) ro.observe(c);
    // and they move without changing size, when something in the row opens or closes (Settings' list of a page's parts):
    // the highlight follows them every frame while that runs, and lands on the chosen one when it ends (it was left
    // where the chosen one had been, R)
    // (at most a second after the last one starts, should an end never come)
    let follow = 0, running = 0, until = 0;
    const loop = () => { measure(el); follow = running > 0 && performance.now() < until ? requestAnimationFrame(loop) : 0; if (!follow) running = 0; };
    el.addEventListener("transitionrun", (e) => { if (e.target === el) return; running++; until = performance.now() + 1000; if (!follow) follow = requestAnimationFrame(loop); });
    const done = (e) => { if (e.target === el) return; running = Math.max(0, running - 1); soon(el); };
    el.addEventListener("transitionend", done);
    el.addEventListener("transitioncancel", done);
  }
  if (el.matches(TABS)) fitRow(el);
  soon(el);
}
const TABS = "[role=tablist]"; // rows of tabs: fitted to their room (fitRow); other segmented choices keep their words
const bars = new Map(); // a bar → the row in it whose room it is
function forget(el) {
  if (!tracked.has(el)) return;
  tracked.delete(el);
  ro?.unobserve(el);
  for (const [bar, row] of bars) if (row === el) { bars.delete(bar); ro?.unobserve(bar); }
  for (const c of el.children) ro?.unobserve(c);
}

// The directive, for rows of tabs that aren't a .seg.
export const vSegGlide = {
  mounted: (el, b) => glide(el, b.value ?? {}),
  updated: (el, b) => glide(el, b.value ?? {}),
  unmounted: (el) => forget(el),
};

// Every .seg on the page, now and later: watched for new ones and for the chosen button changing.
let started = false;
export function startSegGlide(root = document.body) {
  if (started || typeof MutationObserver === "undefined") return;
  started = true;
  const add = (n) => { if (n.nodeType !== 1) return; if (n.matches(".seg")) glide(n); n.querySelectorAll?.(".seg").forEach((s) => glide(s)); };
  add(root);
  // (the classes set here, on a row or its bar: a change of only those is this file's own doing, not news. Taking it
  // as news measured the row again, which set them again, every frame for as long as the page was open: on a phone,
  // whose Light or dark row is tight, that weighed on every glide, R: choppy)
  const OURS = /(^|\s)(seg-tight|seg-icons|glide|glide-ready|glide-line|fade-l|fade-r)(?=\s|$)/g;
  const strip = (c) => (c || "").replace(OURS, " ").split(/\s+/).filter(Boolean).sort().join(" ");
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes") {
        if (m.attributeName === "class" && strip(m.oldValue) === strip(m.target.getAttribute("class"))) continue;
        const host = m.target.closest?.(".glide");
        if (host) soon(host);
        else if (m.target.matches?.(".seg")) glide(m.target);
        continue;
      }
      m.addedNodes.forEach(add);
      const host = m.target.closest?.(".glide");
      if (host) { glide(host, { active: opts.get(host)?.active, line: host.classList.contains("glide-line") }); }
      m.removedNodes.forEach((n) => { if (n.nodeType === 1) { if (tracked.has(n)) forget(n); n.querySelectorAll?.(".glide").forEach(forget); } });
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ["class", "aria-selected"] });
}
