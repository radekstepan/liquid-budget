---
"@ynab/theme": minor
"@ynab/ui": minor
"@ynab/web": patch
---

## New Atlas theme: deep indigo with topographic contours

Adds a tenth theme, Atlas — a deep indigo sidebar (`#3b3663 → #252242`)
traced with faint topographic contour lines over a whisper of film grain,
paired with a grounded violet accent. It is the first theme since Classic
Blue with a real sidebar pattern.

Notes: patterned themes are now a first-class concept via a `hasPattern`
flag on the theme meta (Classic Blue carries it too); the Themes settings
cards render each patterned theme's miniature generically, and the pre-paint
script restores the new id before first paint. The theme-contract tests key
off `hasPattern`, and a new layout test pins the pre-paint script to every
known theme id so the two lists cannot drift apart again.
