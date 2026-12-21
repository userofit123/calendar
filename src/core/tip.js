// Tooltips: any element with data-tip="…" shows that text in a small frosted label when you rest the mouse
// on it (after half a second) or reach it with the keyboard. Once one tip has shown, the next one shows at
// once while you move along a row of buttons. One listener for the whole page; nothing to set up per button.
// On touch there is no hover, so tips stay out of the way; the text still reaches screen readers (see label()).

const FIRST_DELAY = 500;  // ms of rest before the first tip
const WARM = 600;         // a tip closed less than this long ago: the next one shows at once, without a fade
const GAP = 8;            // px between the tip and its element
const EDGE = 6;           // px kept clear of the window edge

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let tip = null, target = null, timer = 0, hiddenAt = 0, open = false;
let held = false; // a mouse button is down: no tips while something is pressed or dragged

function el() {
  if (tip) return tip;
  tip = document.createElement("div");
  tip.className = "tip glass-pop";
  tip.id = "hd-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.append(tip);
  return tip;
}

// Screen readers: an icon-only button gets the tip as its name; a button that already has a name gets the
// tip as its description while it shows (when the tip says something more than the name).
function label(t) {
  if (t.hasAttribute("aria-labelledby")) return;
  const own = t.getAttribute("aria-label");
  if (own == null || t.dataset.tipLabel != null) {
    if (t.textContent.trim() || t.querySelector("img[alt]:not([alt=''])")) return;
    t.setAttribute("aria-label", t.dataset.tip);
    t.dataset.tipLabel = "";
  }
}
const sweep = (root = document) => root.querySelectorAll?.("[data-tip]").forEach(label);
new MutationObserver((list) => {
  for (const m of list) {
    if (m.type === "attributes") { if (m.target.dataset?.tip != null) label(m.target); continue; }
    for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.dataset.tip != null) label(n); sweep(n); }
  }
  if (target && !target.isConnected) hide(true);
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tip"] });
sweep();

function place(t) {
  const r = t.getBoundingClientRect(), b = tip.getBoundingClientRect();
  const W = innerWidth, H = innerHeight;
  let side = "top";
  if (r.top - b.height - GAP < EDGE) side = r.bottom + b.height + GAP <= H - EDGE ? "bottom"
    : r.right + b.width + GAP <= W - EDGE ? "right" : "left";
  let x, y;
  if (side === "top" || side === "bottom") {
    x = r.left + r.width / 2 - b.width / 2;
    y = side === "top" ? r.top - b.height - GAP : r.bottom + GAP;
  } else {
    x = side === "right" ? r.right + GAP : r.left - b.width - GAP;
    y = r.top + r.height / 2 - b.height / 2;
  }
  x = Math.round(Math.min(Math.max(x, EDGE), W - b.width - EDGE));
  y = Math.round(Math.min(Math.max(y, EDGE), H - b.height - EDGE));
  tip.style.left = x + "px";
  tip.style.top = y + "px";
  tip.dataset.side = side;
}

function show(t) {
  const text = t.dataset.tip;
  if (!text || !t.isConnected || held) return;
  const e = el();
  const instant = open || performance.now() - hiddenAt < WARM;
  if (target && target !== t && target.getAttribute("aria-describedby") === e.id) target.removeAttribute("aria-describedby");
  target = t;
  e.textContent = text;
  e.hidden = false;
  e.classList.remove("in", "out");
  e.classList.toggle("instant", instant || reduced.matches);
  place(t);
  // only describe when the tip adds to the name the element already has
  if (t.dataset.tipLabel == null && !t.hasAttribute("aria-describedby") && t.getAttribute("aria-label") !== text && t.textContent.trim() !== text) t.setAttribute("aria-describedby", e.id);
  if (instant) e.classList.add("in");
  else { void e.offsetWidth; e.classList.add("in"); } // start from the offset, then fade in
  open = true;
}

// now: no fade. cold: the next tip waits again (after a click or a key, you are not browsing tips any more).
function hide(now = false, cold = false) {
  clearTimeout(timer);
  if (target?.getAttribute("aria-describedby") === "hd-tip") target.removeAttribute("aria-describedby");
  target = null;
  if (cold) hiddenAt = 0;
  if (!open || !tip) return;
  open = false;
  hiddenAt = cold ? 0 : performance.now();
  if (now || reduced.matches) { tip.hidden = true; tip.classList.remove("in", "out"); return; }
  tip.classList.remove("in");
  tip.classList.add("out");
  setTimeout(() => { if (!open) { tip.hidden = true; tip.classList.remove("out"); } }, 90);
}

function want(t) {
  if (held) return;
  if (t === target) return;
  clearTimeout(timer);
  if (open || performance.now() - hiddenAt < WARM) return show(t);
  if (target) hide(true);
  target = t;
  timer = setTimeout(() => show(t), FIRST_DELAY);
}

const tipOf = (n) => n?.closest?.("[data-tip]");

addEventListener("pointerover", (ev) => {
  if (ev.pointerType && ev.pointerType !== "mouse" && ev.pointerType !== "pen") return;
  const t = tipOf(ev.target);
  if (t) want(t);
  else if (target) hide();
}, true);
addEventListener("pointerout", (ev) => {
  if (!target) return;
  const to = tipOf(ev.relatedTarget);
  if (to !== target && !target.contains(ev.relatedTarget)) hide();
}, true);
// the keyboard: a tip for the focused control (only for keyboard focus, not a click)
addEventListener("focusin", (ev) => {
  const t = tipOf(ev.target);
  // (not a text box: it takes focus as a form opens, and its tip covered the form's title, R; hovering still shows it)
  if (t && t === ev.target && t.matches(":focus-visible") && !t.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable]")) want(t);
}, true);
addEventListener("focusout", (ev) => { if (target && ev.target === target) hide(); }, true);
addEventListener("pointerdown", (ev) => { held = ev.pointerType !== "touch"; if (target) hide(true, true); }, true);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => (held = false), true);
// let go where this page doesn't hear it (outside the window, over an app's frame): the next move without a button says so
addEventListener("pointermove", (ev) => { if (held && ev.buttons === 0) held = false; }, true);
addEventListener("keydown", (ev) => { if (ev.key === "Escape" && target) hide(true, true); }, true);
addEventListener("scroll", () => { if (target) hide(true); }, true);
addEventListener("blur", () => { held = false; hide(true); });
addEventListener("resize", () => hide(true));
