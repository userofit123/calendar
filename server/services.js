// Finding services of one kind among the containers on this server: "is there a calendar server here?".
// A container is matched by its image or container name against what each kind knows, or by a calendar.<kind> label
// (calendar.caldav=http://... or =true) for anything not on the list. For each match it gives the addresses to try
// from here, best first: the address in the label (only when it points at this container), the container on Docker's networks (by name, then by address), then
// its published port on the Docker host (each network's gateway) and on HOST_NAME when that is set.
// Only what Docker says is used: never the address a browser used to reach Calendar (anyone can send any Host), and
// never "localhost" (inside the app's own container that is Calendar).
import fs from "node:fs";

// Calendar itself on the host (the desktop app's own server, or plain node), not in a container: then this
// machine's loopback is the Docker host's, and a port published only there (127.0.0.1:5232:5232) is reachable.
export const ON_HOST = process.env.CALENDAR_IN_CONTAINER ? process.env.CALENDAR_IN_CONTAINER === "0"
  : !fs.existsSync("/.dockerenv") && !fs.existsSync("/run/.containerenv");

// path: where the service answers under its address. port: the port inside the container when nothing says otherwise.
export const KINDS = {
  caldav: [
    { id: "radicale", name: "Radicale", match: /radicale/, port: 5232, path: "/" },
    { id: "baikal", name: "Baïkal", match: /baikal/, port: 80, path: "/dav.php/" },
    { id: "nextcloud", name: "Nextcloud", match: /nextcloud/, port: 80, path: "/remote.php/dav/" },
    { id: "owncloud", name: "ownCloud", match: /owncloud/, port: 8080, path: "/remote.php/dav/" },
    { id: "davical", name: "DAViCal", match: /davical/, port: 80, path: "/caldav.php/" },
    { id: "xandikos", name: "Xandikos", match: /xandikos/, port: 8080, path: "/" },
    { id: "sogo", name: "SOGo", match: /sogo/, port: 20000, path: "/SOGo/dav/" },
    { id: "stalwart", name: "Stalwart", match: /stalwart/, port: 8080, path: "/" },
  ],
};

// The name a container is shown by: its calendar.name label, else its name, where Compose's "project-service-1"
// reads better as "service", and a project's main service ("app", "web"...) as the project's name.
const GENERIC = new Set(["server", "app", "web", "core", "backend", "frontend", "docker", "main"]);
function shownName(c) {
  const labels = c.Labels ?? {}, name = nameOf(c);
  if (labels["calendar.name"]) return String(labels["calendar.name"]).slice(0, 60);
  const project = labels["com.docker.compose.project"], service = labels["com.docker.compose.service"];
  if (!project || !service || !new RegExp(`^${project.replace(/[^\w-]/g, "\\$&")}[-_]${service.replace(/[^\w-]/g, "\\$&")}[-_]\\d+$`).test(name)) return name;
  return GENERIC.has(service) || service === project ? project : service;
}

// What a service found only by its label is called.
const KIND_NAMES = { caldav: "CalDAV" };
const lastPart = (image = "") => image.split("@")[0].replace(/:[^/]*$/, "").toLowerCase().split("/").pop();
const nameOf = (c) => (c.Names?.[0] ?? "").replace(/^\//, "");
// Helpers of an app (its database, cron, push...) share its name but aren't the app.
const HELPER = /(^|[-_])(db|database|postgres|mariadb|mysql|redis|cron|notify[-_]?push|imaginary|clamav|elasticsearch|collabora|onlyoffice|backup|borg|talk|whiteboard|fulltextsearch|mastercontainer|aio-(?!apache)[a-z]+)([-_]\d+)?$/;

// Which known service this container is (or a generic one from its label), or null.
export function matchService(c, kind) {
  const list = KINDS[kind] ?? [];
  const labels = c.Labels ?? {};
  if (labels["calendar.hide"] === "true" || labels[`calendar.${kind}`] === "false") return null;
  const label = labels[`calendar.${kind}`];
  const image = lastPart(c.Image), name = nameOf(c).toLowerCase();
  const known = HELPER.test(name) ? null : list.find((s) => s.match.test(image)) ?? list.find((s) => s.match.test(name));
  if (known) return { ...known, kind };
  if (label) return { id: kind, kind, name: KIND_NAMES[kind] ?? kind, port: null, path: "/" };
  return null;
}

// Addresses to try for this container, best first, without repeats. hostName: this server's configured name, or none.
export function addresses(c, svc, hostName, onHost = false) {
  const out = [];
  const add = (u) => { if (u && !out.includes(u)) out.push(u); };
  const withPath = (u) => { try { const x = new URL(u); if (x.pathname === "/" || x.pathname === "") x.pathname = svc.path; return x.href; } catch { return null; } };
  const ports = (c.Ports ?? []).filter((p) => p.Type === "tcp" || !p.Type);
  const inside = ports.find((p) => p.PrivatePort === svc.port)?.PrivatePort ?? ports[0]?.PrivatePort ?? svc.port ?? 80;
  const name = nameOf(c);
  const nets = Object.values(c.NetworkSettings?.Networks ?? {});
  const hosts = [...nets.map((n) => n?.Gateway), hostName].filter((h) => h && h !== "localhost" && !/^127\./.test(h));
  // An image can carry any label, so the label's address is only used when it is this container: its name or Docker
  // address (any port), or one of its published ports on the Docker host. Anything else is left out.
  const label = String(c.Labels?.[`calendar.${svc.kind}`] ?? "").trim();
  if (/^https?:\/\/\S+$/i.test(label)) {
    try {
      const u = new URL(label), host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
      const own = (name && host === name.toLowerCase()) || nets.some((n) => n?.IPAddress && n.IPAddress === host);
      const published = hosts.some((h) => h.toLowerCase() === host) && ports.some((p) => p.PublicPort === port);
      if (own || published) add(withPath(label));
    } catch {}
  }
  if (name) add(`http://${name}:${inside}${svc.path}`);
  for (const n of nets) if (n?.IPAddress) add(`http://${n.IPAddress}:${inside}${svc.path}`);
  for (const p of ports) if (p.PrivatePort === inside && p.PublicPort) for (const h of hosts) add(`http://${h.includes(":") ? `[${h}]` : h}:${p.PublicPort}${svc.path}`);
  // Calendar on the host itself: the published port on this machine's loopback, whatever address it's bound to.
  if (onHost) for (const p of ports) if (p.PrivatePort === inside && p.PublicPort) add(`http://127.0.0.1:${p.PublicPort}${svc.path}`);
  if (onHost && c.HostConfig?.NetworkMode === "host") add(`http://127.0.0.1:${inside}${svc.path}`);
  // On the host's own network (network_mode: host) it has no published port: it answers on the host itself.
  if (c.HostConfig?.NetworkMode === "host" && hostName && hostName !== "localhost") add(`http://${hostName.includes(":") ? `[${hostName}]` : hostName}:${inside}${svc.path}`);
  return out;
}

// Every running container of this kind: [{ id (the container's name), name, product, addresses }].
export function findServices(containers, kind, hostName, onHost = ON_HOST) {
  return (containers ?? [])
    .filter((c) => c.State === undefined || c.State === "running")
    .map((c) => {
      const svc = matchService(c, kind);
      if (!svc) return null;
      return { id: nameOf(c), name: shownName(c), product: svc.name, addresses: addresses(c, svc, hostName, onHost) };
    })
    .filter((s) => s && s.addresses.length)
    .sort((a, b) => a.name.localeCompare(b.name));
}
