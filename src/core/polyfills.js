// Browsers only offer crypto.randomUUID on https or localhost. Calendar is often opened as http://192.168.x.x
// at home, so without this the app would be a blank page there. Imported first, before anything uses it.
if (globalThis.crypto && !crypto.randomUUID) {
  crypto.randomUUID = () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}
