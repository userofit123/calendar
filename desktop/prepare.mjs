// Gathers what the packaged app carries next to Electron (build/, see "extraResources" in package.json):
//  build/web      the calendar page (the root's `vite build`; CALENDAR_WEB=<folder> to take it from elsewhere)
//  build/server   the server, so the app can keep calendars on this computer. It needs no packages beyond Node's own.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const out = path.join(here, "build");
const web = path.resolve(process.env.CALENDAR_WEB ?? path.join(root, "dist"));
if (!fs.existsSync(path.join(web, "index.html"))) {
  console.error(`No build of the page in ${web}. Run \`npm run build\` at the repository's root first.`);
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(web, path.join(out, "web"), { recursive: true });
fs.cpSync(path.join(root, "server"), path.join(out, "server", "server"), { recursive: true });
// The server's files are ES modules.
fs.writeFileSync(path.join(out, "server", "package.json"), JSON.stringify({ type: "module", private: true }, null, 2) + "\n");
console.log(`Ready in ${out}`);
