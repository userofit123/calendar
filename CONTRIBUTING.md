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

## No personal details

Nothing in the repository names or identifies a person, other than the GitHub account `userofit123`: no names, email
addresses, places or languages in code, tests, examples or commit messages.
