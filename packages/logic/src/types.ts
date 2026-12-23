export type AccountKind = "liquid" | "credit" | "offbudget" | "split";

export type Account = {
  id: number;
  entityId?: string | null;
  name: string;
  kind: AccountKind;
  groupLabel: string;
  balance: string;
  onBudget: boolean;
  sort: number;
  lastReconciledAt?: string | null;
  lastReconciledBalance?: number | string | null;
  archived?: boolean;
  notes?: string | null;
  createdAt?: string | null;
};

export type CategoryGroup = {
  id: number;
  entityId?: string | null;
  name: string;
  sort: number;
  isCreditCardPayments: boolean;
  isHidden?: boolean;
};

export type Category = {
  id: number;
  entityId?: string | null;
  groupId: number;
  name: string;
  sort: number;
  /**
   * Manually-entered starting balance for this category before the first
   * tracked month.  Acts as the seed carryover for cumulative calculations.
   */
  carryover: string;
  goalTarget: string | null;
  linkedAccountId: number | null;
  /**
   * YNAB4 "Red Arrow to the Right": when true, negative available balance
   * carries over into the next month as a negative starting balance, rather
   * than deducting from next month's TBB.
   *
   * This is the STATIC default. A per-month override in
   * {@link BudgetData.overspendOverrides} (or the `overspendOverrides`
   * parameter of `computeBudget`/`buildBudgetIndex`) takes precedence for
   * its month and is inherited by later months until overridden again,
   * matching YNAB4's `overspendingHandling` getter (null inherits the
   * previous month; only explicit non-null values serialize).
   */
  overspendCarriesOver?: boolean | null;
};

export type Assignment = {
  id: number;
  categoryId: number;
  month: string;
  amount: string;
};

/**
 * A transaction row.
 *
 * Three flavours, distinguished by which optional fields are set:
 *
 *   - Regular:   `parentId` and `transferAccountId` are both null.
 *   - Transfer:  `transferAccountId` is set; `categoryId` should be null.
 *                The row lives on the source account; the destination
 *                sees the same transfer via the `transferAccountId`
 *                linkage (no mirrored row).
 *   - Split:     `parentId` is null on the parent and set on each child.
 *                The parent's `amount` is informational (sum of
 *                children); only children contribute to account
 *                balances and to category outflows.
 */
/**
 * Cleared / Uncleared / Reconciled flag. YNAB4's tri-state:
 *   - "u" Uncleared: entered into the register but not yet seen on a bank statement.
 *   - "c" Cleared:    appeared on a bank statement; still mutable.
 *   - "r" Reconciled: matched to a specific statement date; locked.
 * Reconciled status is only set by the reconcile flow — direct
 * creation via the transaction modal always sets "c" or "u".
 */
export type ClearedStatus = "u" | "c" | "r";

/**
 * YNAB4's six flag colors, used to highlight transactions in the register.
 * Mirrors the colour names YNAB4 writes into its .ynab4 backup JSON
 * (`t.flag` = "Red" | "Orange" | "Yellow" | "Green" | "Blue" | "Purple").
 */
export type TransactionFlagColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";

/**
 * Internal flag marker the duplicate analyzer writes onto rows that match
 * another transaction. It is not part of the YNAB4 palette: the user can
 * never select it, but can switch away from it (to a color or to none).
 */
export type TransactionDuplicateFlag = "duplicate";

/** The full set of flag states a row can carry (read-side). */
export type TransactionFlagState = TransactionFlagColor | TransactionDuplicateFlag | null;

/** Substring/exact match flavour of a rename rule's source pattern. */
export type RenameRuleOperator = "is" | "contains" | "startsWith" | "endsWith";

export type RenameRule = {
  id: number;
  sourcePattern: string;
  targetPayee: string;
  /**
   * Optional match flavour; absent means `"is"` (exact, case-insensitive).
   * `"contains"`/`"startsWith"`/`"endsWith"` hold the YNAB4 substring
   * operators natively so `.y4backup` imports lose no behaviour.
   */
  operator?: RenameRuleOperator;
  createdAt: string;
  updatedAt?: string | null;
};

/**
 * One leg of a split template. Exactly one of `categoryId` /
 * `transferAccountId` is set (mirrors `SubTransaction`):
 *
 *   - `kind: "category"` — the leg stays on the source account and posts
 *     to `categoryId` for `shareBps` / 10000 of the parent total.
 *   - `kind: "transfer"` — the leg moves `shareBps` / 10000 of the parent
 *     total to `transferAccountId` (e.g. a cost-share with another person).
 */
