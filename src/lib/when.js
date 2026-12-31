// How long ago something was, in words: the one place for it.
// "5 min ago", "3 h ago", "Yesterday", "Mar 4": how long ago something was, short and plain.
export function ago(at, now = Date.now()) {
  if (!at) return "";
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return "Yesterday";
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}
// "Active now", "Active 5 minutes ago", "Active yesterday"…: when a device was last here, in whole words and rounded, as
// it only tells now and then that it is (Settings > Devices).
export function activeAgo(at, now = Date.now()) {
  if (!at) return "";
  const m = Math.round((now - at) / 60_000);
  if (m < 5) return "Active now";
  if (m < 60) return `Active ${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Active ${h === 1 ? "an hour" : h + " hours"} ago`;
  const d = Math.round(h / 24);
  return d < 2 ? "Active yesterday" : d < 30 ? `Active ${d} days ago` : `Active ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}
