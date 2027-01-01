# SAP payroll stubs → budget mapping

How CONCUR (CANADA) INC. paystubs map to rows in this budget. Source of truth
for amounts is the stub PDF; the app records a simplified clearing pattern.
Verified against 50 PDFs (two full years of semi-monthly stubs plus two
off-cycle bonus stubs) and `budget.db` on 2027-01-01, when all 48 regular
periods were reconciled and corrected (backup
`budget.pre-payroll-fix-2027-01-01.db`, git-ignored like all `*.db` files).

Amounts below are deliberately obscured — this repo is public. Ratios, rules,
memos, categories, and procedures are exact and are all you need to record or
audit a payroll. The PDFs live in the user's Downloads folder (personal files,
not in this repo).

## Accounts involved

- `SAP Payroll` (45) — clearing account, balance exactly $0.00. Every stub
  lands here first as `SAP Concur` income inflows paired with same-amount
  transfers out.
- `EQ Bank` (16) — normal destination of Net Pay via `Transfer : EQ Bank`.
- `TD Unlimited Chequing` (15) — confirmed real destination of 3 nets in
  May–Jun 2026 (direct deposit was briefly routed there).
- `EquatePlus SAP` (21) — employee share plan. Receives the OWN legs via
  transfer linkage; also holds `Stock Market` true-up rows.
- `Manulife GRSP` (10) — pension. Receives the pension bundle via transfer
  linkage; trued up each Dec 31 with a `Stock Market / market value
  adjustment` row.

Transfers are single-row: one row with `transfer_account_id` set, no mirror
row. The destination register shows the same row through the linkage, with the
sign flipped (a negative row in SAP Payroll reads as positive in EQ).

## Reading a stub

- Numbers are European format: `1.234,56` = 1234.56, trailing `-` means
  negative.
- Columns are Retro / Rate / Current / Year-to-date. Only Retro and Current
  affect that stub's totals. Single-number lines in the Retro position (e.g.
  vacation payouts, on-call arrears) are prior-period adjustments paid now.
- Later pages reprint the header above the pension section; content lines
  appear once.
- Filename `Paystub_YYYYNN` is the semi-monthly sequence (01–24);
  `Paystub_000000` is off-cycle (bonuses). The ` (1)` suffix is a macOS
  duplicate-download marker and means nothing.

## Stub kinds

### Regular payroll

`Pay Type: Regular payroll`, one per half month. Net Pay = Total Earnings −
Total Taxes − Total Deductions (deductions are often negative because equity
proceeds are booked as negative deductions).

Recorded in SAP Payroll as **8 rows on the deposit date** (usually ±1 day
from the stub pay date, occasionally more when weekends intervene):

| # | Payee | Memo | Sign | Flags |
|---|-------|------|------|-------|
| 1 | `SAP Concur` | *(blank)* | +Net Pay | income, green flag |
| 2 | `Transfer : EQ Bank` (or TD, see above) | *(blank)* | −Net Pay | no category |
| 3 | `SAP Concur` | `OWN SAP EE Contribution` | +EE | income, green flag |
| 4 | `Transfer : EquatePlus SAP` | `OWN SAP EE Contribution` | −EE | category EquatePlus SAP |
| 5 | `SAP Concur` | `OWN SAP ER Match` | +ER | income, green flag |
| 6 | `Transfer : EquatePlus SAP` | `OWN SAP ER Match` | −ER | category EquatePlus SAP |
| 7 | `SAP Concur` | `ER Pension Plan + ER Match Pension + EE Pension Plan` | +pens | income, green flag |
| 8 | `Transfer : Manulife GRSP` | `ER Pension Plan + ER Match Pension + EE Pension Plan` | −pens | category Manulife GRSP |

Row order within a date varies; pairing is by memo + amount.

### Special payroll / bonus

`Pay Type: Special payroll`, no pay period. Both stubs in the set are
prior-year bonuses paid March 31 with no savings legs: `RE Bonus Plan Prior
Year` + `Vacationable Earnings` (6% vacation pay on the bonus), heavy
withholding (incl. a CPP2 top-up). Each becomes **2 rows** on the deposit
date with memo `<year> bonus`: an unflagged income inflow plus the matching
EQ transfer, no category.

### Share sales (no separate stubs)

