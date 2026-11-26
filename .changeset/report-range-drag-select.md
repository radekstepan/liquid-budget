---
"@ynab/ui": minor
"@ynab/web": patch
---

## Reports chart range drag-select and Show All Months reset

The **Spending Trends**, **Net Worth**, and **Cash Flow** charts now support
drag-to-select: press the mouse down on the chart, sweep across months, and
releasing narrows the toolbar From-To filter to the months under the drag
(min to max, either direction). A highlight band tracks the in-progress
selection, and the drop commits only when the drag spans at least two months,
so plain clicks keep their existing behavior — Spending Trends drill-down
and month-toggle are additionally guarded against the click that follows a
drop, and a pinned month filter is cleared when the range commits.

The Reports toolbar also gains a **Show All Months** button to the left of
the From filter. It appears only while the range differs from the full data
span (via drag or the selectors) and restores the full range on click,
matching the sibling month-filter reset in the Spending Trends table.

Notes: `yarn build`, `yarn test`, and `yarn typecheck` pass; `yarn e2e`
(including the new Net Worth drag-select spec) could not run in the
sandboxed agent session (the sandbox denies `listen()`, so `next start`
fails with `EPERM`) — run `yarn e2e` in a normal terminal to confirm.
