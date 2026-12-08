---
"@ynab/ui": patch
---

## Highlight the edited row behind the transaction modal

Clicking a row in the transactions register or the scheduled-transactions
drawer now keeps that row highlighted underneath the edit modal that opens,
using the same highlight as a checked row — but the row's checkbox stays
unchecked. Closing the modal clears the highlight again.

Notes: `BudgetApp` passes the open modal's transaction/recurring id down
through `TransactionsView` as a highlight-only prop, so selection and
checkbox state are untouched. Keyboard Enter benefits too since it opens the
same modal. Covered by `RegisterEditHighlight` tests at the `BudgetApp`
level for both tables.
