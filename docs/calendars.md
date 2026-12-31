# Adding calendars

Everything here is in Settings → Calendars.

## CalDAV: read and edit

Radicale, Baïkal, Nextcloud, iCloud and other CalDAV servers. Type the server's address, then your name and password for it, and
pick the calendars to add. Servers running in Docker beside Calendar can [show up by themselves](server.md#find-caldav-servers-in-docker).

The address to type, where it isn't just the server's name:

- **iCloud:** `https://caldav.icloud.com`, with your Apple Account's email and an **app-specific password**, which you make at
  account.apple.com under Sign-In and Security. Your usual password doesn't work.
- **Nextcloud:** `https://cloud.example/remote.php/dav`
- **Baïkal:** `https://baikal.example/dav.php`

If your server uses its own certificate, Calendar shows its fingerprint and asks before trusting it, and asks again when the
certificate changes.

New events go to your default calendar, which you choose under the list.

## Links: read only

Any address that ends in `.ics` or starts with `webcal://`.

- **Google Calendar:** Settings → your calendar → **Secret address in iCal format**.
- **Outlook:** Settings → Calendar → Shared calendars → **Publish**.

Anyone with a secret link can read that calendar, so treat it like a password.

## Public holidays

Pick from 232 countries, and Christian, Orthodox, Muslim, Jewish and Hindu holidays. You can also add candle-lighting times for
a city.

## Priore

Your Priore tasks on the days they are due. In Priore, make an API key that can read, then paste it here. You can add as many
Priore accounts as you like.

## An `.ics` file

Settings → Backup → **Add events from a file**. The events become a calendar of their own that you can switch off or remove,
or go into one of your CalDAV calendars.

## Events from another app

Add a calendar for the app, and Calendar shows its address and key. It shows the key once. The app then sends its events
with `POST /api/calendar/feed`:

```sh
curl -X POST http://<server>:8080/api/calendar/feed \
  -H "Authorization: Bearer <calendar key>" -H "Content-Type: application/json" \
  -d '{"events":[{"id":"1","title":"Example","start":"2027-01-01"}]}'
```

- `start` and the optional `end` are a day (`2027-01-01`) or a time (`2027-01-01T09:00:00Z`). `where` and `notes` are optional.
- Send the whole list each time: it replaces what was sent before. The limits are 2000 events and 1 MB.
- The answer says how many events were taken (`events`). `skipped` is there when some were left out: they have no title,
  their day or time doesn't exist, or they come after the first 2000.
- iCalendar text works too, with `Content-Type: text/calendar`.

## What goes out to the internet

Besides the check for newer versions on GitHub, Calendar asks a service only when you use what needs it:

- the calendar servers and links you add;
- Google's public calendars and Hebcal for holidays;
- OpenStreetMap, to show an event's place on a map: it gets the words in the Where field and your browser's languages,
  and from the web app also your site's address;
- ipapi.co or ipwho.is, when the desktop app looks for your town and the system can't tell it;
- your browser's push service for reminders, with the contents encrypted.
