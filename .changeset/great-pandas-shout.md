---
"@ynab/logic": patch
---

Trends & Insights: suppress $0-spend rows while the month is still in progress. Mid-month $0 means "not paid yet", not a saving, so unpaid bills no longer outrank genuine spend deviations. Exact-$0 rows still show for completed months.
