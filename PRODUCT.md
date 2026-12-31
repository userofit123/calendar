# Product

<!-- impeccable:product-schema 1 -->

> Written from the README, the code and the running app. Lines marked **(inferred)** are guesses to confirm or correct.

## Platform

web

(One web app: opened in a browser, installed from it, or wrapped for Linux, Windows, macOS and Android. It has a layout
for computers and one for phones.)

## Users

One person who keeps their own calendar, on their own server or only on their own device. There is one account, and no way
to add another. They have calendars in several places: a CalDAV server, links from other services, holidays, tasks in Priore.
They set it up themselves, but looking at a day should need no technical knowledge. **(inferred)**

- On a computer it stays open, with the month, the week or the day filling the window.
- On a phone it is a quick look: what is on today, what is next, add something.

## Product Purpose

See everything that has a date in one place, and change what can be changed there. It works when the person can open one
app instead of several, and trusts that what it shows is complete and current. **(inferred)**

## Capabilities and Constraints

- Views: month, week, day and list, with a small month and the list of calendars at the side.
- Reads and writes CalDAV. Everything else is read only: `.ics` and webcal links, public holidays, uploaded files, feeds
  other apps send. Priore tasks show on their due days and open in a panel.
- Events: repeating (change one, the ones after, or all), guests, a link, a place with a map, a colour, time zones,
  reminders. Quick add reads an event typed in plain words.
- Reminders reach the browser, the installed app, the desktop app and Android.
- Appearance: light, dark, automatic or by the clock; 18 colour sets; ten wallpapers or a photo; textures; four surfaces;
  three corner styles; four fonts; four levels of motion. **Every design change has to hold across all of these.**
- The desktop and Android apps work with no server, keeping calendars on the device.
- Self-hosted, no telemetry. It asks other addresses only for what the person uses: their calendars, places on a map, push
  messages, and GitHub for a newer version.

## Brand Commitments

- Name: **Calendar**. Icon: `public/icon.svg`.
- Voice: plain, short English that says what happened and what to do ("Add your first calendar"). No jargon.
- Words the app uses: calendar, event, all day, reminder, Quick add, Refresh, "Couldn't read".

## Product Principles

1. **The dates come first.** The view gets the room; buttons and settings stay out of its way.
2. **Nothing moves under the pointer.** The period and its arrows keep their place from page to page and view to view.
3. **Say so when something is missing.** A calendar that can't be read shows a sign and its reason, never an empty day.
4. **It keeps what it doesn't understand.** Changing an event leaves the parts Calendar doesn't show as they were.
5. **The person's data stays theirs.** Passwords and keys are encrypted on the server and never shown again.

## Accessibility & Inclusion

- Usable by keyboard alone on a computer and by touch alone on a phone. Escape and Back close whatever is on top.
- Follows the device's settings for motion, transparency and dark mode.
- Text aims for 4.5:1 contrast in every colour set. **(the target; not measured for every combination)**
- Works left to right and right to left.
