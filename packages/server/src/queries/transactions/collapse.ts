import { eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../../client.js";
import { transactions } from "../../schema.js";
import { withTransaction } from "../../transaction.js";

/**
 * Collapse split transactions that have exactly one child into a regular
 * transaction (or regular transfer) on the parent row.
 *
 * A one-leg split is invalid in the app (`assertSplitsBalanced` requires
 * two or more children) and opens in the Edit modal showing that error.
 * Balance math is unchanged: the parent already carries the child's amount
 * but is excluded from balances, while the child is the balance-bearing
 * row. Copying the child's fields onto the parent and deleting the child
 * keeps every account balance intact.
 *
 * Returns the number of collapsed splits.
 */
export async function collapseSingleChildSplits(db: Database): Promise<number> {
  return withTransaction(db, async () => {
    const singleParents = await db.all<{ id: number }>(sql`
      SELECT parent_id AS id
      FROM transactions
      WHERE parent_id IS NOT NULL
      GROUP BY parent_id
      HAVING COUNT(*) = 1
    `);
    if (singleParents.length === 0) return 0;

    const parentIds = singleParents.map((row) => Number(row.id));
    const parents = await db
      .select()
      .from(transactions)
      .where(inArray(transactions.id, parentIds));
    const children = await db
      .select()
      .from(transactions)
      .where(inArray(transactions.parentId, parentIds));

    const parentById = new Map(parents.map((p) => [p.id, p]));
    let collapsed = 0;

    for (const child of children) {
      const parent = child.parentId != null ? parentById.get(child.parentId) : undefined;
      if (!parent || parent.parentId != null) continue;

      await db
        .update(transactions)
        .set({
          categoryId: child.categoryId,
          // Parent date/account stay put; the child only carried split detail.
          payee: child.payee,
          payeeId: child.payeeId,
          memo: child.memo !== "" ? child.memo : parent.memo,
          amount: child.amount,
          status: child.status,
          checkNumber: child.checkNumber ?? parent.checkNumber,
          fitid: child.fitid ?? parent.fitid,
          ynabId: child.ynabId ?? parent.ynabId,
          importedPayee: child.importedPayee ?? parent.importedPayee,
          source: child.source ?? parent.source,
          flagColor: child.flagColor ?? parent.flagColor,
          needsReview: child.needsReview,
          parentId: null,
          transferEntityId: child.transferEntityId,
          transferAccountId: child.transferAccountId,
          transferStatus:
            child.transferAccountId != null
              ? child.transferStatus
              : parent.transferStatus,
          transferMemo: child.transferMemo,
          transferCheckNumber: child.transferCheckNumber,
          transferFitid: child.transferFitid,
          transferYnabId: child.transferYnabId,
          transferImportedPayee: child.transferImportedPayee,
          transferSource: child.transferSource,
          isIncome: child.isIncome,
          incomeMonth: child.incomeMonth,
          incomeCategoryRaw: child.incomeCategoryRaw,
          reconciledAt: child.reconciledAt,
          reconciliationId: child.reconciliationId,
          transferReconciledAt: child.transferReconciledAt,
          transferReconciliationId: child.transferReconciliationId,
        })
        .where(eq(transactions.id, parent.id));
      await db
        .delete(transactions)
        .where(eq(transactions.id, child.id));
      collapsed++;
    }

    return collapsed;
  });
}
