<div align="center">

<img src="public/icon-192.png" width="96" alt="Calendar icon">

# Calendar

**A self-hosted calendar for one person that shows all your calendars together.**

[Download](https://github.com/userofit123/calendar/releases/latest) · [Install](#install) · [Screenshots](#screenshots) · [Server guide](docs/server.md) · [App guide](docs/apps.md) · [Common problems](docs/troubleshooting.md)

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.webp"><img src="docs/screenshots/hero-light.webp" width="100%" alt="A month in Calendar on a computer, and the same month with a day open on a phone"></picture>

</div>

## What it does

- **Views:** month, week, day and list, with a small month in the sidebar that marks the days that have events.
- **On a phone:** a full-screen month with event names in each day. Tap a day and the month shrinks to show that day's
  events. The week view shows three days at a time and is called **3 days**. Swipe to change dates, swipe sheets down to close them, and Back closes things like an app.
- **Events:** repeating events (change one time, the ones after, or all), guests, a link, a colour per event, time zones
  and reminders. Quick add takes plain words, such as "dentist tomorrow at 19:00 #family".
- **Notifications:** reminders arrive in the browser, the installed web app, the desktop app and on Android.
- **Many calendars:** CalDAV (Radicale, Baïkal, Nextcloud and others) to read and edit; `.ics` / webcal links; public
  holidays for 232 countries and five faiths; Priore tasks on their due days; and feeds that other apps post to.
  [How to add each one](docs/calendars.md)
- **Search** across your events.
- **Light and dark**, with 18 colour sets, wallpapers and fonts.
- **Private:** one account only, and the server encrypts the CalDAV passwords and keys it saves.
- **No server needed:** the desktop and Android apps can keep a calendar on the device itself.

## Screenshots

These show the real app with made-up events. They follow GitHub's light or dark setting.

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-month-dark.webp"><img src="docs/screenshots/computer-month-light.webp" width="100%" alt="The month view"></picture><br><sub>Month</sub></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-week-dark.webp"><img src="docs/screenshots/computer-week-light.webp" width="100%" alt="The week view"></picture><br><sub>Week</sub></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-day-dark.webp"><img src="docs/screenshots/computer-day-light.webp" width="100%" alt="The day view"></picture><br><sub>Day</sub></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-list-dark.webp"><img src="docs/screenshots/computer-list-light.webp" width="100%" alt="The list view"></picture><br><sub>List</sub></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-edit-dark.webp"><img src="docs/screenshots/computer-edit-light.webp" width="100%" alt="An event being changed beside the week"></picture><br><sub>Changing an event</sub></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/computer-settings-dark.webp"><img src="docs/screenshots/computer-settings-light.webp" width="100%" alt="The Appearance page in Settings"></picture><br><sub>Settings</sub></td>
  </tr>
</table>

On a phone, the month and a day opened under it:

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-month-dark.webp"><img src="docs/screenshots/phone-month-light.webp" width="32%" alt="The month on a phone"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-day-dark.webp"><img src="docs/screenshots/phone-day-light.webp" width="32%" alt="A day's events under the month on a phone"></picture>
</p>

## Install

Pick where your calendar lives. The apps can do both and switch between them in Settings → Account.

- **On your own server:** the same calendars on every device. Start the server, then open it in a browser or connect the apps.
- **On one device:** install the desktop or Android app and choose **On this computer** or **On this phone**. It needs no server.

### Server, with Docker

You need Git and Docker with Compose. The image is built on your machine.

```sh
git clone https://github.com/userofit123/calendar.git
cd calendar
docker compose up -d --build
```

Open `http://<server>:8080` and make your account: the first one is the owner's, and the only one. Your settings are kept
in `./data`. Only the user Calendar runs as can read the files there, so a backup needs that user or `sudo`.

Use HTTPS for anything other than your own computer. Browsers need it for notifications and for installing the web app.
The [server guide](docs/server.md) covers HTTPS, a setup code, sign-in through a login proxy, updates and backups.

### Apps

Get them from the [latest release](https://github.com/userofit123/calendar/releases/latest); `x.y.z` is the version.

- [**Windows**](docs/apps.md#windows) 10 and 11: `Calendar-Setup-x.y.z.exe`.
  Not signed, so SmartScreen may ask first.
- [**macOS**](docs/apps.md#macos), Apple silicon: `Calendar-x.y.z-arm64.dmg`.
  Not signed: you allow it once, and update it by hand.
- [**Debian, Ubuntu**](docs/apps.md#linux), 64-bit Intel / AMD: `calendar-desktop_x.y.z_amd64.deb`
- [**Fedora, openSUSE**](docs/apps.md#linux), 64-bit Intel / AMD: `calendar-desktop-x.y.z.x86_64.rpm`
- [**Other Linux**](docs/apps.md#linux), 64-bit Intel / AMD: `Calendar-x.y.z.AppImage`
- [**Android**](docs/apps.md#android): `calendar-x.y.z.apk`. You allow installing from your browser once.
- [**iPhone, iPad, any browser**](docs/apps.md#web-app): nothing to download. Open your server's address; it needs
  HTTPS to install.

## Guides

- [Server](docs/server.md): Docker, HTTPS, first sign-in, settings, updating, backup and restore
- [Apps](docs/apps.md): each system step by step, updates, and opening `.ics` files with Calendar
- [Adding calendars](docs/calendars.md): CalDAV, links, holidays, Priore, and events from other apps
- [Common problems](docs/troubleshooting.md)
- [Building it yourself](docs/building.md): the web app, the installers, the Android app and releases
- [Development](docs/development.md): a live copy to work on, and the checks

## Help and security

Something wrong, or an idea? [Open an issue](https://github.com/userofit123/calendar/issues). Leave out passwords, keys and
the contents of your calendar. Report a security problem privately, as [SECURITY.md](SECURITY.md) explains.

To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md) first: it lists the rules every change keeps.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): you may use, change and share Calendar for any noncommercial purpose. Selling
it or using it to make money is not allowed.

Calendar also contains [other people's work](public/third-party-licenses.txt), each under its own license.
