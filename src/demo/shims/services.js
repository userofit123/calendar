// One pretend calendar server, so adding a calendar works in the demo (see caldav.js).
export const KINDS = { caldav: [] };
export const ON_HOST = false;
export function findServices(containers, kind) {
  return kind === "caldav" ? [{ id: "demo", name: "Demo server", product: "Demo", addresses: ["https://demo.invalid/"] }] : [];
}
