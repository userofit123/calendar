// Version numbers compared as numbers, part by part ("0.3.10" is newer than "0.3.9"; a leading "v" is ignored).
export function newerVersion(a, b) {
  const p = (v) => String(v ?? "").trim().replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// What a check found, from the newest release the server read (latest, "" when it couldn't be read) and the version
// installed (app): "newer" (a download is worth starting), "current" (nothing to do: the app says it's up to date) or
// "unknown" (the release wasn't read: only the app's own updater can tell, and it checks before it downloads).
export function updateStep(latest, app) {
  if (!latest) return "unknown";
  return newerVersion(latest, app) ? "newer" : "current";
}
