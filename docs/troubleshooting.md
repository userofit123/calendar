# Common problems

## The server

**The page doesn't open.** See whether it runs with `docker compose ps`, and what it says with `docker compose logs calendar`. If
another program uses port 8080, change the first number under `ports`, for example `"8090:8080"`.

**"Calendar doesn't answer to the name ...".** With sign-in off, Calendar answers only to IP addresses and home network names. Add
yours to `ALLOWED_HOSTS`, as the page says. See [Settings](server.md#settings).

**It doesn't start with my certificate.** User 1000 must be able to read both files. See
[With its own certificate](server.md#with-its-own-certificate).

**"This connection isn't encrypted".** You opened Calendar over plain http. See [HTTPS](server.md#https).

**I forgot my password.** Nobody can read it back, but you can make the account again and keep your calendars. In the `calendar`
folder:

```sh
docker compose stop calendar
sudo rm data/users.json data/sessions.json
docker compose start calendar
```

Open Calendar right away and make the account again: until you do, anyone who reaches the server can. Every device needs to
sign in again.

**The login proxy's name is ignored.** Check that `TRUSTED_PROXIES` has the address the proxy comes from, and that the account wasn't
made with a password. The log says which.

**Changes show late on other devices.** The proxy may be holding back the live connection. In nginx, set `proxy_buffering off`.

## Notifications and installing

**The browser has no Install choice, or notifications can't be turned on.** Both need an https address or `localhost`.

**Reminders don't arrive.** Turn them on under Settings → Notifications on that device and press **Send a test**. In the desktop app,
turn on **Keep running in the background when the window is closed**. On an iPhone, add Calendar to the Home Screen first and
open it from there.

**Reminders come late on Android.** Allow "Alarms and reminders" for Calendar in the phone's settings.

## The apps

**Windows or macOS won't open the app.** The apps aren't signed. See [Windows](apps.md#windows) or [macOS](apps.md#macos).

**The AppImage doesn't start.** Install `libfuse2`, or use the .deb or .rpm.

**Android says the app wasn't installed.** It installs an update only over an app signed with the same key. A test build has
another key: uninstall it first. If you keep a calendar on the phone, save a backup before that.

**The app can't connect to my server.** Type the address as you open it in a browser on that same device, with the port if
there is one.

## Calendars

**An event can't be changed.** Links, holidays, uploaded files, Priore tasks and feeds are read only. CalDAV calendars can be edited.

**"Couldn't add them" when putting a backup back.** Pick a CalDAV calendar under **Where they go** first. See
[From inside the app](server.md#from-inside-the-app).

## Still stuck?

[Open an issue](https://github.com/userofit123/calendar/issues) with your version (Settings → About), your system, and what you did.
Leave out passwords, keys, secret links and your events.
