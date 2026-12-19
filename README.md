# Calendar

A self-hosted calendar for one person that brings all your calendars together: CalDAV calendars you can read and
edit, `.ics` / webcal links, public holidays, Priore tasks, and events that other apps send in.

It runs as a small Node server with a web app on top, and installs everywhere: a Docker container for the server,
a web app you can install from the browser, desktop apps for Linux, Windows and macOS, and an Android app.

## Features

- **Views:** month, week, day and list, with a small month in the sidebar that marks the days that have events.
- **Built for phones too:** a full-screen month with event names in each day; tap a day and the month shrinks to show
  that day's events. Swipe to change dates, swipe sheets down to close them, and Back closes things like an app.
- **Events:** repeating events (change one time, the ones after, or all), guests, a link, a colour per event, time
  zones, and reminders.
- **Notifications:** reminders arrive in the browser, the installed web app, the desktop app and on Android.
- **Many calendars:** CalDAV (Radicale, Baïkal, Nextcloud and others) read and write, `.ics` / webcal links read only,
  public holidays for 232 countries and five faiths, Priore tasks on their due days, and feeds that other apps post to.
- **Search** across your events.
- **Light and dark** themes that are easy on the eyes.
- **Private by design:** one account only, and saved CalDAV passwords and keys are encrypted on the server.
- **Desktop without a server:** the desktop app can keep a calendar on the computer itself.

## Run the server with Docker

```sh
git clone https://github.com/userofit123/calendar.git
cd calendar
docker compose up -d --build
```

Open `http://<server>:8080` and choose a name and password: the first account is the owner's. Your settings are kept in `./data`.

Options are in [`docker-compose.yml`](docker-compose.yml): a setup code the first account must give (`CALENDAR_SETUP_CODE`, for a server others can reach before you sign up), sign-in through a
login proxy (`AUTH_HEADER` with `TRUSTED_PROXIES`), and an optional read-only Docker socket proxy that lets Calendar
suggest CalDAV servers running in other containers.

### HTTPS

Calendar's sign-in sends a password and then a sign-in key with every request, so anything other than your own
computer should reach it over HTTPS. Two ways:

- **A reverse proxy** (Caddy, Traefik, nginx, Nginx Proxy Manager…) that does HTTPS in front of Calendar. Keep port
  8080 closed to everything but the proxy, and set `BEHIND_HTTPS_PROXY=1` to hush the start-up warning.
- **Its own certificate:** set `TLS_CERT` and `TLS_KEY` to a certificate and its key (PEM files, mounted into the
  container), and Calendar serves HTTPS itself on the same port.

Browsers only show notifications, and only install the web app, on an https address (or `localhost`). The app warns
on the sign-in screen and in Settings when the connection is plain http.

### Saved passwords

CalDAV passwords and Priore keys that Calendar keeps are encrypted in its settings files, with a key in
`data/secret.key` (made the first time). Keep that file with your backups of `data/`, or set `CALENDAR_SECRET_KEY`
(64 hex characters, for example from `openssl rand -hex 32`) to keep the key apart from the data.

### One person

Calendar is for one person: the account made on the first start is the only one that can sign in (through a login
service too), and there is no way to add anyone else. That person can add as many calendars as they like.

CalDAV servers that Calendar finds in Docker and that use a certificate of their own are trusted the first time they
are used, and from then on only that certificate is accepted.

### Updates

Settings → About shows when a newer Calendar is out. The desktop app (Linux and Windows) and the Android app
update themselves: they download the new version in the background (Android only on Wi-Fi), then install it when you
choose *Restart to update* or *Install*. The macOS app, and an Android test build (a debug APK), point to the release
page instead.

## Install it on your devices

- **Any browser (PWA):** open the server's address and choose *Install* (Chrome, Edge) or *Add to Home Screen* (Safari).
- **Desktop (Linux, Windows, macOS):** download the installer from the repository's Releases, or build it (below).
- **Android:** install the APK from Releases, or build it (below).

On the first start, the desktop and Android apps ask where your calendar lives:

