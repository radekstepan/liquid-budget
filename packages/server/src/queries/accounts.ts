import { and, eq, isNotNull, or, sql } from "drizzle-orm";
import { todayISO, type AccountKind } from "@ynab/logic";
import type { Database } from "../client.js";
import { withTransaction } from "../transaction.js";
import { accounts, assignments, categories, categoryGroups, recurring, recurringSubTransactions, transactions } from "../schema.js";
import { assertValidAmount } from "./transactions.js";

export class AccountError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "AccountError";
  }
}

export type CreateAccountInput = {
  name: string;
  kind?: AccountKind | string;
  groupLabel?: string;
  balance?: number;
  onBudget?: boolean;
  archived?: boolean;
  notes?: string;
};

export type UpdateAccountInput = {
  name?: string;
  kind?: AccountKind;
  groupLabel?: string;
  onBudget?: boolean;
  sort?: number;
  archived?: boolean;
  notes?: string;
};

export async function createAccount(db: Database, input: CreateAccountInput) {
  const balance = input.balance != null ? assertValidAmount(input.balance, { allowZero: true }) : 0;
  const kind = String(input.kind ?? "liquid");
  const onBudget = input.onBudget !== undefined ? Boolean(input.onBudget) : kind !== "offbudget";

  if (kind === "offbudget" && onBudget === true) {
    throw new AccountError("Off-budget accounts cannot have onBudget set to true", 400);
  }
  if (kind !== "offbudget" && onBudget === false) {
    throw new AccountError("Liquid/credit accounts cannot have onBudget set to false", 400);
  }

  return withTransaction(db, async () => {
    const [maxRow] = await db
      .select({ max: sql<number>`coalesce(max(${accounts.sort}), -1)` })
      .from(accounts);
    const [row] = await db
      .insert(accounts)
      .values({
        name: String(input.name),
        kind,
        groupLabel: String(input.groupLabel ?? "Liquid"),
        balance,
        onBudget,
        sort: Number(maxRow?.max ?? -1) + 1,
        archived: input.archived ?? false,
        notes: String(input.notes ?? ""),
      })
      .returning();
    if (!row) {
      throw new AccountError("Failed to create account");
    }

    if (balance !== 0) {
      await db.insert(transactions).values({
        accountId: row.id,
        categoryId: null,
        date: todayISO(),
        payee: "Starting Balance",
        memo: "",
        amount: balance,
        status: "c",
        isIncome: onBudget && balance > 0 && kind !== "credit",
        transferAccountId: null,
        parentId: null,
      });
    }

    if (kind === "credit" && onBudget && balance < 0) {
      let [ccGroup] = await db
        .select()
        .from(categoryGroups)
        .where(
          or(
            eq(categoryGroups.isCreditCardPayments, true),
            eq(categoryGroups.name, "Credit Card Payments")
          )
        )
        .limit(1);
      if (!ccGroup) {
        const [maxGroup] = await db
          .select({ max: sql<number>`coalesce(max(${categoryGroups.sort}), -1)` })
          .from(categoryGroups);
        const [newGroup] = await db
          .insert(categoryGroups)
          .values({
            name: "Credit Card Payments",
            sort: Number(maxGroup?.max ?? -1) + 1,
            isCreditCardPayments: true,
            isHidden: false,
          })
          .returning();
        ccGroup = newGroup;
      }
      if (ccGroup) {
        const [existingCat] = await db
          .select()
          .from(categories)
          .where(
            and(
              eq(categories.groupId, ccGroup.id),
              eq(categories.linkedAccountId, row.id)
            )
          )
          .limit(1);
        if (existingCat) {
          await db
            .update(categories)
            .set({ carryover: balance })
            .where(eq(categories.id, existingCat.id));
        } else {
          const [maxCat] = await db
            .select({ max: sql<number>`coalesce(max(${categories.sort}), -1)` })
            .from(categories)
            .where(eq(categories.groupId, ccGroup.id));
          await db.insert(categories).values({
            groupId: ccGroup.id,
            name: row.name,
            sort: Number(maxCat?.max ?? -1) + 1,
            carryover: balance,
            goalTarget: null,
            linkedAccountId: row.id,
            overspendCarriesOver: false,
          });
        }
      }
    }

    return row;
  });
}

export async function getAccount(db: Database, id: number) {
  const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
  return row;
}

