// The computer's place, for "Use my location" (src/core/places.js deviceArea), asked by the page when its own
// navigator.geolocation fails. In Electron that asks Google's location service, which needs a key Electron doesn't
// ship, so on Linux and Windows it always failed ("didn't give its location"). Here, in order:
//  1. The system's own location service: GeoClue on Linux (what GNOME's Location setting turns on), Windows' location
//     service on Windows. Each follows the system's own location setting.
//  2. Otherwise the town of this internet connection, looked up by its address (approximate: often the right town,
//     sometimes the internet provider's nearest city). The page says so.
// Answers { lat, lon, approx? } or { error }.
const { execFile } = require("child_process");

const run = (cmd, args, ms) => new Promise((res) => {
  try {
    execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 1 << 16 }, (err, out) => res(err ? null : String(out)));
  } catch { res(null); }
});
const point = (s) => {
  const m = String(s ?? "").match(/(-?\d+(?:\.\d+)?)[ ,]+(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : null;
};

// GeoClue over D-Bus, from Python's GLib bindings (on every GNOME desktop, Fedora's included). One connection holds the
// client while it waits for the first fix; prints "lat lon".
const GEOCLUE = `
import sys
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
def call(path, iface, method, args=None, reply=None):
    return bus.call_sync("org.freedesktop.GeoClue2", path, iface, method, args, reply, 0, 8000, None)
client = call("/org/freedesktop/GeoClue2/Manager", "org.freedesktop.GeoClue2.Manager", "GetClient", None, GLib.VariantType("(o)")).unpack()[0]
props = "org.freedesktop.DBus.Properties"
call(client, props, "Set", GLib.Variant("(ssv)", ("org.freedesktop.GeoClue2.Client", "DesktopId", GLib.Variant("s", "calendar"))))
call(client, props, "Set", GLib.Variant("(ssv)", ("org.freedesktop.GeoClue2.Client", "RequestedAccuracyLevel", GLib.Variant("u", 4))))
loop = GLib.MainLoop()
def got(conn, sender, path, iface, signal, params):
    new = params.unpack()[1]
    get = lambda k: bus.call_sync("org.freedesktop.GeoClue2", new, props, "Get", GLib.Variant("(ss)", ("org.freedesktop.GeoClue2.Location", k)), None, 0, 4000, None).unpack()[0]
    print(get("Latitude"), get("Longitude")); sys.stdout.flush(); loop.quit()
bus.signal_subscribe("org.freedesktop.GeoClue2", "org.freedesktop.GeoClue2.Client", "LocationUpdated", client, None, 0, got)
call(client, "org.freedesktop.GeoClue2.Client", "Start")
GLib.timeout_add_seconds(10, loop.quit)
loop.run()
`;
// Windows' location service (Settings > Privacy > Location), from PowerShell; prints "lat lon".
const WINDOWS = `Add-Type -AssemblyName System.Device; $w = New-Object System.Device.Location.GeoCoordinateWatcher;
$w.TryStart($false, [TimeSpan]::FromSeconds(10)) | Out-Null; $end = (Get-Date).AddSeconds(10);
while ($w.Position.Location.IsUnknown -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 300 }
$l = $w.Position.Location; if (-not $l.IsUnknown) { "{0} {1}" -f $l.Latitude.ToString([cultureinfo]::InvariantCulture), $l.Longitude.ToString([cultureinfo]::InvariantCulture) }`;

async function system(platform, runner = run) {
  if (platform === "linux") return point(await runner("python3", ["-c", GEOCLUE], 14000));
  if (platform === "win32") return point(await runner("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS], 16000));
  return null;
}

// The connection's town, from two services in turn (no key needed for either).
const BY_ADDRESS = [
  ["https://ipapi.co/json/", (j) => ({ lat: j.latitude, lon: j.longitude })],
  ["https://ipwho.is/", (j) => (j.success === false ? null : { lat: j.latitude, lon: j.longitude })],
];
async function byAddress(get = fetch) {
  for (const [url, pick] of BY_ADDRESS) {
    try {
      const r = await get(url, { signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
      if (!r.ok) continue;
      const p = pick(await r.json());
      const ok = p && point(`${p.lat} ${p.lon}`);
      if (ok) return { ...ok, approx: true };
    } catch { /* the next one */ }
  }
  return null;
}

async function where({ platform = process.platform, runner, get } = {}) {
  const s = await system(platform, runner);
  if (s) return s;
  const a = await byAddress(get);
  return a ?? { error: "This computer didn't give its location." };
}

module.exports = { where, point, system, byAddress };
