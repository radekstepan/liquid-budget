import { and, desc, eq, or, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import { withTransaction } from "../transaction.js";
import { accounts, categories, reconciliations, transactions } from "../schema.js";
import { assertValidISODate, TransactionError } from "./transactions.js";
import {
  RECONCILE_ADJUSTMENT_MEMO,
  RECONCILE_ADJUSTMENT_PAYEE,
  TRANSACTION_DUPLICATE_FLAG,
  todayISO,
  type ReconcileState,
} from "@ynab/logic";

/**
 * Sentinel payee/memo used on the auto-generated adjustment row that
 * `reconcileAccount` creates when the user's statement balance does
 * not match the working balance. Defined in `@ynab/logic` and
 * re-exported here so the server and the client's optimistic
 * reconcile preview share one source of truth.
 */
export { RECONCILE_ADJUSTMENT_MEMO, RECONCILE_ADJUSTMENT_PAYEE };

export type { ReconcileState };

export type ReconcileInput = {
  accountId: number;
  statementBalance: number;
  statementDate?: string;
  /**
   * Required when `statementBalance !== workingBalance`. The
   * adjustment transaction is posted against this category.
   */
  adjustmentCategoryId?: number | null;
  /**
   * Working balance computed by the client when the reconcile modal was open.
   * If provided and it does not match authoritative working balance, the
   * server returns an explicit concurrency/staleness notice.
   */
  expectedWorkingBalance?: number | null;
};

export type ReconcileResult = {
  /** How many Cleared rows were flipped to Reconciled. */
  reconciledCount: number;
  /** ID of the auto-created balancing transaction, or null if not needed. */
  adjustmentTransactionId: number | null;
  /**
   * Working balance minus statement balance AFTER the operation.
   * Always exactly 0 on success.
   */
  finalDiff: number;
  /** Echoed back for the API layer to update the UI. */
  lastReconciledAt: string;
};

/**
 * Compute the working balance and counts for a single account bounded
 * by the statement date. Used by the UI to render the Reconcile modal's
 * read-only summary. With `{ assumeAllCleared: true }` (the app flow) every
 * row up to the statement date counts as cleared; the default keeps the
 * legacy cleared+reconciled-only comparator for parity callers.
 */
export async function getReconcileState(
  db: Database,
  accountId: number,
  statementDate: string = todayISO(),
  options: { assumeAllCleared?: boolean } = {}
): Promise<ReconcileState> {
  assertValidISODate(statementDate, "statementDate");
  const assumeAllCleared = options.assumeAllCleared === true;
  const [acct] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  if (!acct) {
    throw new TransactionError(`Account ${accountId} not found`, 404);
  }

  // YNAB4 divergence: YNAB4 keeps independent `cleared` per transfer side
  // (each side reconciles against its own statement). Our single row stores
  // both sides (`status` = source, `transferStatus` = dest). The
  // `coalesce(transfer_status, status, 'c')` fallback below attributes legacy
  // NULL legs (pre-migration 0020, see also migration 0025 split-leg repair)
  // to the source status so old rows stay counted; it is mirrored in
  // `computeReconcileState` in `packages/logic/src/reconcile.ts`.
  const [agg] = await db
    .select({
      unclearedSum: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'u' and date <= ${statementDate} then (case when account_id = ${accountId} then amount else -amount end) else 0 end), 0)`,
      unclearedCount: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'u' and date <= ${statementDate} then 1 else 0 end), 0)`,
      clearedSum: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'c' and date <= ${statementDate} then (case when account_id = ${accountId} then amount else -amount end) else 0 end), 0)`,
      clearedCount: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'c' and date <= ${statementDate} then 1 else 0 end), 0)`,
      reconciledSum: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'r' and date <= ${statementDate} then (case when account_id = ${accountId} then amount else -amount end) else 0 end), 0)`,
      reconciledCount: sql<number>`coalesce(sum(case when (case when account_id = ${accountId} then status else coalesce(transfer_status, status, 'c') end) = 'r' and date <= ${statementDate} then 1 else 0 end), 0)`,
    })
    .from(transactions)
    .where(
      and(
        or(
          eq(transactions.accountId, accountId),
          eq(transactions.transferAccountId, accountId)
        ),
        sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
      )
    );

  const unclearedTotal = Number(agg?.unclearedSum ?? 0);
  const unclearedCount = Number(agg?.unclearedCount ?? 0);
  const clearedSum = Number(agg?.clearedSum ?? 0);
  const reconciledSum = Number(agg?.reconciledSum ?? 0);
  // App reconcile assumes all rows up to the statement date are cleared:
  // uncleared amounts fold into the comparator/count. The legacy cleared-only
  // comparator is kept for parity callers (options.assumeAllCleared !== true).
  const workingBalance = assumeAllCleared
    ? clearedSum + reconciledSum + unclearedTotal
    : clearedSum + reconciledSum;

  return {
    accountId,
    accountName: acct.name,
    workingBalance,
    unclearedTotal: assumeAllCleared ? 0 : unclearedTotal,
    unclearedCount: assumeAllCleared ? 0 : unclearedCount,
    clearedCount: Number(agg?.clearedCount ?? 0) + (assumeAllCleared ? unclearedCount : 0),
    reconciledCount: Number(agg?.reconciledCount ?? 0),
    lastReconciledAt: acct.lastReconciledAt ?? null,
    lastReconciledBalance:
      acct.lastReconciledBalance != null ? Number(acct.lastReconciledBalance) : null,
  };
}

/**
 * Reconcile an account against a bank statement. Reconcile assumes every
 * transaction is cleared, so uncleared rows count toward the working balance
 * and are reconciled along with cleared rows. Steps:
 *
 *   1. Compute the working balance (all non-parent rows up to statementDate).
 *   2. Diff = workingBalance − statementBalance.
 *   3. If diff ≠ 0, validate adjustmentCategoryId.
 *   4. Create a record in `reconciliations` tracking round metadata.
 *   5. If diff ≠ 0, post a balancing transaction with `amount = -diff`, `status = 'r'`,
 *      `reconciliation_id = roundId`, and the user-chosen category.
 *   6. Flip every `"c"` or `"u"` row in the account with date <= statementDate to `"r"`
 *      and stamp `reconciledAt` + `reconciliationId`.
 *   7. Stamp `lastReconciledAt` / `lastReconciledBalance` on the account.
 */
export async function reconcileAccount(
  db: Database,
  input: ReconcileInput
): Promise<ReconcileResult> {
  const statementDate = input.statementDate ?? todayISO();
  const today = todayISO();

  return withTransaction(db, async () => {
    const state = await getReconcileState(db, input.accountId, statementDate, {
      assumeAllCleared: true,
    });
    const diff = state.workingBalance - input.statementBalance;

    if (
      input.expectedWorkingBalance !== undefined &&
      input.expectedWorkingBalance !== null &&
      input.expectedWorkingBalance !== state.workingBalance
    ) {
      throw new TransactionError(
        `Account balance changed since the reconcile modal was opened (expected working balance ${input.expectedWorkingBalance}, actual is ${state.workingBalance}). Please review the updated difference.`,
        422
      );
    }
    // No-op replay short-circuit: `clearedCount === 0` implies both flip
    // targets below are empty, and `withTransaction` serializes concurrent
    // submits on the connection mutex, so a replayed submit always observes
    // the first one's flips. Returning the existing stamps (no new row)
    // keeps unreconcile paired 1:1 with real rounds. First-time reconciles
    // (no previous round) keep their row and stamps exactly as before.
    if (diff === 0 && state.clearedCount === 0 && state.lastReconciledAt != null) {
      return {
        reconciledCount: 0,
        adjustmentTransactionId: null,
        finalDiff: 0,
        lastReconciledAt: state.lastReconciledAt,
      };
    }
    if (diff !== 0) {
      if (input.adjustmentCategoryId == null) {
        throw new TransactionError(
          "Statement balance does not match the working balance; provide an adjustment category to absorb the difference.",
          422
        );
      }
      const [cat] = await db
        .select()
        .from(categories)
        .where(eq(categories.id, input.adjustmentCategoryId));
      if (!cat) {
        throw new TransactionError("Invalid adjustment category", 422);
      }
    }

    const [rec] = await db
      .insert(reconciliations)
      .values({
        accountId: input.accountId,
        reconciledAt: today,
        statementDate,
        statementBalance: input.statementBalance,
      })
      .returning();

    let adjustmentTransactionId: number | null = null;
    if (diff !== 0) {
      adjustmentTransactionId = await postAdjustment(
        db,
        input.accountId,
        -diff,
        input.adjustmentCategoryId!,
        statementDate,
        rec!.id
      );
      await db
        .update(reconciliations)
        .set({ adjustmentTransactionId })
        .where(eq(reconciliations.id, rec!.id));
    }

    // Reconcile assumes all transactions are cleared: flip both Cleared and
    // Uncleared source rows dated on or before statementDate to Reconciled.
    // Exclude split parents so only balance-contributing child transactions are counted and flipped.
    const flipSource = await db
      .update(transactions)
      .set({ status: "r", reconciledAt: today, reconciliationId: rec!.id, needsReview: false })
      .where(
        and(
          eq(transactions.accountId, input.accountId),
          sql`${transactions.status} IN ('c', 'u')`,
          sql`${transactions.date} <= ${statementDate}`,
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
        )
      )
      .returning({ id: transactions.id });

    // Flip Cleared or Uncleared destination (inbound transfer) rows in the
    // account dated on or before statementDate to Reconciled.
    const flipDest = await db
      .update(transactions)
      .set({
        transferStatus: "r",
        transferReconciledAt: today,
        transferReconciliationId: rec!.id,
        needsReview: false,
      })
      .where(
        and(
          eq(transactions.transferAccountId, input.accountId),
          or(
            sql`${transactions.transferStatus} IN ('c', 'u')`,
            and(
              sql`${transactions.transferStatus} IS NULL`,
              sql`${transactions.status} IN ('c', 'u')`
            )
          ),
          sql`${transactions.date} <= ${statementDate}`,
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
        )
      )
      .returning({ id: transactions.id });

    // Also flip split parents on this account to reconciled if all their children are reconciled
    await db
      .update(transactions)
      .set({ status: "r", reconciledAt: today, reconciliationId: rec!.id, needsReview: false })
      .where(
        and(
          eq(transactions.accountId, input.accountId),
          sql`${transactions.status} IN ('c', 'u')`,
          sql`${transactions.date} <= ${statementDate}`,
          sql`${transactions.id} IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`,
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL AND status != 'r')`
        )
      );

    // Reconciled rows are confirmed legitimate and must never keep the
    // internal duplicate marker. Manual user flags are left untouched.
    await db
      .update(transactions)
      .set({ flagColor: null })
      .where(
        and(
          eq(transactions.accountId, input.accountId),
          sql`${transactions.date} <= ${statementDate}`,
          eq(transactions.flagColor, TRANSACTION_DUPLICATE_FLAG)
        )
      );

    await db
      .update(accounts)
      .set({ lastReconciledAt: today, lastReconciledBalance: input.statementBalance })
      .where(eq(accounts.id, input.accountId));

    return {
      reconciledCount: flipSource.length + flipDest.length + (adjustmentTransactionId ? 1 : 0),
      adjustmentTransactionId,
      finalDiff: 0,
      lastReconciledAt: today,
    };
  });
}

