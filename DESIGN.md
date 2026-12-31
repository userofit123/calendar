---
name: Calendar
description: Every calendar on one quiet, frosted page, in the colours you choose.
colors:
  # Set per colour set (18, each light and dark) by src/core/theme.js. These are the default, Aurora.
  # Components use the variables (--acc, --bg, --tx...), never these values.
  accent-light: "#6d4bc4"               # --acc
  accent-container-light: "#e9ddff"     # --accc
  on-accent-container-light: "#23005c"  # --onc
  second-accent-light: "#0a9aa6"        # --acc2
  on-accent-light: "#ffffff"            # --on
  ground-light: "#faf7ff"               # --bg
  ink-light: "#1b1b22"                  # --tx
  ink-quiet-light: "#5a5865"            # --tx2
  ink-faint-light: "#696773"            # --tx3
  accent-dark: "#c8b3ff"
  accent-container-dark: "#4b2d9a"
  on-accent-container-dark: "#e9ddff"
  second-accent-dark: "#4fe0cf"
  on-accent-dark: "#2a0c70"
  ground-dark: "#0b0a16"
  ink-dark: "#d2d0d9"
  ink-quiet-dark: "#a3a1ad"
  ink-faint-dark: "#9593a0"
  status-up: "#30a46c"                  # --up
  status-soon: "#e5a23d"                # --soon
  status-down: "#e5484d"                # --down
typography:   # --fs-* and --fw-* in src/styles/tokens.css
  heading: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "17px", fontWeight: 650 }
  title: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "16px", fontWeight: 600 }
  row: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "15px", fontWeight: 500 }
  body: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "14px", fontWeight: 450, lineHeight: 1.4 }
  small: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "12.5px", fontWeight: 450 }
  label: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "12px", fontWeight: 650, letterSpacing: "0.06em" }
rounded: { xs: "8px", sm: "10px", md: "14px", lg: "22px", xl: "28px", pill: "999px" }
components:
  button: { rounded: "{rounded.pill}", height: "38px", padding: "0 16px" }
  button-filled: { backgroundColor: "{colors.accent-light}", textColor: "{colors.on-accent-light}", rounded: "{rounded.pill}", height: "38px" }
  button-tonal: { backgroundColor: "{colors.accent-container-light}", textColor: "{colors.on-accent-container-light}", rounded: "{rounded.pill}", height: "38px" }
  button-small: { rounded: "{rounded.pill}", height: "36px", padding: "0 14px" }
  icon-button: { rounded: "{rounded.pill}", size: "40px" }
  input: { rounded: "{rounded.sm}", height: "42px", padding: "0 14px" }
---

# Design

How Calendar looks today, taken from `src/styles/` and `src/core/theme.js`. If this file and the code disagree, the code
is right: fix this file.

## Overview

A full-window calendar over a soft wallpaper made from the person's own colours. The grid is flat and quiet, what floats
over it is frosted, and colour belongs to the calendars. There is one accent: it marks today, what is chosen and the main
button.

## Colors

A colour set is six colours for light and six for dark: accent, accent container, text on it, ground, second accent, text on
the accent. `theme.js` adds the inks and works out the rest, and sets them all on `<html>`.

- **Accent** (`--acc`): today's number, the chosen view, the filled button, focus, where something will be dropped.
- **Accent container** (`--accc`, text `--onc`): tonal buttons, the chosen tab in Settings, the picked day on a phone.
- **Second accent** (`--acc2`): the wallpaper. Not for text or controls.
- **Inks**: `--tx` text, `--tx2` quiet text, `--tx3` the quietest. Quiet text uses these, not a lower opacity.
- **Surfaces**: `--s1`, `--s2` (ink mixed into the ground, 3% and 7%; 6% and 11% in dark), `--fill` (the see-through fill of
  buttons and segments), `--ol` (hairlines), `--hover`.
- **Status**: `--up`, `--soon`, `--down` for dots and fills; `--up-fg`, `--soon-fg`, `--down-fg` for text.
- **Calendars and events** carry their colour as `--c`. The 14 colours offered are in `PALETTE` (`src/lib/calendar.js`):
  twelve hues of one lightness, a brown and a grey. An event block is `--c` mixed into the ground (18% in the week, 20% in
  the month), so its text stays ink.

## Typography

Inter Variable, shipped with the app. The person can choose rounded, serif or mono instead. One scale for a phone and a
computer:

| Token | Size | For |
|---|---|---|
| `--fs-h2` | 17px, 650 | the period in the bar, headings of sheets and windows, day numbers in the week and list |
| `--fs-title` | 16px, 600 | the title of a section or card |
| `--fs-row` | 15px, 500 | the title of a settings row |
| `--fs-body` | 14px, 450 (420 in dark) | text, fields, buttons, menus |
| `--fs-small` | 12.5px | event names in the grids, field labels, second lines |
| `--fs-label` | 12px, 650, capitals | weekday names, group headings, hours; nothing is smaller |

Times and counts use `tabular-nums`.

## Layout

`<html>` has the class `phone` on a screen of 640px or less, or a touch screen whose short side is 500px or less
(`src/core/device.js`). The calendar itself follows the room it has (container `cal`), not the screen.

- **Wide (over 860px):** a 260px side (small month, calendars, Settings), the top bar and view beside it, and the event
  panel as a 360px column that narrows the view instead of covering it.
- **860px or less:** the side is a drawer (320px at most) and the event panel a sheet from the bottom.
- **The top bar:** `‹ period ›` always in the middle, one line where everything fits, else two. Its rules are in
  [CONTRIBUTING.md](CONTRIBUTING.md).
- **Month:** 5 weeks on a computer, 6 on a phone. Events are 24px rows with a 2px gap, and "N more" when they don't fit. On
  a phone a tapped day makes the month shorter, with a dot per event, and lists that day's events under it.
- **A phone held sideways:** the height goes to the hours. The bar is one line, the side starts shut, the day names stand
  beside their numbers, and two whole-day events show, the rest scrolled to.
- **Week and day:** a 60px gutter of hours (108px with a second time zone), all-day events above.
- **List:** at most 820px wide, the day in a 140px column.
- **Settings:** a window with a 224px column of tabs. On a phone, a full-height sheet with a row of icons on top.
- Gaps follow a 2px rhythm (2, 4, 6, 8, 10, 12, 14, 16, 18, 22). A panel's padding is 14 to 24px.
- Everything keeps clear of the phone's bars with `--st`, `--sb`, `--sl`, `--sr`.

## Elevation & Depth

1. **The wallpaper** (`--wall`), with an optional texture.
2. **Panels and cards** (`--panel`, `--card`): solid, outline, raised or glass, as chosen in Settings. Glass is the default.
3. **What floats**: `.glass-pop`, with one border, one shadow and a 24px blur. Small pickers and Quick settings use it on a
   solid ground, so what is behind doesn't show through their rows.

What lies over what is a `--z-*` token. Dialogs and sheets dim the page with `--scrim`.

## Shapes

`--r-xl` 28px for dialogs and sheets, `--r-lg` 22px for cards, `--r-md` 14px for rows and pop-ups, `--r-sm` 10px for fields
and week events, `--r-xs` 8px for month events. Soft and Sharp corners change all five. Buttons, segments and chips are
pills. Icons are thin 24px line drawings in `Icon.vue`; add new ones there.

## Components

- **Buttons** (`.btn`): `filled` for the one main action, `tonal`, `plain`, `ghost`, `danger`; `sm` is 36px. Icon buttons
  (`.ib`) are 40px circles, 36px small.
- **Segments** (`.seg`): the views and short choices. A highlight slides to the chosen one (`core/segGlide.js`).
- **Fields**: 42px, a hairline edge; on a computer an accent edge and a 3px ring when focused, on a phone only a darker edge.
  Dates, times, colours and lists use the app's own pickers in `components/fields/`.
- **Events**: in the month a 7px dot, the time and the name; all-day ones and tasks a filled bar. In the week, a tinted block.
- **Questions**: `ask()` and `askText()` (`core/ask.js`), never the browser's own windows.
- **Pop-up notes** (`Toasts.vue`): top corner on a computer, bottom on a phone. **Tooltips**: `data-tip`.
- **Motion**: `--dur-1` to `--dur-4` (120, 200, 320, 480ms) and `--ease-out`; `--ease-drawer` for sheets and drawers. All follow
  the person's motion setting; animations made in code use `motionMs()` and `moves()` (`core/motion.js`). A press shrinks
  to 97%. Hover styles only where there is a real pointer.

## Do's and Don'ts

- **Do** use the tokens for colour, corner, type size and duration.
- **Do** check light and dark, a phone and a computer, and at least the glass and outline surfaces.
- **Do** keep things where they are: hidden buttons keep their place when moving the rest would shift the bar.
- **Don't** use a calendar's colour for anything but that calendar and its events.
- **Don't** give a floating thing its own blur, border or shadow: use `.glass-pop`.
- **Don't** add a second filled button to a screen.

Some code is not there yet: a few warnings in `WeekReview.vue` have a colour of their own as a fallback, and
`tokens.css` and `shared.css` still carry parts from the app these styles came from (taskbar, dock, launcher) that nothing
here uses.
