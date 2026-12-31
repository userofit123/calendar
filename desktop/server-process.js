// The process the app's own server runs in (main.js starts it, local-server.js looks after it). A message from the app
// means "finish and stop": the server's own way of stopping then runs (server/index.js, SIGTERM). A message and not a
// signal, because Windows has none, and Electron ends a process it signalled after 2 seconds, in the middle of a save.
process.parentPort.once("message", () => { if (!process.emit("SIGTERM")) process.exit(0); });
// (a server that can't even be loaded ends the process: Electron only warns about it and would leave it running, silent)
import(require("url").pathToFileURL(process.argv[2]).href).catch((e) => { console.error(e); process.exit(1); });
