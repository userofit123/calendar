# Common problems

## The server

**The page doesn't open.** See whether it runs with `docker compose ps`, and what it says with `docker compose logs calendar`. If
another program uses port 8080, change the first number under `ports`, for example `"8090:8080"`.

**"Calendar doesn't answer to the name ...".** With sign-in off, Calendar answers only to IP addresses and home network names. Add
yours to `ALLOWED_HOSTS` and start it again. See [Settings](server.md#settings).

**It doesn't start with my certificate.** User 1000 must be able to read both files. See
[With its own certificate](server.md#with-its-own-certificate).

**"This connection isn't encrypted".** You opened Calendar over plain http. See [HTTPS](server.md#https).

**I forgot my password.** Nobody can read it back, but you can make the account again and keep your calendars.

This opens sign-up again. If others can reach the server, first set `CALENDAR_SETUP_CODE` in `docker-compose.override.yml`
([how](server.md#install-with-docker)), so that only someone with the code can make the account. Then, in the `calendar` folder, run:

```sh
docker compose stop calendar
sudo rm -f data/users.json* data/sessions.json*
docker compose up -d
```

Open Calendar and make the account again. Every device needs to sign in again.

**"Calendar can't read its accounts".** The file `data/users.json` is damaged, and so is the copy Calendar keeps of it. Nobody can
sign in or make an account until you put it right, so that a stranger can't take over your calendars. Put `data/users.json` back
from a [backup](server.md#the-whole-server), with Calendar stopped. Without a backup, make the account again as above.

**The log says a file is damaged.** Calendar keeps a copy of each settings file beside it (`devices.json.copy`) and goes on with
that. The damaged one stays in `data` with `.broken-` in its name: delete it once all is well. If the disk is full or failing, sort
that out first.

**The log says "couldn't save".** The disk is full, or Calendar may not write in `data`. It goes on, but changes can be lost when it
restarts. Make room, or give user 1000 the folder: `sudo chown -R 1000:1000 data`.

**A calendar's password stopped working after a restart or a move.** The key it was saved with is missing. Put `CALENDAR_SECRET_KEY`
or `data/secret.key` back and restart, and the saved passwords work again.

**The login proxy's name is ignored.** Check that `TRUSTED_PROXIES` has the address the proxy comes from, and that the account wasn't
made with a password. The log says which.

**Changes show late on other devices.** The proxy may be holding back the live connection. In nginx, set `proxy_buffering off`.

## Notifications and installing

**The browser has no Install choice, or notifications can't be turned on.** Both need an https address or `localhost`.

**Reminders don't arrive.** Turn them on under Settings → Notifications on that device and press **Send a test**. In the desktop app,
turn on **Keep running in the background when the window is closed**. On an iPhone, add Calendar to the Home Screen first and
open it from there.

If the server can't reach the browser's push service or a calendar, it tries again for 15 minutes. `docker compose logs calendar`
says why.

**Reminders come late on Android.** Allow "Alarms and reminders" for Calendar in the phone's settings.

## The apps

**Windows or macOS won't open the app.** The apps aren't signed. See [Windows](apps.md#windows) or [macOS](apps.md#macos).

**The AppImage doesn't start.** Install the FUSE 2 library (`libfuse2t64` on Ubuntu 24.04 and later,
`libfuse2` on older ones, `fuse-libs` on Fedora), or use the .deb or .rpm.

**Android says the app wasn't installed.** It installs an update only over an app signed with the same key. A test build has
another key: uninstall it first. If you keep a calendar on the phone, save a backup before that.

**The app can't connect to my server.** Type the address as you open it in a browser on that same device, with the port if
there is one.

## Calendars

**An event can't be changed.** Links, holidays, uploaded files, Priore tasks and feeds are read only. CalDAV calendars can be edited.

## Still stuck?

[Open an issue](https://github.com/userofit123/calendar/issues) with your version (Settings → About), your system, and what you did.
Leave out passwords, keys, secret links and your events.
