# Calendar: working notes

A self-hosted calendar for one person that brings many calendars together. Vue 3 (`<script setup>`, plain JavaScript) with
Vite, a Node server with no npm dependencies, and the same code in a desktop app (Electron), an Android app (Capacitor)
and a demo with no server.

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: its rules are binding. What it is for: [PRODUCT.md](PRODUCT.md). How it
looks: [DESIGN.md](DESIGN.md). Running it while you work: [docs/development.md](docs/development.md). Local notes live in
`workflow/`, which is not in git: read them if they are there.

## Layout
- `server/`: `index.js` serves the app and the API; each part (`calendar.js`, `auth.js`, `reminders.js`…) gives its own
  routes as `"GET /api/…": handler`. Settings are JSON files in `DATA_DIR` (`./data` unless set).
  - `calendar.js` puts the calendars' parts together. Setting them up: `calendarSources.js` (kept by `calendarStore.js`).
    Reading: `calendarEvents.js`, with `davRead.js`, `calendarLinks.js` (links, holidays), `calendarFocus.js` (Priore),
    `calendarFeed.js` (sent or uploaded) and `calendarCache.js`. Changing events: `calendarWrite.js`, over `davFiles.js`
    (one file on a calendar server). Calendar servers, sign-ins and certificates: `davServers.js`.
  - One place each: `icsText.js` how a calendar file is written, `eventInput.js` what the event form sends, `zoneOk` in
    `ics.js` whether a time zone is one, `prioreAsk.js` a request to Priore.
  - Server files stay side by side in `server/`: the stand-ins are swapped in by the exact text of an import (`"./net.js"`).
- `src/components/`: `calendar/` the views, the event panel and the sources; `app/` Settings and pop-ups; `auth/`
  sign-in; `fields/` date, time, colour and choice fields; `priore/` Priore tasks.
  - `calendar/CalendarApp.vue` puts the calendar together: the top bar, the side, the keys, which days are on show.
    What it shows: `MonthGrid.vue`, `WeekView.vue` (the week and the day), `ListView.vue`, `SearchResults.vue`,
    `EventPanel.vue`, and in the side `CalendarList.vue`.
  - How it works is in `use….js` beside it, one job each: `useEvents.js` reading the events (over `lib/eventCache.js` and
    `lib/reading.js`) and the copy for offline, `useEventMoves.js` what a drag saves, `useEventPanel.js` what the panel shows, `useList.js` the
    list's days and scrolling, `useMonthDay.js` a phone's day under the month, `useSearch.js`, `useBarFit.js` the top
    bar's lines and the period's name, `useSwipe.js` and `usePull.js` the gestures.
- `src/core/`: app-wide behaviour (theme, accounts, live updates, Back, tooltips, motion, time zone).
- `src/lib/`: date and event logic and gestures, away from the components. `src/styles/`: all shared CSS, tokens first.
- `src/phone/` and `src/demo/`: stand-ins that let the Android app and the demo run the server's own code
  (`vite.config.js` swaps them in).
- `desktop/`, `android/`: the wrappers. `test/`: Node's test runner. `e2e/smoke.cjs`: the screen checks.

## Rules
- **The repository is public.** Nothing that identifies a person, and no local paths, in code, tests, docs or commits.
- **`data/` holds real accounts and keys.** Never read it, print it or run a check on it: give every server you start its
  own `DATA_DIR`.
- **One change, every version.** The server, desktop, Android and demo versions share `src/` and `server/`. Server code
  that needs something new from Node, or from `net.js`, `services.js`, `secrets.js` or `webpush.js`, needs it in the
  stand-ins too; check with `build:android` and `build:demo`.
- **The server stays free of npm packages**: Node's own modules only.
- **Addresses people type are asked only through `server/net.js`** (`guard`, `safeFetch`), which checks where they lead.
  Passwords and keys are stored through `server/secrets.js` and never sent back to the browser.
- **The page calls the server through `src/core/server.js`**, so it also works in the apps, where the server is elsewhere.
- **Colours, corners, type and motion come from the tokens** (`src/styles/tokens.css`, `src/core/theme.js`).
- **A computer and a phone, light and dark, left to right and right to left**: check each one. Use logical properties
  (`inline-start`, `inline-end`).
- **Everything that opens closes with Escape and the phone's Back**: register it with `useBack` (`src/core/back.js`).
- What a device keeps goes through `src/lib/storage.js`; the time now is `clockNow` (`src/core/today.js`).
- Reuse the shared parts before adding one: `ask()`, `data-tip`, `.glass-pop`, `.seg`, `.btn`, `.ib`, `FieldPop`.
- Plain, short wording in the app. Comments say why.
- Logic and bug fixes get a test in `test/`; a rule about the screen gets a check in `e2e/smoke.cjs`.
- A change people can see goes through the design skills `impeccable` and `emil-design-eng`, if you have them.

## Develop and check
- `docker compose -f docker-compose.dev.yml up -d`: live reload with data of its own (docs/development.md).
- Once, when the change is done: `npm test` (the linter, then the tests) and `npm run build`; for shared or server code also `npm run build:demo` and
  `npm run build:android`; for visible changes the screen checks.
- After a pull that changed `package-lock.json`: `npm install`, or the build can't find new packages.
- Once per clone: `git config core.hooksPath .githooks`.

## Releases
Started by hand (Actions › Release, with a version); GitHub writes the release notes from the commits, so there is no
changelog and a commit message says what changed for the person using the app. Never push, tag, change a version or start
a workflow unless asked.
