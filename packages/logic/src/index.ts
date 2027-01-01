export * from "./types.js";
export * from "./contracts.js";
export * from "./action-payloads.js";
export * from "./payload-builders.js";
export * from "./page-title.js";
export * from "./format.js";
export * from "./split.js";
export * from "./split-templates.js";
export * from "./recurring.js";
export * from "./csv-import.js";
export * from "./csv-export.js";
export * from "./bank-import.js";
export * from "./reconcile.js";
export * from "./split-bills.js";
export * from "./transfers.js";
// Full YNAB4 engine
export {
  computeBudget,
  buildBudgetIndex,
  invalidateBudgetIndex,
  isIncomeTransaction,
  getMonthsWithData,
  BUDGET_INDEX_VERSION,
} from "./budget-engine.js";
export type { OverspendOverridesInput } from "./budget-engine.js";
// Month-walk passes + shared set collectors (P2 decompose)
export {
  collectCCGroupIds,
  collectSplitParentIds,
  mapCCPayCategories,
} from "./budget-walk.js";
export type {
  CategoryTxEntry,
  CCPaymentWalkShared,
  NonCCWalkShared,
  RefundWaterfallAccounts,
} from "./budget-walk.js";
// Register (per-row running balance + payee autofill recall)
export { computeRunningBalances } from "./register.js";
export type { RegisterRow, RegisterInputRow } from "./register.js";
export { suggestAutofillForPayee } from "./payee-autofill.js";
export type {
  PayeeAutofillHistoryRow,
  PayeeAutofillSuggestion,
  SuggestAutofillOptions,
} from "./payee-autofill.js";
export { makeSeedBudgetData, DEMO_MONTH } from "./seed-fixture.js";
export * from "./reports.js";
export * from "./report-spending.js";
export * from "./sankey.js";
export * from "./duplicates.js";
export * from "./merge.js";
export * from "./rename-rules.js";
export * from "./rename-suggest.js";
export * from "./search.js";
export * from "./searchQuery.js";
export * from "./privacy.js";
export * from "./optimistic.js";

/**
 * YNAB4's six flag colours, in canonical display order.
 */
export const TRANSACTION_FLAG_COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;

/**
 * Hex swatches for the six YNAB4 flag colours. Mirrors the palette YNAB4
 * uses for its register flag column so imported flags look native.
 */
export const TRANSACTION_FLAG_HEX: Record<(typeof TRANSACTION_FLAG_COLORS)[number], string> = {
  red: "#d65a3a",
  orange: "#e0903a",
  yellow: "#d6b73a",
  green: "#5aa84a",
  blue: "#3a7bd6",
  purple: "#7c5fb6",
};

export type TransactionFlagColor = (typeof TRANSACTION_FLAG_COLORS)[number];

/**
 * Internal flag the duplicate analyzer writes onto rows that match another
 * transaction. Not part of the YNAB4 palette: users cannot select it, but
 * can switch away from it (to a color or to none).
 */
export const TRANSACTION_DUPLICATE_FLAG = "duplicate";
export type TransactionDuplicateFlag = typeof TRANSACTION_DUPLICATE_FLAG;
