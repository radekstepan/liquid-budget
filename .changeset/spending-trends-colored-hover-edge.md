---
"@ynab/theme": patch
"@ynab/ui": patch
---

## Spending Trends hover edge matches the category color

Hovering a row in the Spending Trends breakdown table now draws the 3px left
edge in that row's category swatch color instead of the default blue. Row
backgrounds, text, and the chart spotlight are unchanged.

Notes: the hover edge reads a generic `--row-accent` CSS variable that falls
back to blue for every other table. The Spending Trends constituent rows set
it from their swatch color (both All Categories and group drill-down); a
component test pins the accent to the swatch.
