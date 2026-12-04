# AGENTS.md

## Commands

- `yarn test` - run the full test suite (turbo; depends on `^build`)
- `yarn build` - build the project
- `yarn lint` - run the lint task (currently a no-op echo in every package)
- `yarn typecheck` - typecheck every workspace
- `yarn dev` - run the development task (`next dev` on port 3000)
- `yarn e2e` - frees the e2e port (3100) via `e2e:clean`, then runs the Playwright suite
- `yarn e2e:clean` - stop any stale server on the e2e port (3100)
- `yarn e2e:headed` / `yarn e2e:ui` / `yarn e2e:install` - headed run / interactive UI / install browsers
- `yarn db:reset` - rebuild + wipe the dev database (`budget.db`)
- `yarn db:migrate` - rebuild + apply pending migrations to the dev database
- `yarn db:import` - import `./backup.y4backup` via `apps/web/scripts/do-import.ts` (tsx)
- `yarn db:import:latest` - find the newest `.y4backup` (`.ynab4-source`, `YNAB4_PACKAGE_DIR`, `YNAB4_BACKUP`, or `--source`), safety-back up `budget.db`, copy it to `backup.y4backup`, and import; add `--dry-run`, `--replay`, or `--replay-apply`
- `yarn db:replay-housing` / `:check` / `:apply` - preflight/dry-run, full drift report, or apply the Nov-2026 housing restructure to this machine's `budget.db` (idempotent; the script is git-ignored personal data, see `docs/housing-restructure-2026-11.md`)
- `yarn workspace @ynab/web test replay-housing` - run the tracked replay source guard plus the git-ignored behavioural replay tests (needs the personal script and `budget.db`)
- `yarn db:generate` - regenerate Drizzle migrations from the schema
- `yarn coverage` - coverage reports (per-workspace thresholds enforced)
- `yarn check:artifacts` - fail if any `.db`/`y4backup`/CSV artifact is git-tracked

## Code Map

- `apps/web` - Next.js host: routes + REST handlers + shell (thin glue, no domain logic). Edit: `src/app/api/<name>/route.ts` for endpoints, `src/components/api/` for the typed client, `src/components/BudgetAppShell.tsx` for shell wiring.
- `packages/logic` - pure domain rules, no I/O. Edit: `budget-engine.ts` (budget math), `transfers.ts`/`split.ts`/`reconcile.ts`/`recurring.ts`, `reports.ts`/`sankey/` (reports), `search.ts`/`searchQuery.ts`, `duplicates.ts`/`merge.ts`, `rename-rules.ts`/`rename-suggest.ts`, `csv-import.ts`.
- `packages/server` - SQLite persistence, migrations, import/export, snapshots, LLM client. Edit: `queries/<entity>.ts` (`transactions/` is split per operation) for DB behavior, `schema.ts` + `migrations/` for tables, `import-ynab4/` (`import-ynab4.ts` is only a re-export) for YNAB4 import.
- `packages/ui` - all React views, modals, and client state. Edit: `*View.tsx` for screens (wired in `BudgetApp.tsx` + `Sidebar.tsx`/`navVisibility.ts`), `transactions/` for register, `spending/` for charts, `modals/` for dialogs.
- `packages/theme` - design tokens + themes (`./styles.css` export). Edit: `src/themes.ts` for theme meta, `src/index.css` for tokens, `src/primitives.tsx`/`blocks.tsx` for shared pieces.

## Conventions

- Use ESM `import` and `export` syntax.
- Name test files `*.test.ts` (logic/server) or `*.test.tsx` (components); both match the Vitest includes.
- Never `console.log` in code under test: every Vitest config throws on any console output.
- Never commit `budget.db*`, `*.y4backup`, `import.csv`, or `snapshots/*.json` (git-ignored; see `yarn check:artifacts`).

## Gotchas

- E2E runs a production server (`next start`) on port 3100 against `budget.test.db` — build first, and always run via root `yarn e2e` so a stale server can't poison the run.
- Agent sessions need `--sandbox-network enabled` (or `--disable-sandbox`) at launch to run `yarn e2e` — the default network sandbox denies `listen()`, so `next start` fails with `EPERM` on port 3100. Even with networking, the sandboxed Chromium headless shell can SIGSEGV at `browserType.launch` (all browser specs fail identically, API-contract specs pass) — that is an environment block, not a regression; confirm `yarn e2e` in a normal terminal.
- `/api/reset` returns 403 unless `RESET_ENABLED=true`.
- `DATABASE_URL` overrides the DB path; unit tests use `:memory:`.
- YNAB4 import wipes the budget: `yarn db:import:latest` refuses while port 3000 is listening, makes a safety copy of `budget.db`, and preserves the old `backup.y4backup` before importing.
- The housing replay is non-destructive and refuses `DELETE`/`DROP`/`TRUNCATE`; `apps/web/tests/replay-housing-restructure-guard.test.ts` pins that. The fuller behavioural suite is gitignored personal data (`apps/web/tests/replay-housing-restructure.personal.test.ts`).
- Optional AI rename suggestions need both `LLM_API_KEY` and `LLM_MODEL` (see `apps/web/.env.example`).
- Server tests need a `better-sqlite3` binding built for the active Node version (`.nvmrc`); after switching Node, run `npm rebuild better-sqlite3` or the `@ynab/server` suite fails with `Module did not self-register`.
