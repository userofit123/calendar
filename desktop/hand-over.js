// The last step of an update: this copy lets the new version in. Two copies must never keep a server each on the same
// calendars, so the one-copy lock is let go only once this one's server is gone. When the install fails, the server
// starts again only if the lock comes back: another copy opened meanwhile has the calendars then.
// install(): starts the installer or the new version; throws when it can't.
// Resolves { ok: true } or { ok: false, error, taken }; taken: another copy is open, and this one has to quit.
module.exports = async function handOver({ app, local, install }) {
  await local.stop();
  app.releaseSingleInstanceLock();
  try { install(); return { ok: true }; }
  catch (error) {
    const taken = !app.requestSingleInstanceLock();
    if (!taken) local.start();
    return { ok: false, error, taken };
  }
};
