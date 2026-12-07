---
"@ynab/ui": patch
---

## Compute reports per tab and cache aggregations per budget revision

The Reports screen ran every tab's aggregations eagerly on every mount and on
every From/To change: category and merchant flows, both monthly Sankey series,
income breakdown, net worth, and cash flow. On a 17.8k-transaction budget that
is roughly 820 ms of main-thread work before the default Spending Trends tab
could paint — and none of it was needed unless that tab was opened.

Each tab's aggregations now live inside a connected wrapper that only mounts
with the tab (`ConnectedSpendingReport`, `ConnectedNetWorthReport`,
`ConnectedSurplusReport`), so a default Reports mount does the trends pass
alone (~7 ms measured).

A new `reportMemo` helper caches each result per budget revision and per
`(range, options)` key. `BudgetData` is immutable-by-replacement — every
`setData` swaps the object, optimistic planners included — so object identity
is the revision signal: a `WeakMap` keyed on it drops the whole cache when the
budget changes, while the bounded inner map lets a tab switch back reuse the
previous result instead of re-scanning. `categoryIdsKey` normalizes filter
sets so equivalent selections share an entry.

Spending Trends also stops re-running `computeSpendingTrends` purely to
resolve a parent color: the color-map lookups now go through the same memoized
passes, and the drilldown transaction list is cached too.

Notes: no behavior change to any report's numbers. First open of Spending by
Category still costs its full Sankey scan; consuming the existing
`GET /api/reports` aggregates for that path is follow-up work.