RSU vests arrive quarterly-ish (Mar/Jun/Sep/Dec) and each one spans **two
consecutive regular stubs**. Nothing extra is recorded in the app — everything
folds into Net Pay:

- **Vest stub N**: `Equity shares taxabl.amt.` in Employer Paid Benefits
  (taxable income), much higher withholding, and a negative
  `Equity tax cover advance` (SAP fronts the tax, boosting net pay).
- **Sale stub N+1**: negative `Equity net sale proceeds` (broker proceeds paid
  out) partly offset by a positive `Equity tax cover advance` (advance repaid).

Vest pairs in this set: Dec-2024 stub → 202501; 202506 → 202507;
202512 → 202513; 202518 → 202519; 202524 → 202601; 202606 → 202607;
202612 → 202613; 202618 → 202619; 202624 → next January stub (sale leg falls
outside the set).

## Line-item rules

Amounts that feed the 8 app rows follow fixed rules, so a stub can be
recorded without guessing:

- **Regular Salary** is semi-monthly with raises in Apr 2025 and Apr 2026
  (three levels across the set). It drops when vacation is taken; a matching
  `Vacation` earnings line (rate × hours) makes up the gross, so Net Pay is
  unaffected. `Vacation`/`Illness` Retro pairs with equal-and-opposite salary
  Retro are net-zero reclassifications.
- **OWN SAP EE Contribution = exactly 10% of Regular Salary (Current)**,
  including on reduced-salary stubs. Best sanity check when recording.
- **OWN SAP ER Match ≈ 42% of the EE leg**, varying a little with share price.
  It also appears as `Deduction SAP ER Match` (offset) and inside
  `Total Earnings`, all netting to the app's in/out pair.
- **Pension triple = EE (fixed) + ER match + ER Pension**, each ER leg capped
  at $2,500/year (YTD hits exactly 2500.00, then a partial stub, then blank).
  Legs step up with each raise (EE ≈ 1.5% of full salary; ER match trails EE
  by a cent). EE continues all year even after both ER legs cap, so the
  late-year bundle is EE only.
- **Extras folded into Net Pay, no separate rows**: `Pager Premium`,
  `On Call Weekday/Weekend/Holiday` (paid in arrears in the Retro column),
  `Equity cash payout` (once a year on the mid-July stub — looks like a
  dividend equivalent on unvested equity), `ER ApprecAward Gross-Up` +
  `Apprec. Award` (recognition awards), `Meal Taxable Benefit`,
  `CAN Commuter Program`.
- **Never recorded**: income tax, CPP/CPP2, EI, Long Term Disability, and all
  employer-paid benefits (Life/AD&D/travel insurance). They reduce Net Pay
  on the stub and leave no app trace.

## Non-stub payroll money (confirmed with user)

- **Phone plan**: small `SAP Concur` income deposits land directly in EQ Bank
  (tens of dollars, no memo, no category) — employer phone-plan payments, not
  payroll. Booked as income where they land, never via SAP Payroll.
- **Own-share sales bypass the stub**: an employee-plan (Own) share sale in
  Dec 2026 moved proceeds straight from EquatePlus to EQ as
  `Transfer : EquatePlus SAP`. Record such sales as a plain account-to-account
  transfer; there is no stub and no SAP Payroll entry.

## Recording conventions

- App date = actual deposit date, usually within a day of the stub pay date
  (e.g. Friday for a Monday pay date; same-day when the deposit lands on the
  pay date).
- The net transfer leg's date is authoritative: it marks when the money
  landed in EQ/TD. All 8 rows of a payroll share that date — if a set is
  ever split across dates, move the stragglers to the transfer leg's date,
  never the other way round.
- All four `SAP Concur` inflows are income (`is_income=1`, no category, no
  `income_month`) with a green flag. Bonus inflows are income but unflagged.
- Outflows: EQ/TD leg uncategorized; EquatePlus legs → EquatePlus SAP (29);
  Manulife leg → Manulife GRSP (28).
- Manulife/EquatePlus balances absorb market moves plus any leg drift via
  `Stock Market` true-ups (Manulife yearly on Dec 31; EquatePlus several
  times a year as `sale fees and market price adjustment`).

## Verification history

