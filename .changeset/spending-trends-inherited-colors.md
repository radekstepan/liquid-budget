---
"@ynab/ui": patch
---

## Spending Trends keeps its color when drilling into one category

Drilling from a group into a single category used to reset that category's
color to the first palette entry (blue). The drilled-in chart bars now keep
the color the category had in its group view, and the category's transaction
table carries the same color on its hover left edge. A group whose only
category is shown also keeps the group's All Categories color, so a lone
child never changes color just because it became the only row.

Notes: colors still come from spend rank at each level; only the lone-child
case inherits the parent view's color. Covered by Spending Trends component
tests for a drilled-in category and for a group with one category.
