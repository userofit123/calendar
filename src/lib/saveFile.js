// Saving a file the app made (a calendar's .ics, a backup) to the device: the browser's or desktop app's download,
// or on Android its own "save to" screen (CalendarFilesPlugin). true when it was saved (or handed to the browser).
export async function saveFile(name, text, mime = "application/octet-stream") {
  const files = window.calendarApp?.android ? window.Capacitor?.Plugins?.CalendarFiles : null;
  if (files) return !!(await files.save({ name, text, mime }))?.saved;
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

// A file the person picked, as text (at most `max` bytes).
export function readFile(file, max = 5_000_000) {
  if (!file) return Promise.reject(new Error("none"));
  if (file.size > max) return Promise.reject(Object.assign(new Error("too big"), { big: true }));
  return file.text();
}

// A file name from a calendar's name: letters, digits, spaces and dashes.
export const fileName = (name, ext) => `${String(name || "calendar").replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "calendar"}.${ext}`;
