// The builds' own swaps (vite.config.js), for tests that build the demo's or the Android app's server code.
import config from "../vite.config.js";

const NAMES = { demo: "calendar-demo", android: "calendar-android" };
export const swapOf = async (mode) => (await config({ mode })).plugins.find((p) => p.name === NAMES[mode]).resolveId;
export async function swaps(mode) {
  const resolveId = await swapOf(mode);
  return { name: NAMES[mode], setup(b) { b.onResolve({ filter: /.*/ }, (a) => { const p = resolveId(a.path, a.importer); return p ? { path: p } : undefined; }); } };
}
