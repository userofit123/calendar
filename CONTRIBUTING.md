# Contributing

Rules that every change keeps. Each one has a check that fails when it's broken.

## The top bar's arrows

Back and Forward **always** sit either side of the period's name: `‹ December 2026 ›`. This holds in every layout
(desktop, a narrow window, a phone) and with the sidebar open or shut. Never put them side by side before or after the
name, with CSS `order`, a grid area or a change to the markup.

To keep the arrows from moving between pages, the name's box is as wide as the view's longest name
(`.cal-name-view` in `src/styles/calendar.css`), so there's no need to move the arrows away from it.

Checked by `test/bar.test.js` (markup order, no `order` on the arrows or the name) and `e2e/smoke.cjs` (their places in
a browser at a desktop, a narrower and a phone width).

## The period is in the middle of the bar

The period's name with its arrows is **always** in the middle of the whole top bar, however many buttons are on its
left or right, in every view, on a computer and a phone. Adding, removing or hiding a button must not move it.

- A computer: `fitBar` in `CalendarApp.vue` gives the shorter side the difference (`--bal-l`, `--bal-r`; on two lines
  `--bal-two`), counting the desktop app's window buttons too.
- A phone: the bar is a grid whose two outer columns are as wide as the wider of the two groups (`--cal-sw`).

It stays there while searching. The name is never cut: `fitBar` shows the first of its forms (`periodName` in
`src/lib/calendar.js`: whole, shorter, on two lines) in which every name of the view fits.

Checked by `e2e/smoke.cjs` ("the period is in the middle of the bar", "the period's name is whole").

## The month shows the same weeks in every state

A phone's month shows 6 whole weeks (a whole month), whether a day is open under it or not; a computer's shows 5. It
stays that way after opening and hiding a day, scrolling, going to another month, and another view and back.
Checked by `e2e/smoke.cjs` ("the month shows 6 whole weeks ...").

## Before a release

The Release workflow runs the tests and the screen checks (`e2e/smoke.cjs`, phone and computer) first, and publishes
nothing if any fails. The screen checks take some minutes; `node e2e/smoke.cjs <part>` runs one part, and parts can run
side by side. A check that can't be made says `SKIP`, and the last line counts them.

## No personal details

Nothing in the repository names or identifies a person, other than the GitHub account `userofit123`: no names, email
addresses, places or languages in code, tests, examples or commit messages.

Switch on the commit checks once in your clone:

```sh
git config core.hooksPath .githooks
```

They refuse a commit under any other identity (use the account's GitHub no-reply address) and files that may hold data or
secrets (`data/`, `.env`, keys, keystores), and save commit times in UTC, because a time zone tells where someone lives.
