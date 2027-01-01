# Balance / market-value adjustment transactions

How to record a "true-up" transaction that brings an account to a known
statement value — e.g. the year-end market-value adjustments on the
off-budget investment accounts. Written for agent sessions; follow it
instead of rediscovering the pattern from the schema.

## The established pattern

Year-end adjustments on investment accounts all look like this
(see `transactions` rows for 2024-12-31 / 2025-12-31):

| field     | value                      |
|-----------|----------------------------|
| account   | the investment account (see below) |
| date      | `YYYY-12-31`               |
| payee     | `Stock Market`             |
| memo      | `market value adjustment`  |
| category  | null (forced for off-budget accounts) |
| status    | `c` (cleared)              |
| flag      | `purple`                   |
| amount    | target minus current balance, in cents (may be negative) |

Accounts with this history: Wealthsimple TFSA (id 2), Wealthsimple Trade
(id 1), Wealthsimple FHSA (id 5), Wealthsimple RRSP (id 7), Manulife GRSP
(id 10). Older history also exists on Questrade accounts.

**Pick the account from history, not the name.** Several accounts share
similar names (six contain "TFSA"). The right one is the account whose
past Dec-31 adjustments match the request:

```bash
node -e "
const Database = require('better-sqlite3');
const db = new Database('budget.db', { readonly: true });
for (const r of db.prepare(
  \"SELECT t.id, t.date, a.name AS account, t.payee, t.memo, t.amount, t.status, t.flag_color \" +
  \"FROM transactions t JOIN accounts a ON a.id=t.account_id \" +
  \"WHERE t.memo LIKE '%adjust%' AND t.parent_id IS NULL ORDER BY t.date DESC LIMIT 10\"
).all()) console.log(JSON.stringify(r));
"
```

## Computing the amount

`accounts.balance` is a **maintained running total** (starting balance from
the YNAB4 import plus every applied transaction) — it is NOT the sum of
`transactions` rows, so do not recompute it from them:

```bash
node -e "
const Database = require('better-sqlite3');
const db = new Database('budget.db', { readonly: true });
console.log(db.prepare('SELECT name, balance FROM accounts WHERE id=?').get(2));
"
```

`amount = targetCents - balance`. Sanity-check the sign and magnitude
against prior years' adjustments before inserting. If the difference is
zero, there is nothing to add (the API rejects zero amounts).

## Inserting

**1. Snapshot the database first** (consistent even with WAL + a live server):

```bash
node -e "
const Database = require('better-sqlite3');
new Database('budget.db', { readonly: true })
  .backup('budget.pre-<what>-YYYY-MM-DD.db')
  .then(() => console.log('backup ok'));
"
```

**2. If the dev server is running (port 3000), POST through it** —
this applies the balance update through the normal path:

```bash
curl -s -X POST http://127.0.0.1:3000/api/transactions \
  -H 'Content-Type: application/json' \
  -d '{"mode":"single","accountId":2,"date":"2026-12-31","payee":"Stock Market","memo":"market value adjustment","amount":1858482,"status":"c","flagColor":"purple"}'
```

**3. If no server is running**, use plain `node` against the built
`@ynab/server` (`packages/server/dist`) — `tsx` is blocked by the sandbox,
plain `node` works:

```js
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { createTransaction } from "@ynab/server"; // or the dist path

const db = drizzle(new Database("budget.db"));
await createTransaction(db, {
  accountId: 2,
  date: "2026-12-31",
  payee: "Stock Market",
  memo: "market value adjustment",
  amount: 1858482, // integer cents
  status: "c",
  flagColor: "purple",
});
```

Never raw-`INSERT` into `transactions`: the insert must also bump
`accounts.balance` (`applyBalance`), which `createTransaction` does.

Notes:

- `payee_id` stays null on API-created rows (only import rows carry it);
  the app resolves the payee by name, so do not set it.
- `status: "r"` is rejected on create — reconciled status only comes from
  the reconcile flow. Adjustments use `"c"`.
- `flagColor` must be one of `red orange yellow green blue purple`.

## Verifying

Re-read `accounts.balance` and compare to the target exactly (integer
cents). Report the new transaction id, the amount, and the backup file.
