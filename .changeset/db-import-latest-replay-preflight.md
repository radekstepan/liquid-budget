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
drift aborts, informational drift continues. The replay is also idempotent for
the extra December phantom month and only deletes `-2000` sweeps, while still
repairing older unlinked transfer legs.

Notes: tooling/docs only — no product behavior change. The replay script and
housing notes remain gitignored personal data; tracked pieces are the
orchestrator, package scripts, and `AGENTS.md`.
