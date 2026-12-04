---
"@ynab/server": patch
"@ynab/web": patch
---

## One-command YNAB4 import + replay preflight

Adds `yarn db:import:latest`, a small orchestrator around the existing
`@ynab/server db:import` path. It resolves a YNAB4 package directory or a
direct `.y4backup`, picks the newest backup by the timestamp in the filename,
refuses to run while port 3000 is listening, makes a WAL-safe copy of
`budget.db`, preserves the previous `backup.y4backup`, and then imports.
`--dry-run`, `--replay` (check only), and `--replay-apply` cover the common
flows. The local source path lives in gitignored `.ynab4-source` so it is not
committed.

The personal housing replay script now preflights every expectation and prints
one expected-vs-actual drift table (`--check`) before writing, instead of
aborting at the first mismatch. Normal dry run/apply preflight too; blocking
drift aborts, informational drift continues. The replay is non-destructive: it
keeps the monthly $2,000 Susie rows, re-points them at Rent Contribution, moves
`-2000` Rent sweeps to Rent Contribution instead of deleting them, and still
repairs older unlinked transfer legs. It refuses `DELETE`/`DROP`/`TRUNCATE`;
anything that would need removing aborts for manual cleanup.

Adds `apps/web/tests/replay-housing-restructure-guard.test.ts`, a value-free
source guard that fails if the replay ever contains destructive SQL or loses
its runtime `DELETE`/`DROP`/`TRUNCATE` rejection. The fuller behavioural suite
lives in the gitignored `apps/web/tests/replay-housing-restructure.personal.test.ts`
and covers a temp budget copy, the duplicate-leg abort, and the sweep move.

Notes: tooling/docs only — no product behavior change. The replay script and
housing notes remain gitignored personal data; tracked pieces are the
orchestrator, package scripts, and `AGENTS.md`.