All 48 regular periods were machine-compared stub-vs-app on 2027-01-01
(European decimals parsed positionally from `pdftotext -layout` output;
Current = second-to-last numeric column). Net pay matched on 47; savings legs
matched on 11. The rest were corrected to stub values via the transactions
API (204 row updates, cached balances maintained; SAP Payroll still $0.00).
Legs: NET = net-pay pair, EE/ER = Own legs, PENS = pension bundle.

| Stub | App date | Legs corrected |
|---|---|---|
| 202503–202506 | 2025-02-14 … 2025-03-28 | ER, PENS (×4) |
| 202508–202511 | 2025-04-29 … 2025-06-13 | EE, ER, PENS (×4) |
| 202512 | 2025-06-28 | ER, PENS |
| 202520–202524 | 2025-10-31 … 2025-12-30 | EE, ER, PENS (×5) |
| 202602–202606 | 2026-02-01 … 2026-03-31 | ER, PENS (×5) |
| 202607–202623 | 2026-04-16 … 2026-12-16 | EE, ER, PENS (×17) |
| 202624 | 2026-12-31 (was a 2027-01-01 placeholder) | NET, EE, ER, PENS (all four legs were wrong) |

Untouched (already correct): 202501, 202502, 202507, 202513–202519, 202601,
both bonus pairs. The 4-cent ER mismatches on the early-2025 stubs were
corrected along with the rest.

Still open: the 2026 year-end `Stock Market` adjustment for EquatePlus is
missing (2025 has it). Manulife's was booked 2027-01-01 (Dec-31 row, target
per the user's statement value that day, assuming the mid-December 157.01
contribution arrives in January activity — revisit if it never posts).

Also resolved 2027-01-01: two 8-row sets were split across adjacent dates and
were reunited on the transfer leg's (landing) date — 3 stragglers from
2026-11-01 back to 2026-10-29 (stub 202620), and 7 stragglers from 2026-05-16
back to 2026-05-15 (stub 202609). The 202624 set was moved off its
2027-01-01 placeholder date to 2026-12-31 for the same reason (deposits never
land on the 1st).

A history-wide date audit (all 1,520 SAP Payroll rows, paired by amount within
each set) found and fixed two more of the same artifact: 7 stragglers
2024-06-28 → 2024-06-27 and 6 stragglers 2024-07-16 → 2024-07-13, both reunited
on their net transfer leg's date. Left alone: one Dec-2020 pension outflow
sitting 9 days off its set — its Manulife side is reconciled and the API
locks reconciled rows, so moving it needs an explicit unreconcile first.
Cross-checked against the Manulife statement: Oct–Nov 2026 contributions
(Oct 1/15/30, Nov 13/30) match the corrected pension legs to the cent,
posting 1–3 days after the pay landing date (statement shows the Manulife
posting date; the app deliberately dates all 8 legs on the pay landing date,
so a small float is expected). Dec 2026: the 112.21 posting (Dec 29)
confirms stub 202624's EE-only leg; the mid-December 157.01 leg (112.21 +
final 44.80 of ER match, stub 202623, verified on the stub) does not appear
in the December excerpt — presumably delayed into January activity, still to
confirm. Also
left alone: Dec-2018 – Jul-2019 sets, where the pension pair systematically
sits 1–4 days before the net pair (older convention, possibly real separate
Manulife posting dates — do not "fix" without asking).

## Recording a new payroll from a stub

1. Convert European decimals (`1.234,56` → 1234.56; trailing `-` → negative).
2. Take Net Pay, `OWN SAP EE Contribution`, `OWN SAP ER Match`, and the
   pension triple (`*Concur EE Pension Plan` + `Concur ER Match Pension` +
   `Concur ER Pension Plan`) from the Current column (not YTD).
3. Sanity-check: EE should equal 10% of Regular Salary (Current).
4. Create the 8 rows in SAP Payroll on the deposit date per the table above
   (green-flagged income inflows; EQ leg uncategorized; EquatePlus legs →
   category 29; Manulife leg → category 28).
5. Bonuses: 2 rows with memo `<year> bonus`, income inflow unflagged.
6. Never record taxes, CPP/EI, LTD, or employer benefits — Net Pay already
   reflects them. Never create a separate entry for equity proceeds; they are
   part of Net Pay (vest leg and sale leg land on consecutive stubs).
