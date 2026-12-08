---
"@ynab/theme": patch
"@ynab/ui": patch
---

## Center checkboxes vertically in the transactions tables

The row and select-all checkboxes in the transactions register and the
scheduled-transactions drawer now sit exactly centered with the text row.
They were positioned with inline `vertical-align: middle`, which anchors to
the font's strut metrics and drifted up to ~1px per font — visibly off the
text row on some systems.

Notes: a shared `y-check-cell` rule renders the checkbox as a block box
centered in the cell, so the position no longer depends on font metrics;
verified at 0px offset under two fonts via headless-Chromium rect
measurement. Row heights, horizontal centering, and all other views render
pixel-identical to before.
