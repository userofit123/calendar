// Saving a setting: one way to say so when it didn't work. put(): sets the control back to what is really saved (a
// switch the browser has already flipped by itself). true when it was saved.
import { toast } from "../stores/notes.js";
import { whyNot } from "./server.js";

export async function save(work, { title = "Couldn't save that change", put } = {}) {
  let ok = true;
  try { await work; }
  catch (e) {
    ok = false;
    toast(title, { message: whyNot(e), level: "warn" });
  }
  put?.();
  return ok;
}
