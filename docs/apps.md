# App guide

All the files are on the [latest release](https://github.com/userofit123/calendar/releases/latest). In the names below, `x.y.z` is
the version.

- [Windows](#windows)
- [macOS](#macos)
- [Linux](#linux)
- [Android](#android)
- [Web app](#web-app) (iPhone, iPad and any browser)
- [First start](#first-start)
- [Reminders](#reminders)
- [Updates](#updates)
- [Open events and calendars with it](#open-events-and-calendars-with-it)
- [Backup](#backup)

## Windows

For Windows 10 and 11, 64-bit.

1. Download `Calendar-Setup-x.y.z.exe` and open it.
2. The installer isn't signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
3. Calendar installs for your user, without an administrator password, and opens.

## macOS

For Macs with Apple silicon (M1 and newer). There is no build for Intel Macs; use the [web app](#web-app) there.

1. Download `Calendar-x.y.z-arm64.dmg`, open it and drag Calendar to Applications.
2. The app isn't signed or checked by Apple, so macOS stops the first start. Open **System Settings → Privacy & Security**,
   scroll down and choose **Open Anyway**.
3. If macOS says the app is damaged, remove the download mark in Terminal and open it again:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Calendar.app
   ```

## Linux

For 64-bit Intel and AMD computers. Run these in the folder you downloaded to.

**Debian, Ubuntu:**

```sh
sudo apt install ./calendar-desktop_x.y.z_amd64.deb
```

**Fedora:**

```sh
sudo dnf install ./calendar-desktop-x.y.z.x86_64.rpm
```

**openSUSE** (the package isn't signed, so zypper needs to be told that's fine):

```sh
sudo zypper install --allow-unsigned-rpm ./calendar-desktop-x.y.z.x86_64.rpm
```

**Any other:** the AppImage runs without installing. Some systems need the FUSE 2 library for it: `libfuse2t64` on
Ubuntu 24.04 and later, `libfuse2` on older ones, `fuse-libs` on Fedora.

```sh
chmod +x Calendar-x.y.z.AppImage
./Calendar-x.y.z.AppImage
```

## Android

For Android 5.1 and newer, with Android System WebView up to date.

1. On the phone, download `calendar-x.y.z.apk` and open it.
2. Android asks whether your browser or file manager may install apps. Allow it, go back and choose **Install**.
   Play Protect may ask too, as the app isn't from the Play Store.

## Web app

Your server's address works in any browser. Installed, it opens in its own window and shows reminders like an app.
Installing needs [HTTPS](server.md#https).

- **Chrome or Edge:** open the address, then choose **Install** in the address bar or the browser's menu.
- **iPhone and iPad:** open it in Safari, tap **Share**, then **Add to Home Screen**. There is no App Store app.
- **Safari on a Mac:** choose **File → Add to Dock**.

## First start

The desktop and Android apps ask where your calendar should live:

- **On my server:** type the address you open Calendar at in a browser, then sign in. You see the same calendars on every
  device.
- **On this computer / On this phone:** no server and no account. Add your calendars (Google by its link, CalDAV such as
  Radicale, Priore, any link). The app keeps the list and its settings on the device.

Settings → Account can add the other one later and switch between them.

## Reminders

Turn them on in Settings → Notifications, on each device that should show them. **Send a test** shows whether they arrive.

In the desktop app, also turn on **Keep running in the background when the window is closed**. Settings → Devices has
**Start Calendar when the computer starts**.

## Updates

| App | How it updates |
|---|---|
| Windows, Linux | Downloads the new version, then installs it when you choose **Restart to update**. The .deb and .rpm ask for your password |
| Android | Downloads the new version on Wi-Fi, then installs it when you choose **Install** and confirm |
| macOS | Tells you, and opens the release page. Download the new version and replace the old one |
| Web app | Follows your server. [Update the server](server.md#update) |

Settings → About has **Check now**, and switches for checking, downloading and mobile data.

An Android test build (a debug APK) can't update itself. It points to the release page.

## Open events and calendars with it

The apps open `.ics` files (an "Add to calendar" download) and `webcal://` links:

- one event opens the New event form, filled in;
- a file with several offers to add them all;
- a link opens Settings → Calendars → Web link, to subscribe.

On Android, other apps' "Add to calendar" can pick Calendar too.

To make Calendar the app your device uses for these:

- **Linux (GNOME, KDE and others)**, with the .rpm or .deb installed. The clock's "Open calendar" then opens it too:

  ```sh
  xdg-mime default calendar.desktop text/calendar x-scheme-handler/webcal x-scheme-handler/webcals
  ```

- **Windows:** Settings → Apps → Default apps → Calendar, then choose it for `.ics` and `WEBCAL`.
- **Mac:** select an `.ics` file, then Get Info → Open with → Calendar → Change All.
- **Android:** the first time, pick Calendar and tap **Always**.

## Backup

A calendar kept on a server is backed up [on the server](server.md#backup-and-restore).

One kept on the device goes when the device does. Settings → Backup → **Download a backup** saves its events and settings to a
file. On a computer you can also copy the app's `local` folder while Calendar is closed:

- Linux: `~/.config/Calendar/local`
- Windows: `%APPDATA%\Calendar\local`
- macOS: `~/Library/Application Support/Calendar/local`

To restore from the file, follow [the steps for putting a backup back](server.md#from-inside-the-app). They are the same
for a calendar kept on the device.

On Android, uninstalling the app deletes the calendar kept on the phone.

The Android app encrypts the passwords and keys of calendars kept on the phone, with a key that Android holds (Android 6 and newer).
