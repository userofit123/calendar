// The server while developing (docker-compose.dev.yml): runs server/index.js, and starts it again when a file in server/
// is saved. Not `node --watch`: after a save the server can't start with (a half-finished edit) it doesn't come back by
// itself. This looks at the files' change times once a second, which sees every kind of save; a server that stopped on
// its own is started again at the next save, or after 5 seconds.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.join(import.meta.dirname, "../server");
// null when a file is just being replaced: the next look decides
const stamp = () => {
  try { return fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => f + fs.statSync(path.join(dir, f)).mtimeMs).join("|"); }
  catch { return null; }
};

let child = null, last = stamp(), stoppedAt = 0;
function start() {
  const c = child = spawn(process.execPath, [path.join(dir, "index.js")], { stdio: "inherit" });
  c.on("exit", () => { child = null; stoppedAt = Date.now(); });
}
start();
setInterval(() => {
  const now = stamp(), changed = now !== null && now !== last;
  if (changed) {
    last = now;
    console.log("server files changed, restarting");
    if (child) { child.once("exit", start); child.kill(); } else start();
  } else if (!child && Date.now() - stoppedAt > 5000) start();
}, 1000);
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { child?.kill(); process.exit(0); });
