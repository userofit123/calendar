// What the server's code expects from Node, and storage that may be refused (a page in a sandboxed frame), set up
// before anything else runs.
function memoryStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => void m.set(String(k), String(v)),
    removeItem: (k) => void m.delete(String(k)),
    clear: () => m.clear(),
  };
}
for (const name of ["localStorage", "sessionStorage"]) {
  try { const s = window[name]; s.setItem("calendar-demo:test", "1"); s.removeItem("calendar-demo:test"); }
  catch { Object.defineProperty(window, name, { value: memoryStorage(), configurable: true }); }
}

const enc = new TextEncoder();
globalThis.process ??= { env: {} };
globalThis.Buffer ??= {
  byteLength: (s) => enc.encode(String(s)).length,
  from(v, how) {
    if (how === "hex") return Uint8Array.from(String(v).match(/../g) ?? [], (h) => parseInt(h, 16));
    const bytes = enc.encode(String(v));
    bytes.toString = (to) => (to === "base64" ? btoa(String.fromCharCode(...bytes)) : String(v));
    return bytes;
  },
};
