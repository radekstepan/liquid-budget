import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import path from "path";
import { fileURLToPath } from "url";
import {
  createSplitWithChildren,
  createTransaction,
  createTransfer,
  mergeTransactions,
  TransactionError,
} from "../src/queries/transactions.js";
import * as schema from "../src/schema.js";

describe("mergeTransactions", () => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const MIGRATIONS_FOLDER = path.resolve(__dirname, "../src/migrations");

  function openMigratedDb() {
    const raw = new Database(":memory:");
    raw.pragma("foreign_keys = ON");
    const db = drizzle(raw, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    return db;
  }

  async function seedTestData(db: ReturnType<typeof openMigratedDb>) {
    const [account] = await db
      .insert(schema.accounts)
      .values({
        name: "Checking",
        kind: "liquid",
        groupLabel: "Budget Accounts",
        balance: 0,
        onBudget: true,
        sort: 0,
      })
      .returning();

    const [savings] = await db
      .insert(schema.accounts)
      .values({
        name: "Savings",
        kind: "liquid",
        groupLabel: "Budget Accounts",
        balance: 0,
        onBudget: true,
        sort: 1,
      })
      .returning();

    const [group] = await db
      .insert(schema.categoryGroups)
      .values({ name: "Everyday Expenses", sort: 0 })
      .returning();

    const [groceries] = await db
      .insert(schema.categories)
      .values({ name: "Groceries", groupId: group!.id, sort: 0 })
      .returning();

    return { accountId: account!.id, savingsId: savings!.id, groceriesId: groceries!.id };
  }

  async function balanceOf(db: ReturnType<typeof openMigratedDb>, accountId: number) {
    const [row] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, accountId));
    return row?.balance ?? null;
  }

  /** Mark a row as a freshly imported (CSV-style) transaction: uncleared + needs review. */
  async function markImported(db: ReturnType<typeof openMigratedDb>, id: number) {
    await db
      .update(schema.transactions)
      .set({ status: "u", needsReview: true })
      .where(eq(schema.transactions.id, id));
  }

  /** Seed a reconciliation round the way the reconcile flow would, returning its id. */
  async function seedReconciliation(db: ReturnType<typeof openMigratedDb>, accountId: number) {
    const [rec] = await db
      .insert(schema.reconciliations)
      .values({
        accountId,
        reconciledAt: "2026-12-22",
        statementDate: "2026-12-22",
        statementBalance: 0,
      })
      .returning();
    return rec!.id;
  }

  it("merges a manual + imported duplicate with imported data winning", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);

    const manual = await createTransaction(db, {
      accountId,
      categoryId: groceriesId,
      date: "2026-08-02",
      payee: "Whole Foods",
      memo: "weekly shop",
      amount: -4999,
      status: "c",
      flagColor: "red",
    });
    const imported = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "WHOLE FOODS #24",
      amount: -5000,
      status: "c",
    });
    await markImported(db, imported.id);
    expect(await balanceOf(db, accountId)).toBe(-9999);

    const { merged, deletedId } = await mergeTransactions(db, [manual.id, imported.id]);

    // The imported row survives; the manual duplicate is deleted.
    expect(merged.id).toBe(imported.id);
    expect(deletedId).toBe(manual.id);

    // YNAB4 `match()`: merged date comes from the user-entered row and
    // cleared status is max(bank, user) — max(c,u) is c.
    expect(merged.date).toBe("2026-08-02");
    expect(merged.amount).toBe(-5000);
    expect(merged.payee).toBe("WHOLE FOODS #24");
    expect(merged.status).toBe("c");
    expect(merged.needsReview).toBe(true);
    // ...while manual curation fills gaps the import left empty.
    expect(merged.categoryId).toBe(groceriesId);
    expect(merged.memo).toBe("weekly shop");
    expect(merged.flagColor).toBe("red");

    const remaining = await db.select().from(schema.transactions);
    expect(remaining).toHaveLength(1);
    expect(await balanceOf(db, accountId)).toBe(-5000);
  });

  it("prefers the imported row even when it has the lower id (order-independent)", async () => {
    const db = openMigratedDb();
    const { accountId } = await seedTestData(db);

    const imported = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "WHOLE FOODS #24",
      amount: -5000,
      status: "c",
    });
    await markImported(db, imported.id);
    const manual = await createTransaction(db, {
      accountId,
      date: "2026-08-02",
      payee: "Whole Foods",
      amount: -5000,
      status: "c",
    });

    const { merged, deletedId } = await mergeTransactions(db, [manual.id, imported.id]);
    expect(merged.id).toBe(imported.id);
    expect(deletedId).toBe(manual.id);
    expect(await balanceOf(db, accountId)).toBe(-5000);
  });

  it("merges two manual rows with the lower id surviving", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);

    const first = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "Cafe",
      amount: -300,
      status: "c",
    });
    const second = await createTransaction(db, {
      accountId,
      categoryId: groceriesId,
      date: "2026-08-02",
      payee: "Cafe Nero",
      memo: "latte",
      amount: -350,
      status: "c",
    });

    const { merged, deletedId } = await mergeTransactions(db, [second.id, first.id]);
    expect(merged.id).toBe(first.id);
    expect(deletedId).toBe(second.id);
    expect(merged.payee).toBe("Cafe");
    expect(merged.amount).toBe(-300);
    expect(merged.categoryId).toBe(groceriesId);
    expect(merged.memo).toBe("latte");
    expect(await balanceOf(db, accountId)).toBe(-300);
  });

  it("merges two transfers and keeps both account balances correct", async () => {
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);

    const first = await createTransfer(
      db,
      {
        accountId,
        date: "2026-08-01",
        payee: "",
        amount: -10000,
        status: "c",
      },
      savingsId
    );
    const second = await createTransfer(
      db,
      {
        accountId,
        date: "2026-08-01",
        payee: "",
        amount: -10000,
        status: "c",
      },
      savingsId
    );
    expect(await balanceOf(db, accountId)).toBe(-20000);
    expect(await balanceOf(db, savingsId)).toBe(20000);

    const { merged } = await mergeTransactions(db, [first.id, second.id]);
    expect(merged.transferAccountId).toBe(savingsId);
    expect(await balanceOf(db, accountId)).toBe(-10000);
    expect(await balanceOf(db, savingsId)).toBe(10000);
  });

  it("rejects anything but exactly two distinct ids", async () => {
    const db = openMigratedDb();
    const { accountId } = await seedTestData(db);
    const one = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "A",
      amount: -100,
    });
    const two = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "B",
      amount: -100,
    });

    await expect(mergeTransactions(db, [one.id])).rejects.toThrow(TransactionError);
    await expect(mergeTransactions(db, [one.id, two.id, one.id])).rejects.toThrow(TransactionError);
    await expect(mergeTransactions(db, [one.id, one.id])).rejects.toThrow(TransactionError);
  });

  it("returns 404 when either transaction is missing", async () => {
    const db = openMigratedDb();
    const { accountId } = await seedTestData(db);
    const one = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "A",
      amount: -100,
    });

    const err = await mergeTransactions(db, [one.id, 9999]).catch((e) => e);
    expect(err).toBeInstanceOf(TransactionError);
    expect(err.status).toBe(404);
  });

  it("keeps reconciled legs when merging a reconciled transfer with its uncleared import duplicate", async () => {
    // The EQ→Amex payment: the transfer is reconciled on both legs and
    // the Amex-side import arrives uncleared + needs-review.
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);
    const transfer = await createTransfer(
      db,
      {
        accountId,
        date: "2026-12-21",
        payee: "Transfer : Savings",
        amount: -319173,
        status: "c",
      },
      savingsId
    );
    const srcRound = await seedReconciliation(db, accountId);
    const destRound = await seedReconciliation(db, savingsId);
    await db
      .update(schema.transactions)
      .set({
        status: "r",
        reconciledAt: "2026-12-22",
        reconciliationId: srcRound,
        transferStatus: "r",
        transferReconciledAt: "2026-12-22",
        transferReconciliationId: destRound,
        entityId: "imported-transfer",
      })
      .where(eq(schema.transactions.id, transfer.id));
    const imported = await createTransaction(db, {
      accountId: savingsId,
      date: "2026-12-22",
      payee: "PAYMENT RECEIVED - THANK YOU",
      amount: 319173,
      status: "c",
    });
    await markImported(db, imported.id);

    const { merged, deletedId } = await mergeTransactions(db, [transfer.id, imported.id]);

    // Both rows are imported, so the lower id (the transfer) survives.
    expect(merged.id).toBe(transfer.id);
    expect(deletedId).toBe(imported.id);
    // Both reconciled legs — and their round stamps — survive untouched.
    expect(merged).toMatchObject({
      accountId,
      transferAccountId: savingsId,
      amount: -319173,
      status: "r",
      transferStatus: "r",
      reconciledAt: "2026-12-22",
      reconciliationId: srcRound,
      transferReconciledAt: "2026-12-22",
      transferReconciliationId: destRound,
    });
    // Exactly one transfer effect remains on each account.
    expect(await balanceOf(db, accountId)).toBe(-319173);
    expect(await balanceOf(db, savingsId)).toBe(319173);
  });

  it("carries reconciled status from the deleted manual row onto the surviving import", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);
    const manual = await createTransaction(db, {
      accountId,
      categoryId: groceriesId,
      date: "2026-08-02",
      payee: "Whole Foods",
      amount: -5000,
      status: "c",
    });
    const round = await seedReconciliation(db, accountId);
    await db
      .update(schema.transactions)
      .set({ status: "r", reconciledAt: "2026-08-31", reconciliationId: round })
      .where(eq(schema.transactions.id, manual.id));
    const imported = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "WHOLE FOODS #24",
      amount: -5000,
      status: "c",
    });
    await markImported(db, imported.id);

    const { merged, deletedId } = await mergeTransactions(db, [manual.id, imported.id]);

    expect(merged.id).toBe(imported.id);
    expect(deletedId).toBe(manual.id);
    expect(merged).toMatchObject({
      status: "r",
      reconciledAt: "2026-08-31",
      reconciliationId: round,
    });
    expect(await balanceOf(db, accountId)).toBe(-5000);
  });

  it("clears reconcile stamps when the preview downgrades a reconciled survivor", async () => {
    const db = openMigratedDb();
    const { accountId } = await seedTestData(db);
    const manual = await createTransaction(db, {
      accountId,
      date: "2026-08-02",
      payee: "Whole Foods",
      amount: -5000,
      status: "c",
    });
    const round = await seedReconciliation(db, accountId);
    await db
      .update(schema.transactions)
      .set({ status: "r", reconciledAt: "2026-08-31", reconciliationId: round })
      .where(eq(schema.transactions.id, manual.id));
    const other = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "WHOLE FOODS #24",
      amount: -5000,
      status: "c",
    });

    // Neither row is imported, so the lower id (the reconciled manual
    // row) survives; the explicit status override unreconciles it.
    const { merged } = await mergeTransactions(db, [manual.id, other.id], { status: "c" });
    expect(merged.id).toBe(manual.id);
    expect(merged).toMatchObject({ status: "c", reconciledAt: null, reconciliationId: null });
  });

  it("rejects merges that move a reconciled row off its reconciled account", async () => {
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);
    const reconciled = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "A",
      amount: -100,
      status: "c",
    });
    const round = await seedReconciliation(db, accountId);
    await db
      .update(schema.transactions)
      .set({ status: "r", reconciledAt: "2026-08-31", reconciliationId: round })
      .where(eq(schema.transactions.id, reconciled.id));
    const imported = await createTransaction(db, {
      accountId: savingsId,
      date: "2026-08-01",
      payee: "B",
      amount: -100,
      status: "c",
    });
    await markImported(db, imported.id);

    // The survivor lives in Savings while the "r" belongs to Checking:
    // carrying it over would strand another account's round stamps.
    const err = await mergeTransactions(db, [reconciled.id, imported.id]).catch((e) => e);
    expect(err).toBeInstanceOf(TransactionError);
    expect(err.status).toBe(422);
    expect(err.message).toMatch(/leaves its reconciled account/);

    // Same when an explicit account override moves the reconciled survivor.
    const same = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "C",
      amount: -100,
      status: "c",
    });
    const err2 = await mergeTransactions(db, [reconciled.id, same.id], {
      accountId: savingsId,
    }).catch((e) => e);
    expect(err2).toBeInstanceOf(TransactionError);
    expect(err2.status).toBe(422);
    expect(err2.message).toMatch(/leaves its reconciled account/);
  });

  it("rejects merges that silently drop a reconciled transfer leg", async () => {
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);
    const transfer = await createTransfer(
      db,
      {
        accountId,
        date: "2026-08-01",
        payee: "Transfer : Savings",
        amount: -100,
        status: "c",
      },
      savingsId
    );
    const destRound = await seedReconciliation(db, savingsId);
    await db
      .update(schema.transactions)
      .set({
        transferStatus: "r",
        transferReconciledAt: "2026-08-31",
        transferReconciliationId: destRound,
      })
      .where(eq(schema.transactions.id, transfer.id));
    const other = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "B",
      amount: -100,
      status: "c",
    });

    // Dropping the transfer leg would destroy the dest account's
    // reconciliation without an explicit leg-status override.
    const err = await mergeTransactions(db, [transfer.id, other.id], {
      transferAccountId: null,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(TransactionError);
    expect(err.status).toBe(422);
    expect(err.message).toMatch(/transfer leg/);
  });

  it("applies user overrides to the merged fields", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);

    const manual = await createTransaction(db, {
      accountId,
      categoryId: groceriesId,
      date: "2026-08-02",
      payee: "Whole Foods",
      memo: "weekly shop",
      amount: -4999,
      status: "c",
    });
    const imported = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "WHOLE FOODS #24",
      amount: -5000,
      status: "c",
    });
    await markImported(db, imported.id);

    const { merged, deletedId } = await mergeTransactions(db, [manual.id, imported.id], {
      date: "2026-08-03",
      payee: "Whole Foods Market",
      memo: "edited memo",
      amount: -5100,
      status: "c",
      flagColor: "green",
    });

    // The survivor is still the imported row; only the edited fields change.
    expect(merged.id).toBe(imported.id);
    expect(deletedId).toBe(manual.id);
    expect(merged.date).toBe("2026-08-03");
    expect(merged.payee).toBe("Whole Foods Market");
    expect(merged.memo).toBe("edited memo");
    expect(merged.amount).toBe(-5100);
    expect(merged.status).toBe("c");
    expect(merged.flagColor).toBe("green");
    // Untouched resolution survives.
    expect(merged.categoryId).toBe(groceriesId);
    expect(merged.needsReview).toBe(true);

    const remaining = await db.select().from(schema.transactions);
    expect(remaining).toHaveLength(1);
    expect(await balanceOf(db, accountId)).toBe(-5100);
  });

  it("moves the merged row to another account and rebalances both", async () => {
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);

    const first = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "Cafe",
      amount: -300,
      status: "c",
    });
    const second = await createTransaction(db, {
      accountId,
      date: "2026-08-02",
      payee: "Cafe Nero",
      amount: -350,
      status: "c",
    });

    const { merged } = await mergeTransactions(db, [first.id, second.id], {
      accountId: savingsId,
    });
    expect(merged.id).toBe(first.id);
    expect(merged.accountId).toBe(savingsId);
    expect(await balanceOf(db, accountId)).toBe(0);
    expect(await balanceOf(db, savingsId)).toBe(-300);
  });

  it("recomputes income from category and amount overrides", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);

    const first = await createTransaction(db, {
      accountId,
      categoryId: groceriesId,
      date: "2026-08-01",
      payee: "Refund A",
      amount: -5000,
      status: "c",
    });
    const second = await createTransaction(db, {
      accountId,
      date: "2026-08-02",
      payee: "Refund B",
      amount: -5000,
      status: "c",
    });

    const { merged } = await mergeTransactions(db, [first.id, second.id], {
      categoryId: null,
      amount: 5000,
      incomeMonth: "2026-09",
    });
    expect(merged.categoryId).toBeNull();
    expect(merged.amount).toBe(5000);
    expect(merged.isIncome).toBe(true);
    expect(merged.incomeMonth).toBe("2026-09");
    expect(await balanceOf(db, accountId)).toBe(5000);
  });

  it("rejects bad overrides without touching the DB", async () => {
    const db = openMigratedDb();
    const { accountId } = await seedTestData(db);
    const one = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "A",
      amount: -100,
    });
    const two = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "B",
      amount: -100,
    });
    const countBefore = (await db.select().from(schema.transactions)).length;

    const bad: { patch: Parameters<typeof mergeTransactions>[2]; match: RegExp }[] = [
      { patch: { accountId: 9999 }, match: /account 9999 not found/i },
      { patch: { transferAccountId: 9999 }, match: /account 9999 not found/i },
      { patch: { categoryId: 9999 }, match: /category 9999 not found/i },
      { patch: { date: "not-a-date" }, match: /invalid calendar date/i },
      { patch: { amount: 0 }, match: /cannot be zero/i },
      { patch: { status: "r" }, match: /only the reconcile flow/i },
      { patch: { transferAccountId: accountId, accountId }, match: /same|source/i },
    ];
    for (const { patch, match } of bad) {
      await expect(mergeTransactions(db, [one.id, two.id], patch)).rejects.toThrow(match);
    }

    expect((await db.select().from(schema.transactions)).length).toBe(countBefore);
    expect(await balanceOf(db, accountId)).toBe(-200);
  });

  it("blocks moving the merged row onto a closed account", async () => {
    const db = openMigratedDb();
    const { accountId, savingsId } = await seedTestData(db);
    const one = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "A",
      amount: -100,
    });
    const two = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "B",
      amount: -100,
    });
    await db
      .update(schema.accounts)
      .set({ archived: true })
      .where(eq(schema.accounts.id, savingsId));

    const err = await mergeTransactions(db, [one.id, two.id], {
      accountId: savingsId,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(TransactionError);
    expect(err.status).toBe(422);
    expect((await db.select().from(schema.transactions)).length).toBe(2);
  });

  it("refuses to merge split parents and split children", async () => {
    const db = openMigratedDb();
    const { accountId, groceriesId } = await seedTestData(db);
    const split = await createSplitWithChildren(
      db,
      { accountId, date: "2026-08-01", payee: "Costco", memo: "", amount: -10000 },
      [
        { categoryId: groceriesId, amount: -6000 },
        { categoryId: groceriesId, amount: -4000 },
      ]
    );
    const plain = await createTransaction(db, {
      accountId,
      date: "2026-08-01",
      payee: "Cafe",
      amount: -300,
    });

    await expect(mergeTransactions(db, [split.parent.id, plain.id])).rejects.toThrow(
      /split/i
    );
    await expect(
      mergeTransactions(db, [split.children[0]!.id, plain.id])
    ).rejects.toThrow(/split/i);
  });
});