export type SplitTemplateLeg = {
  id?: number;
  kind: "category" | "transfer";
  /**
   * The preset category for `category` legs — null means "choose when
   * applying". For `transfer` legs this is the boundary category, only
   * needed when the transfer crosses the budget boundary as an outflow
   * (the editor prompts for it at apply time).
   */
  categoryId: number | null;
  transferAccountId: number | null;
  /** Share of the parent total in basis points (8500 = 85%). Legs sum to 10000. */
  shareBps: number;
  payee?: string;
  memo?: string;
};

/**
 * A named, reusable recipe for splitting a transaction. Applying a
 * template to a parent total yields balanced sub-transactions (see
 * `applySplitTemplate`); the penny remainder goes to the largest leg so
 * the children always sum to the parent to the cent.
 */
export type SplitTemplate = {
  id: number;
  name: string;
  legs: SplitTemplateLeg[];
  createdAt?: string;
  updatedAt?: string | null;
};

export type Payee = {
  id: number;
  entityId?: string | null;
  name: string;
  autoCategoryId: number | null;
  createdAt: string;
};

export type Transaction = {
  id: number;
  entityId?: string | null;
  transferEntityId?: string | null;
  accountId: number;
  categoryId: number | null;
  date: string;
  payee: string;
  memo: string;
  amount: string;
  status: ClearedStatus;
  transferStatus?: ClearedStatus | null;
  /** YNAB4-style flag color, "duplicate", or null when the transaction is unflagged. */
  flagColor?: TransactionFlagState;
  createdAt?: string;
  parentId?: number | null;
  transferAccountId?: number | null;
  isIncome?: boolean;
  incomeMonth?: string | null;
  reconciledAt?: string | null;
  reconciliationId?: number | null;
  transferReconciledAt?: string | null;
  transferReconciliationId?: number | null;
  /** Original bank descriptor when the stored payee was renamed / transfer-matched. */
  importedPayee?: string | null;
  /** Original destination-bank descriptor for a transfer pair. */
  transferImportedPayee?: string | null;
  /**
   * True for rows freshly added by a CSV import that the user has not
   * reviewed yet (rendered bold, YNAB4-style). Only flagged rows are
   * eligible for AI rename suggestions.
   */
  needsReview?: boolean;
};

export type BulkUpdateTransactionPatch = {
  /**
   * "r" is excluded on purpose: only the reconcile flow may set reconciled
   * status. Mirrors TransactionBulkUpdateSchema (see ./contracts.js) and the
   * server-side guard in bulkUpdateTransactions, which throws on "r".
   */
  status?: Exclude<ClearedStatus, "r">;
  transferStatus?: Exclude<ClearedStatus, "r">;
  categoryId?: number | null;
  flagColor?: TransactionFlagColor | null;
  date?: string;
  payee?: string;
  memo?: string | null;
  amount?: number;
  accountId?: number;
  incomeMonth?: string | null;
};

export type SubTransaction = {
  id?: number;
  entityId?: string | null;
  transferEntityId?: string | null;
  /**
   * Nullable when the subtransaction is a transfer to another account.
   */
  categoryId: number | null;
  amount: number;
  memo?: string;
  payee?: string;
  transferAccountId?: number | null;
  transferStatus?: ClearedStatus;
};

export type Recurring = {
  id: number;
  entityId?: string | null;
  accountId: number;
  categoryId: number | null;
  payee: string;
  memo?: string;
  amount: string;
  frequency: string;
  nextDate: string;
  anchorDay?: number | null;
  active: boolean;
  transferAccountId?: number | null;
  flagColor?: TransactionFlagColor | null;
};

export type RecurringSubTransaction = {
  id: number;
  entityId?: string | null;
  recurringId: number;
  /**
   * Nullable to match the DB schema: `recurring_sub_transactions.category_id`
   * is `ON DELETE SET NULL` (mirroring `transactions.categoryId`) so that
   * deleting a category used in a recurring split does not crash with a FK
   * constraint violation — the sub-row simply becomes uncategorised.
   */
  categoryId: number | null;
  amount: string;
  memo: string;
  sort: number;
  transferAccountId?: number | null;
};

export type SerializedBudgetIndex = {
  version?: number;
  assignedByMonth: Record<string, Record<string | number, number>>;
  assignedTotalByMonth: Record<string, number>;
  outflowByMonth: Record<string, Record<string | number, number>>;
  spendByAccountMonth: Record<string, Record<string | number, number>>;
  incomeByMonth: Record<string, number>;
  incomeFromFutureByMonth?: Record<string, number>;
  incomeFromPastByMonth?: Record<string, number>;
  incomeDeferredToFutureByMonth?: Record<string, number>;
  incomeDeferredToPastByMonth?: Record<string, number>;
  carryoverByMonth: Record<string, Record<string | number, number>>;
  endingBalanceByMonth?: Record<string, Record<string | number, number>>;
  overspentByMonth: Record<string, number>;
  surplusByMonth: Record<string, number>;
  unfundedPaydownByMonth?: Record<string, Record<string | number, number>>;
};

