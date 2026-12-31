// What went wrong, in the server's log: the same trouble at most once a minute, so a full disk or a push service that is
// down doesn't fill the log. cause: what makes it the same trouble.
const said = new Map();
export function complain(cause, ...what) {
  const now = Date.now();
  if (now - (said.get(cause) ?? -Infinity) < 60_000) return;
  if (said.size >= 500) said.clear();
  said.set(cause, now);
  console.error(...what);
}
