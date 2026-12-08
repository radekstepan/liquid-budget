---
"@ynab/theme": patch
"@ynab/ui": patch
---

## Soften Spending report row hovers to the pale hover tint

Hovering rows in the spending reports (Spending Trends breakdown and
transactions tables, the Trends category filter, and the Spending Bars view)
no longer flashes the full-strength selection color — it now uses the same
pale per-theme hover tint as everywhere else.

Notes: a new `is-hover` row class mirrors `:hover` exactly (pale background
plus the accent edge) so chart-linked highlights keep working where no mouse
is over the row. Budget, transactions, and all other views render
pixel-identical to before.