/**
 * Per-month "Red Arrow" overrides: outer key is the category id, inner key
 * is the month key ("YYYY-MM"), value is the effective handling for that
 * month (true = Confined/red-arrow: negative carries forward; false =
 * AffectsBuffer: negative clamps to zero and deducts from next month's TBB).
 *
 * Months without an entry inherit the previous walked month's effective
 * handling (YNAB4 `overspendingHandling` semantics); the static
 * {@link Category.overspendCarriesOver} flag seeds months before the first
 * override. An absent/empty map behaves exactly like the legacy static flag.
 */
export type OverspendOverrides = Record<string, Record<string, boolean>>;

export type BudgetData = {
  accounts: Account[];
  groups: CategoryGroup[];
  categories: Category[];
  assignments: Assignment[];
  transactions: Transaction[];
  recurring: (Recurring & { subTransactions: RecurringSubTransaction[] })[];
  budgetIndex?: SerializedBudgetIndex;
  /**
   * Optional per-month overspend-handling overrides (see
   * {@link OverspendOverrides}). Pure-engine input only: no migration or
   * persistence writes this yet — storing monthly flags in the database
   * and exposing them in the UI is follow-up work. Callers may also pass
   * overrides directly via the `overspendOverrides` parameter of
   * `computeBudget`/`buildBudgetIndex`, which takes precedence over this
   * field.
   */
  overspendOverrides?: OverspendOverrides;
  /**
   * Automatic payee rename rules applied to future CSV imports. Empty when
   * no rules have been learned or added.
   */
  renameRules?: RenameRule[];
  /**
   * Known payees with their default (auto-assign) categories. Empty when
   * no payees have been recorded. Text-only payee names that appear on
   * transactions without a payees row are not included.
   */
  payees?: Payee[];
};

export type CatRow = {
  category: Category;
  /** Available balance carried forward from the end of the previous month. */
  carryoverIn: number;
  /** Amount budgeted (assigned) to this category in the current month. */
  assigned: number;
  /**
   * Net outflow this month: min(0, rawOutflow).
   * Positive transactions in a category are clamped to 0 for display.
   */
  outflow: number;
  /**
   * CC payment categories only: the amount YNAB4 auto-transferred from
   * budget categories to cover credit card spending this month.
   * 0 for all non-CC-payment categories.
   */
  ccBuffer: number;
  /**
   * Running available balance: carryoverIn + assigned + rawOutflow + ccBuffer.
   * Can be negative if over-spent.
   */
  available: number;
  /**
   * 0–1 fraction of the goal (or assigned amount) that is funded.
   * 1 = fully funded, 0 = nothing funded.
   */
  fundedPct: number;
};

export type GroupRow = {
  group: CategoryGroup;
  rows: CatRow[];
  assigned: number;
  outflow: number;
  available: number;
};

/** Top-level result returned by computeBudget(). */
export type BudgetResult = {
  groups: GroupRow[];
  /**
   * To Be Budgeted: totalIncome − totalAssigned + priorSurplus.
   * Negative means you have assigned more than you earned — "over budgeted".
   */
  tbb: number;
  /** Sum of all uncategorised positive transactions in this month (income). */
  totalIncome: number;
  /** Positive TBB surplus accumulated from prior months and carried forward. */
  priorSurplus: number;
  /** true when tbb < 0 — you've assigned more than you received. */
  overBudgeted: boolean;
  /** Total assigned across all groups this month. */
  totalAssigned: number;
  /**
   * Cash overspending from the previous month that is deducted from this
   * month's TBB (already factored into priorSurplus). Only non-CC category
   * overspending is included; credit card overspending persists as debt within
   * the CC payment category.
   */
  overspentPrevious: number;
  /**
   * The month key ("YYYY-MM") of the most recent prior month from which
   * overspentPrevious was derived, or undefined if there are no prior months.
   */
  overspentPreviousMonthKey?: string;
  /**
   * Income attributed to this budget month that originated from transactions
   * with dates in future months (e.g. late bonus or deferred back).
   */
  incomeFromFuture?: number;
  /**
   * Income attributed to this budget month that originated from transactions
   * with dates in past months (e.g. deferred forward).
   */
  incomeFromPast?: number;
  /**
   * Income from transactions dated in this month that was deferred to future months.
   */
  incomeDeferredToFuture?: number;
  /**
   * Income from transactions dated in this month that was deferred to past months.
   */
  incomeDeferredToPast?: number;
};
