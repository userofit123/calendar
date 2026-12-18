// Copies the Android build of the web app (the repo's dist-android/, from `npm run build:android`; or CALENDAR_DIST) into www/, which `cap sync` puts inside the APK.
import fs from "node:fs";
import path from "node:path";
const from = path.resolve(process.env.CALENDAR_DIST ?? path.join(import.meta.dirname, "../dist-android"));
if (!fs.existsSync(path.join(from, "index.html"))) throw new Error(`No built web app in ${from}: run \`npm run build:android\` at the repo's root first.`);
const www = path.join(import.meta.dirname, "www");
fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(from, www, { recursive: true });
console.log("www ready, from", from);