- **On this device:** no server needed. Add your calendars (Google, CalDAV such as Radicale, Priore, any link) and
  they are kept on the computer or phone itself.
- **On your server:** connect to the Calendar server you run, and see what it has.

Settings → Account can add the other one later and switch between them.

### Open events and calendars with it

The apps open `.ics` files (an "Add to calendar" download) and `webcal://` links: one event opens the New event form
filled in, a file of several offers to add them all, and a link opens Settings › Calendars › Web link to subscribe.
On Android, other apps' "Add to calendar" can pick Calendar too.

To make Calendar the calendar app your computer uses:

- **Linux (GNOME, KDE…)**, with the .rpm or .deb installed. This also makes the clock's "Open calendar" open it:

  ```sh
  xdg-mime default calendar.desktop text/calendar x-scheme-handler/webcal x-scheme-handler/webcals
  ```

- **Windows**: Settings › Apps › Default apps › Calendar, then choose it for `.ics` and `WEBCAL`.
- **Mac**: an `.ics` file's Get Info › Open with › Calendar › Change All.
- **Android**: the first time, pick Calendar and tap Always.

## Calendars you can add

- **CalDAV** (Radicale, Baïkal, Nextcloud and others): read and write.
- **Links** (`.ics` / webcal, such as a shared Google or Outlook calendar): read only.
- **Public holidays:** pick from 232 countries, and Christian, Orthodox, Muslim, Jewish and Hindu holidays.
- **Priore:** your Priore tasks on the days they are due, with as many Priore accounts as you like.
- **Feeds:** another app sends events with `POST /api/calendar/feed`, using the key the calendar shows once:

  ```sh
  curl -X POST http://<server>:8080/api/calendar/feed \
    -H "Authorization: Bearer <calendar key>" -H "Content-Type: application/json" \
    -d '{"events":[{"id":"1","title":"Example","start":"2027-01-01"}]}'
  ```

## Develop

Before changing anything, read [CONTRIBUTING.md](CONTRIBUTING.md): it lists the rules every change keeps.

Needs Node 22.

```sh
npm install
npm start        # the server on :8080 (data in ./data)
npm run dev      # the web app with live reload, in another terminal
npm test
npm run build    # the web app into dist/
npm run build:demo  # a demo with no server into dist-demo/ (made-up events, kept in the browser)
```

Screen checks (needs Playwright: `npm i --no-save playwright && npx playwright install chromium`):

```sh
npm run build && AUTH=off DATA_DIR=$(mktemp -d) PORT=8099 node server/index.js &
CALENDAR_URL=http://localhost:8099/ node e2e/smoke.cjs
```

GitHub can run the tests, both builds, the screen checks and an Android compile: Actions › Checks › Run workflow.

### Desktop app

```sh
npm run build
cd desktop && npm install
npm start                  # run it
npm run dist:linux         # AppImage, deb, rpm   (also dist:win, dist:mac)
```

Installers are written to `desktop/dist/`.

### Android app

Needs the Android SDK and Java 17.

```sh
npm run build:android    # the app, with the server's calendar code inside it, into dist-android/
cd android && npm install && npm run sync
cd android && ./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

To sign a release build, set `CALENDAR_KEYSTORE`, `CALENDAR_KEYSTORE_PASSWORD` and optionally `CALENDAR_KEY_ALIAS` /
`CALENDAR_KEY_PASSWORD`, then run `./gradlew assembleRelease`.

The Release workflow signs the APK when the repository has the secrets `CALENDAR_KEYSTORE_B64` (the keystore file in
base64), `CALENDAR_KEYSTORE_PASSWORD` and optionally `CALENDAR_KEY_ALIAS` / `CALENDAR_KEY_PASSWORD`. Without them it
publishes a debug APK, which can't update itself: Android only installs an update signed with the same key.

### Releases

The GitHub Actions workflows run only when started by hand: **CI** tests and builds everything, and **Release** builds
every installer and attaches them to a GitHub release: type a version (for example `0.2.0`) and it releases main
as `v0.2.0`.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): you may use, change and share Calendar for any noncommercial purpose. Selling
it or using it to make money is not allowed.