async function postAdjustment(
  db: Database,
  accountId: number,
  amount: number,
  categoryId: number,
  date: string,
  reconciliationId: number
): Promise<number> {
  const today = todayISO();
  const [row] = await db
    .insert(transactions)
    .values({
      accountId,
      categoryId,
      date,
      payee: RECONCILE_ADJUSTMENT_PAYEE,
      memo: RECONCILE_ADJUSTMENT_MEMO,
      amount,
      status: "r",
      transferAccountId: null,
      parentId: null,
      isIncome: false,
      reconciledAt: today,
      reconciliationId,
    })
    .returning();

  await db
    .update(accounts)
    .set({ balance: sql`${accounts.balance} + ${Math.round(amount)}` })
    .where(eq(accounts.id, accountId));

  return row!.id;
}

/**
 * Reverse the most recent reconciliation round precisely using `reconciliation_id`.
 */
export async function unreconcileAccount(
  db: Database,
  accountId: number
): Promise<{ flipped: number; deletedAdjustmentId: number | null }> {
  return withTransaction(db, async () => {
    const [acct] = await db.select().from(accounts).where(eq(accounts.id, accountId));
    if (!acct) {
      throw new TransactionError(`Account ${accountId} not found`, 404);
    }
    if (!acct.lastReconciledAt) {
      throw new TransactionError("This account has never been reconciled", 404);
    }

    const [lastRec] = await db
      .select()
      .from(reconciliations)
      .where(eq(reconciliations.accountId, accountId))
      .orderBy(desc(reconciliations.id))
      .limit(1);

    if (!lastRec) {
      await db
        .update(accounts)
        .set({ lastReconciledAt: null, lastReconciledBalance: null })
        .where(eq(accounts.id, accountId));
      return { flipped: 0, deletedAdjustmentId: null };
    }

    const flippedSource = await db
      .update(transactions)
      .set({ status: "c", reconciledAt: null, reconciliationId: null })
      .where(
        and(
          eq(transactions.accountId, accountId),
          eq(transactions.status, "r"),
          eq(transactions.reconciliationId, lastRec.id),
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
        )
      )
      .returning({ id: transactions.id });

    const flippedDest = await db
      .update(transactions)
      .set({ transferStatus: "c", transferReconciledAt: null, transferReconciliationId: null })
      .where(
        and(
          eq(transactions.transferAccountId, accountId),
          eq(transactions.transferStatus, "r"),
          eq(transactions.transferReconciliationId, lastRec.id),
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
        )
      )
      .returning({ id: transactions.id });

    const flippedCount = flippedSource.length + flippedDest.length;

    // Also flip split parents back to cleared if any of their children are cleared
    await db
      .update(transactions)
      .set({ status: "c", reconciledAt: null, reconciliationId: null })
      .where(
        and(
          eq(transactions.accountId, accountId),
          eq(transactions.status, "r"),
          eq(transactions.reconciliationId, lastRec.id),
          sql`${transactions.id} IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL AND status = 'c')`
        )
      );

    let deletedAdjustmentId: number | null = null;
    if (lastRec.adjustmentTransactionId) {
      const [adjTxn] = await db
        .select({ id: transactions.id, amount: transactions.amount })
        .from(transactions)
        .where(eq(transactions.id, lastRec.adjustmentTransactionId));
      if (adjTxn) {
        await db
          .update(accounts)
          .set({ balance: sql`${accounts.balance} - ${Math.round(Number(adjTxn.amount))}` })
          .where(eq(accounts.id, accountId));
        await db.delete(transactions).where(eq(transactions.id, adjTxn.id));
        deletedAdjustmentId = adjTxn.id;
      } else {
        throw new TransactionError(
          `Adjustment transaction ${lastRec.adjustmentTransactionId} referenced by reconciliation ${lastRec.id} was not found`,
          409
        );
      }
    }

    await db.delete(reconciliations).where(eq(reconciliations.id, lastRec.id));

    const [prevRec] = await db
      .select()
      .from(reconciliations)
      .where(eq(reconciliations.accountId, accountId))
      .orderBy(desc(reconciliations.id))
      .limit(1);

    await db
      .update(accounts)
      .set({
        lastReconciledAt: prevRec?.reconciledAt ?? null,
        lastReconciledBalance: prevRec?.statementBalance ?? null,
      })
      .where(eq(accounts.id, accountId));

    return { flipped: flippedCount, deletedAdjustmentId };
  });
}
