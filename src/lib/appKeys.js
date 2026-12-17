// Single-key shortcuts inside the calendar: when they may fire.
// They never fire while you type in a text box, with Ctrl, ⌘ or Alt held, or when something else is in front.

// Typing goes to text boxes; a checkbox, a radio or a button just clicked doesn't take the keys.
export const typing = (e) => !!e.target?.closest?.("input:not([type=checkbox], [type=radio], [type=button]), textarea, select, [contenteditable]:not([contenteditable=false])");

// Is this key press for the app whose root element is `root`? True while focus is anywhere in it, or nowhere in particular.
export function forApp(root, e) {
  if (!root || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e)) return false;
  const t = document.activeElement;
  return (t === document.body || t === null || root.contains(t)) && !!root.offsetParent;
}