export async function updateAccount(db: Database, id: number, patch: UpdateAccountInput) {
  const p: Record<string, unknown> = {};
  if (patch.name !== undefined && patch.name != null) p.name = String(patch.name);
  if (patch.groupLabel !== undefined && patch.groupLabel != null) p.groupLabel = String(patch.groupLabel);
  if (patch.sort !== undefined && patch.sort != null) p.sort = Number(patch.sort);
  if (patch.archived !== undefined && patch.archived != null) p.archived = !!patch.archived;
  if (patch.notes !== undefined && patch.notes != null) p.notes = String(patch.notes).slice(0, 2000);

  const touchesTypeOrBoundary = patch.kind !== undefined || patch.onBudget !== undefined;

  return withTransaction(db, async () => {
    if (touchesTypeOrBoundary) {
      const [existing] = await db.select().from(accounts).where(eq(accounts.id, id));
      if (!existing) {
        throw new AccountError(`Account ${id} not found`, 404);
      }

      const nextKind = patch.kind !== undefined && patch.kind !== null ? String(patch.kind) : existing.kind;
      const nextOnBudget =
        patch.onBudget !== undefined && patch.onBudget !== null
          ? Boolean(patch.onBudget)
          : patch.kind !== undefined && patch.kind !== null
          ? nextKind !== "offbudget"
          : Boolean(existing.onBudget);

      const isKindChanging = nextKind !== existing.kind;
      const isOnBudgetChanging = nextOnBudget !== Boolean(existing.onBudget);

      if (isKindChanging || isOnBudgetChanging) {
        const [tx] = await db
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            or(
              eq(transactions.accountId, id),
              eq(transactions.transferAccountId, id)
            )
          )
          .limit(1);

        if (tx) {
          throw new AccountError(
            "Cannot change account type or budget participation when transactions exist",
            422
          );
        }

        if (nextKind === "offbudget" && nextOnBudget === true) {
          throw new AccountError("Off-budget accounts cannot have onBudget set to true", 400);
        }
        if (nextKind !== "offbudget" && nextOnBudget === false) {
          throw new AccountError("Liquid/credit accounts cannot have onBudget set to false", 400);
        }

        if (existing.kind === "credit" && nextKind !== "credit") {
          const linkedCats = await db
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.linkedAccountId, id));
          for (const cat of linkedCats) {
            const [hasAssign] = await db
              .select({ id: assignments.id })
              .from(assignments)
              .where(eq(assignments.categoryId, cat.id))
              .limit(1);
            const [hasTxn] = await db
              .select({ id: transactions.id })
              .from(transactions)
              .where(eq(transactions.categoryId, cat.id))
              .limit(1);
            if (hasAssign || hasTxn) {
              await db
                .update(categories)
                .set({ linkedAccountId: null })
                .where(eq(categories.id, cat.id));
            } else {
              await db.delete(categories).where(eq(categories.id, cat.id));
            }
          }
        }

        p.kind = nextKind;
        p.onBudget = nextOnBudget;
      } else {
        if (patch.kind !== undefined && patch.kind !== null) p.kind = nextKind;
        if (patch.onBudget !== undefined && patch.onBudget !== null) p.onBudget = nextOnBudget;
      }
    }

    if (Object.keys(p).length === 0) {
      const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
      return row;
    }
    const [row] = await db.update(accounts).set(p).where(eq(accounts.id, id)).returning();
    return row;
  });
}

/**
 * Delete an account cleanly.
 *
 * To avoid creating half-transfers (where the counterparty row in another account
 * has its transferAccountId set to NULL and becomes an orphaned uncategorized
 * transaction or phantom income), we explicitly find and delete all counterparty
 * transactions pointing to this account, reversing their balance effects,
 * as well as recurring transfer rules and linked categories.
 */
