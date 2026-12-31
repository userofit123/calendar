# Building it yourself

Before changing anything, read [CONTRIBUTING.md](../CONTRIBUTING.md): it lists the rules every change keeps.

## Server and web app

Needs Node 24 (22.13 or newer works too).

```sh
npm install
npm start           # the server on :8080 (data in ./data)
npm run dev         # the web app with live reload, in another terminal
npm test
npm run build       # the web app into dist/
npm run build:demo  # a demo with no server into dist-demo/ (made-up events, kept in the browser)
```

The screen checks, and a copy that reloads as you work (Docker), are in [Development](development.md).

GitHub can run the tests, both builds, the screen checks and an Android compile: Actions → Checks → Run workflow.

## The README's pictures

They come from the demo, with made-up events on a fixed day. Take them again after a change of looks:

```sh
npx playwright install chromium   # once
npm run build:demo
node scripts/screenshots.cjs   # into docs/screenshots/
```

## Desktop app

```sh
npm run build
cd desktop && npm install
npm start                  # run it
npm run dist:linux         # AppImage, deb, rpm   (also dist:win, dist:mac)
```

The installers are written to `desktop/dist/`.

## Android app

Needs the Android SDK and Java 17. From the project's folder:

```sh
npm run build:android    # the app, with the server's calendar code inside it, into dist-android/
cd android && npm install && npm run sync
cd android && ./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

To sign a release build, set `CALENDAR_KEYSTORE`, `CALENDAR_KEYSTORE_PASSWORD` and optionally `CALENDAR_KEY_ALIAS` /
`CALENDAR_KEY_PASSWORD`, then run `./gradlew assembleRelease`.

The Release workflow signs the APK when the repository has the secrets `CALENDAR_KEYSTORE_B64` (the keystore file in
base64), `CALENDAR_KEYSTORE_PASSWORD` and optionally `CALENDAR_KEY_ALIAS` / `CALENDAR_KEY_PASSWORD`. Without them it
publishes a debug APK, which can't update itself: Android installs an update only when it is signed with the same key.

## Releases

The GitHub Actions workflows run only when started by hand. **CI** tests and builds everything. **Release** builds
every installer and attaches them to a GitHub release: type a version (for example `0.2.0`) and it releases main
as `v0.2.0`. The release comes out only when every installer is built. If something fails, nothing is published: run the
failed jobs again, or the whole workflow with the same version.

## Licenses of other people's work

`public/third-party-licenses.txt` goes along in every version, and Settings → About shows it. After adding or removing a
package, write it again:

```sh
(cd desktop && npm ci --ignore-scripts) && (cd android && npm ci --ignore-scripts)
node scripts/licenses.mjs
```
