import { reactive } from "vue";

// "Are you sure?" windows: ask(title, text, yes) gives true or false.
// askText(title, text, yes, { value, placeholder }) asks for a short text (a name): it gives the text, or null.
export const asking = reactive({ open: false, title: "", text: "", yes: "", danger: true, input: null, placeholder: "", resolve: null });
export function ask(title, text, yes = "OK", { danger = true } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { open: true, title, text, yes, danger, input: null, resolve }));
}
export function askText(title, text, yes = "OK", { value = "", placeholder = "" } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { open: true, title, text, yes, danger: false, input: value, placeholder,
    resolve: (ok) => resolve(ok ? asking.input.trim() || null : null) }));
}
export function answer(v) {
  asking.resolve?.(v);
  Object.assign(asking, { open: false, resolve: null });
}
