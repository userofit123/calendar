import { reactive } from "vue";

// "Are you sure?" windows: ask(title, text, yes) gives true or false.
export const asking = reactive({ open: false, title: "", text: "", yes: "", danger: true, resolve: null });
export function ask(title, text, yes = "OK", { danger = true } = {}) {
  asking.resolve?.(false);
  return new Promise((resolve) => Object.assign(asking, { open: true, title, text, yes, danger, resolve }));
}
export function answer(v) {
  asking.resolve?.(v);
  Object.assign(asking, { open: false, resolve: null });
}
