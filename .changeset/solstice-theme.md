---
"@ynab/theme": minor
"@ynab/web": patch
---

## New Solstice theme: near-black night with festive bokeh

Adds an eleventh theme, Solstice — a near-black sidebar (`#222a29 → #141a1c`)
scattered with soft multicolor bokeh circles (pink, teal, green, violet,
blue) over frost grain and sparkle dust, paired with a raspberry accent.
Content surfaces stay light; only the sidebar field, its pattern layers,
and the accent change, like the other themes.

Notes: follows the established patterned-theme contract (`hasPattern`,
per-theme pattern layers, settings-card miniature, theme-contract tests);
the pre-paint script restores the new id before first paint, and the e2e
theme list covers the new entry.