export async function deleteAccount(db: Database, id: number) {
  return withTransaction(db, async () => {
    const [account] = await db.select().from(accounts).where(eq(accounts.id, id));
    if (!account) return null;
    // Check if the account contains any reconciled transactions
    const [reconciled] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        or(
          and(eq(transactions.accountId, id), eq(transactions.status, "r")),
          and(eq(transactions.transferAccountId, id), eq(transactions.transferStatus, "r"))
        )
      )
      .limit(1);

    if (reconciled) {
      throw new AccountError(
        "Account contains reconciled transactions. Unreconcile before deleting.",
        422
      );
    }

    // 1. Clean up transfer counterparty transactions where transferAccountId = id
    const counterparties = await db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        amount: transactions.amount,
        parentId: transactions.parentId,
        status: transactions.status,
        transferStatus: transactions.transferStatus,
        transferAccountId: transactions.transferAccountId,
      })
      .from(transactions)
      .where(eq(transactions.transferAccountId, id));

    for (const cp of counterparties) {
      const [existing] = await db
        .select()
        .from(transactions)
        .where(eq(transactions.id, cp.id));
      if (!existing) continue;

      if (existing.status === "r" || existing.transferStatus === "r") {
        throw new AccountError(
          `Transaction ${existing.id} is reconciled and locked. Unreconcile before deleting.`,
          422
        );
      }

      if (existing.parentId != null) {
        // Check if the split parent is reconciled
        const [parent] = await db
          .select()
          .from(transactions)
          .where(eq(transactions.id, existing.parentId));
        if (parent && (parent.status === "r" || parent.transferStatus === "r")) {
          throw new AccountError(
            `Reconciled split transaction ${parent.id} cannot be modified. Unreconcile before deleting.`,
            422
          );
        }

        // Reverse balance for this child on its own account
        await db
          .update(accounts)
          .set({ balance: sql`${accounts.balance} - ${Number(existing.amount)}` })
          .where(eq(accounts.id, existing.accountId));

        // Delete the split child
        await db.delete(transactions).where(eq(transactions.id, existing.id));

        // Check remaining children of the split parent.
        const remaining = await db
          .select({
            id: transactions.id,
            accountId: transactions.accountId,
            amount: transactions.amount,
            transferAccountId: transactions.transferAccountId,
            status: transactions.status,
            transferStatus: transactions.transferStatus,
            payee: transactions.payee,
            payeeId: transactions.payeeId,
            flagColor: transactions.flagColor,
          })
          .from(transactions)
          .where(eq(transactions.parentId, existing.parentId));

        if (remaining.length === 1) {
          const lastChild = remaining[0]!;
          const childPayee =
            lastChild.payee && lastChild.payee.trim() !== ""
              ? lastChild.payee
              : (parent?.payee ?? "");
          const childFlagColor = lastChild.flagColor ?? (parent?.flagColor ?? null);
          const childPayeeId = lastChild.payeeId ?? (parent?.payeeId ?? null);

          await db
            .update(transactions)
            .set({
              parentId: null,
              payee: childPayee,
              payeeId: childPayeeId,
              flagColor: childFlagColor,
            })
            .where(eq(transactions.id, lastChild.id));

          await db.delete(transactions).where(eq(transactions.id, existing.parentId));
        } else if (remaining.length === 0) {
          await db.delete(transactions).where(eq(transactions.id, existing.parentId));
        } else {
          const newTotal = remaining.reduce((sum, c) => sum + Number(c.amount), 0);
          await db
            .update(transactions)
            .set({ amount: newTotal })
            .where(eq(transactions.id, existing.parentId));
        }
      } else {
        await db
          .update(accounts)
          .set({ balance: sql`${accounts.balance} - ${Number(existing.amount)}` })
          .where(eq(accounts.id, existing.accountId));
        await db.delete(transactions).where(eq(transactions.id, existing.id));
      }
    }

    // 2. Reverse balance effects on other accounts for own transfers where transferAccountId IS NOT NULL
    // (children included, split parents excluded)
    const ownTransfers = await db
      .select({
        id: transactions.id,
        transferAccountId: transactions.transferAccountId,
        amount: transactions.amount,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, id),
          isNotNull(transactions.transferAccountId),
          sql`${transactions.id} NOT IN (SELECT parent_id FROM transactions WHERE parent_id IS NOT NULL)`
        )
      );

    for (const tx of ownTransfers) {
      if (tx.transferAccountId != null) {
        await db
          .update(accounts)
          .set({ balance: sql`${accounts.balance} + ${Number(tx.amount)}` })
          .where(eq(accounts.id, tx.transferAccountId));
      }
    }

    // 3. Clean up recurring transfer counterparties
    await db.delete(recurring).where(eq(recurring.transferAccountId, id));

    const affectedSubs = await db
      .select({
        id: recurringSubTransactions.id,
        recurringId: recurringSubTransactions.recurringId,
      })
      .from(recurringSubTransactions)
      .where(eq(recurringSubTransactions.transferAccountId, id));

    if (affectedSubs.length > 0) {
      const affectedRecurringIds = Array.from(new Set(affectedSubs.map((s) => s.recurringId)));
      await db.delete(recurringSubTransactions).where(eq(recurringSubTransactions.transferAccountId, id));

      for (const rId of affectedRecurringIds) {
        const remaining = await db
          .select({
            id: recurringSubTransactions.id,
            amount: recurringSubTransactions.amount,
          })
          .from(recurringSubTransactions)
          .where(eq(recurringSubTransactions.recurringId, rId));

        if (remaining.length < 2) {
          await db.delete(recurringSubTransactions).where(eq(recurringSubTransactions.recurringId, rId));
          await db.delete(recurring).where(eq(recurring.id, rId));
        } else {
          const newTotal = remaining.reduce((sum, c) => sum + Number(c.amount), 0);
          await db
            .update(recurring)
            .set({ amount: newTotal })
            .where(eq(recurring.id, rId));
        }
      }
    } else {
      await db.delete(recurringSubTransactions).where(eq(recurringSubTransactions.transferAccountId, id));
    }

    // 4. Clean up linked categories (e.g. credit card payment categories)
    const linkedCats = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.linkedAccountId, id));

    for (const cat of linkedCats) {
      const [hasAssign] = await db
        .select({ id: assignments.id })
        .from(assignments)
        .where(eq(assignments.categoryId, cat.id))
        .limit(1);

      const [hasTxn] = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.categoryId, cat.id))
        .limit(1);

      if (hasAssign || hasTxn) {
        await db
          .update(categories)
          .set({ linkedAccountId: null })
          .where(eq(categories.id, cat.id));
      } else {
        await db.delete(categories).where(eq(categories.id, cat.id));
      }
    }

    // 5. Delete the account itself (SQLite cascade handles own transactions/recurring)
    await db.delete(accounts).where(eq(accounts.id, id));

    return account;
  });
}

export async function listAccounts(db: Database) {
  return db.select().from(accounts).orderBy(accounts.sort);
}
