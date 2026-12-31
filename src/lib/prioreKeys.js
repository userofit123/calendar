import { call } from "../core/server.js";

// The Priore keys kept on the server (server/prioreKeys.js): every key typed for a Priore calendar, to
// pick again for another one. Each: { id, account, keyName, person, host, error?, used: [{ calendar }] }.
let kept = null;
export async function prioreKeys(fresh = false) {
  if (!kept || fresh || Date.now() - kept.at > 60_000) kept = { at: Date.now(), p: call("priore/keys").then((r) => r.keys ?? [], (e) => { kept = null; throw e; }) };
  return kept.p;
}
export const forgetPrioreKeys = () => (kept = null);
// "Acme · Calendar key (priore.example.com)"
export function keyLabel(k) {
  const name = [k.account, k.keyName].filter(Boolean).join(" · ") || "Priore key";
  return k.host ? `${name} (${k.host})` : name;
}
export const keyProblem = (k) => (k.error === "key" ? "Priore no longer accepts this key" : k.error === "locked" ? "Calendar can't open this key. Paste it again below" : k.error ? "Priore didn't answer" : "");
