import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import type { Db } from "../src/client.js";
import { importYnab4 } from "../src/import-ynab4.js";
import * as schema from "../src/schema.js";
import { verifyBalanceIntegrity } from "../src/queries/diagnostics.js";
import { collapseSingleChildSplits } from "../src/queries/transactions/collapse.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_FOLDER = path.resolve(__dirname, "../src/migrations");
const COLLAPSE_SQL = readFileSync(
  path.resolve(__dirname, "../src/migrations/0036_collapse_single_child_splits.sql"),
  "utf-8"
);

function openMigratedDb(): { db: Db; raw: Database.Database } {
  const raw = new Database(":memory:");
  raw.pragma("foreign_keys = ON");
  const db = drizzle(raw, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db: db as Db, raw };
}

function seedAccounts(raw: Database.Database) {
  raw.prepare(
    "INSERT INTO accounts (id, name, kind, group_label, balance, on_budget, sort) VALUES (1, 'Checking', 'liquid', 'Budget Accounts', -8908, 1, 0)"
  ).run();
  raw.prepare(
    "INSERT INTO accounts (id, name, kind, group_label, balance, on_budget, sort) VALUES (2, 'Parents', 'split', 'Budget Accounts', 8908, 1, 1)"
  ).run();
}

describe("single-child split collapse", () => {
  it("collapses a single-child transfer split into a regular transfer and preserves balances", async () => {
    const { db, raw } = openMigratedDb();
    seedAccounts(raw);
    raw
      .prepare(
        `INSERT INTO transactions
          (id, entity_id, account_id, date, payee, memo, amount, status, ynab_id, imported_payee, source, parent_id)
         VALUES (10, 'parent-entity', 1, '2025-08-14', 'Amazon', 'amazon', -8908, 'r', 'YNAB:-89.08:2025-08-14:1', 'amzn mktp', 'Imported', NULL)`
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions
          (id, entity_id, transfer_entity_id, account_id, date, payee, memo, amount, status, parent_id,
           transfer_account_id, transfer_status, transfer_memo)
         VALUES (11, 'child-entity', 'child-entity_T_0', 1, '2025-08-14', 'Transfer : Parents', 'Amazon', -8908, 'r', 10,
           2, 'c', 'Amazon')`
      )
      .run();

    expect(await collapseSingleChildSplits(db)).toBe(1);

    const rows = await db.select().from(schema.transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 10,
      parentId: null,
      accountId: 1,
      payee: "Transfer : Parents",
      memo: "Amazon",
      amount: -8908,
      status: "r",
      transferAccountId: 2,
      transferStatus: "c",
      transferEntityId: "child-entity_T_0",
      ynabId: "YNAB:-89.08:2025-08-14:1",
      importedPayee: "amzn mktp",
      source: "Imported",
    });
    expect(await verifyBalanceIntegrity(db)).toEqual([]);
  });

  it("collapses a single-child categorized split to a plain transaction", async () => {
    const { db, raw } = openMigratedDb();
    seedAccounts(raw);
    raw
      .prepare(
        "INSERT INTO category_groups (id, name, sort, is_credit_card_payments) VALUES (1, 'Everyday', 0, 0)"
      )
      .run();
    raw
      .prepare(
        "INSERT INTO categories (id, group_id, name, sort, carryover) VALUES (1, 1, 'Groceries', 0, 0)"
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, entity_id, account_id, date, payee, memo, amount, status, parent_id)
         VALUES (20, 'p', 1, '2014-10-02', 'Mate Factor', 'parent memo', -3150, 'u', NULL)`
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, entity_id, account_id, date, payee, memo, amount, status, category_id, parent_id)
         VALUES (21, 'c', 1, '2014-10-02', 'Mate Factor', 'child memo', -3150, 'u', 1, 20)`
      )
      .run();

    expect(await collapseSingleChildSplits(db)).toBe(1);

    const rows = await db.select().from(schema.transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 20,
      parentId: null,
      categoryId: 1,
      memo: "child memo",
      amount: -3150,
    });
  });

  it("migration SQL collapses single-child splits and leaves real splits alone", async () => {
    const { db, raw } = openMigratedDb();
    seedAccounts(raw);
    raw
      .prepare(
        "INSERT INTO category_groups (id, name, sort, is_credit_card_payments) VALUES (1, 'Everyday', 0, 0)"
      )
      .run();
    raw
      .prepare(
        "INSERT INTO categories (id, group_id, name, sort, carryover) VALUES (1, 1, 'Groceries', 0, 0), (2, 1, 'Household', 0, 1)"
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, account_id, date, payee, memo, amount, status, parent_id)
         VALUES (30, 1, '2026-01-01', 'One Leg', 'parent', -1000, 'c', NULL)`
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, account_id, date, payee, memo, amount, status, category_id, parent_id)
         VALUES (31, 1, '2026-01-01', 'One Leg', 'child', -1000, 'c', 1, 30)`
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, account_id, date, payee, memo, amount, status, parent_id)
         VALUES (40, 1, '2026-01-02', 'Real Split', 'split', -1000, 'c', NULL)`
      )
      .run();
    raw
      .prepare(
        `INSERT INTO transactions (id, account_id, date, payee, memo, amount, status, category_id, parent_id)
         VALUES (41, 1, '2026-01-02', 'Real Split', 'a', -600, 'c', 1, 40),
                (42, 1, '2026-01-02', 'Real Split', 'b', -400, 'c', 2, 40)`
      )
      .run();

    raw.exec(COLLAPSE_SQL);

    const rows = await db.select().from(schema.transactions);
    expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([30, 40, 41, 42]);
    expect(rows.find((r) => r.id === 30)).toMatchObject({
      parentId: null,
      categoryId: 1,
      memo: "child",
    });
    expect(rows.filter((r) => r.parentId === 40)).toHaveLength(2);
  });

  it("importer collapses a single-child split transfer into a regular transfer", async () => {
    const { db } = openMigratedDb();
    const result = await importYnab4(
      db,
      {
        accounts: [
          { entityId: "acc1", accountName: "Checking", accountType: "Checking", onBudget: true },
          { entityId: "acc2", accountName: "Parents", accountType: "Checking", onBudget: true },
        ],
        payees: [{ entityId: "p1", name: "Amazon", enabled: true }],
        masterCategories: [],
        transactions: [
          {
            entityId: "parent-tx",
            accountId: "acc1",
            date: "2025-08-14",
            amount: -89080,
            cleared: "Reconciled",
            payeeId: "p1",
            categoryId: "Category/__Split__",
            subTransactions: [
              {
                entityId: "child-tx",
                amount: -89080,
                memo: "Amazon",
                payeeId: "Payee/Transfer:acc2",
              },
            ],
          },
        ],
        monthlyBudgets: [],
        scheduledTransactions: [],
      },
      ""
    );

    const rows = await db.select().from(schema.transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityId: "parent-tx",
      parentId: null,
      payee: "Transfer : Parents",
      memo: "Amazon",
      amount: -8908,
      transferAccountId: 2,
    });
    expect(result.warnings.some((w) => w.includes("single-child split transaction"))).toBe(true);
  });
});
