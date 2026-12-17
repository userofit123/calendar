// Small helpers for the shortcuts inside an app window (Docker, Apps, Server, Settings). An app listens on its own
// root (keydown bubbles up from whatever has focus inside it), so its keys only work while it is the one in use.

// True while the person is typing (a text box, a menu of choices, an editable area) or holding Ctrl, Alt or ⌘:
// then a plain letter is a letter, not a shortcut.
export function typing(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return true;
  const t = e.target;
  if (!t?.closest) return false;
  if (t.closest("textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
  const i = t.closest("input");
  // A checkbox or a radio button takes no text: Space ticks it, the other keys stay shortcuts.
  return !!i && !["checkbox", "radio", "button", "range", "color", "file"].includes(i.type);
}

// Something else on top (a question, a widget's settings, a menu): the app below doesn't take keys.
export const covered = () => !!document.querySelector(".ask-catch, .menu-catch");

// Moves focus between the items of a list (j/k, ↑/↓, Home/End) and returns the one that got it.
// `items` are the elements in order; `by` is +1, -1, "first" or "last".
export function stepFocus(items, by) {
  if (!items.length) return null;
  const i = items.findIndex((el) => el === document.activeElement || el.contains(document.activeElement));
  const next = by === "first" ? 0 : by === "last" ? items.length - 1 : i < 0 ? (by > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + by));
  const el = items[next];
  el.focus({ preventScroll: true });
  // from the keyboard, many times in a row: no smooth scroll, it would lag behind the keys
  el.scrollIntoView({ block: "nearest" });
  return el;
}

// Moves focus in a grid of tiles with the arrow keys: left and right step one, up and down step a row (the row is
// read from where the tiles are on screen, so it follows the window's width).
export function gridStep(items, key) {
  const i = items.findIndex((el) => el === document.activeElement);
  if (i < 0) return stepFocus(items, key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1);
  const rtl = document.documentElement.dir === "rtl";
  if (key === "ArrowLeft" || key === "ArrowRight") return stepFocus(items, (key === "ArrowRight") !== rtl ? 1 : -1);
  const top = items[i].offsetTop;
  const cols = Math.max(1, items.filter((el) => el.offsetTop === top).length);
  const to = i + (key === "ArrowDown" ? cols : -cols);
  if (to < 0 || to >= items.length) return items[i];
  items[to].focus({ preventScroll: true });
  items[to].scrollIntoView({ block: "nearest" });
  return items[to];
}

// Up and down in tiles laid out on screen: the nearest one in the row above or below `from`, wherever it is (a grid's
// next row, or the first row of the group under it, a grid or a list); null when there is no row that way.
const mid = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; };
export function vertical(from, picks, down) {
  const a = mid(from);
  let best = null, bd = Infinity;
  for (const el of picks) {
    const b = mid(el), dy = (b.y - a.y) * (down ? 1 : -1);
    if (dy < a.h / 2) continue;
    const d = dy * 4 + Math.abs(b.x - a.x);
    if (d < bd) { bd = d; best = el; }
  }
  return best;
}
