const fs = require("fs");
// Writes one of the app's own files whole: to a new file first, then renamed over the old one, so a crash or a full disk
// never leaves half of it. Only this computer's user can read it. (The server's files: writeWhole in server/saved.js.)
module.exports = function writeWhole(file, data) {
  const tmp = file + ".tmp";
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
};
