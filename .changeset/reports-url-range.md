---
"@ynab/ui": minor
"@ynab/web": patch
---

## Reports From-To range in the URL

The Reports month/year filter now mirrors its From-To range into the URL as
`/reports?from=YYYY-MM&to=YYYY-MM`, so a hard reload restores the same range
instead of falling back to the full data span. Selector changes, chart drag
selections, and the **Show All Months** reset all update the query string via
`replaceState` (keeping filter tweaks out of back/forward history), and
navigation away from Reports still clears the query.

`parseReportRange`/`buildReportsUrl` keep the URL parsing and writing pure and
tested; the view stays usable without a callback. Tests cover the pure helpers,
range restoration on mount, callback publication, and the BudgetApp
hard-reload/mirror path, plus a Playwright spec that reloads the filtered URL.
