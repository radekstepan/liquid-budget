import type { BudgetData } from "@ynab/logic";

/**
 * Per-budget memo cache for the expensive report aggregations.
 *
 * `BudgetData` is immutable-by-replacement: every mutation swaps in a new
 * object (see `BudgetAppShell`'s `setData`, and the optimistic planners that
 * return `{ ...prev, transactions }`), so object identity *is* the revision
 * signal. A WeakMap keyed on it drops a whole budget's cache the moment the
 * budget is replaced, while the inner Map keeps one entry per (range,
 * options) key — switching report tabs back and forth reuses the result
 * instead of re-scanning every transaction.
 *
 * Keep callers' `compute` closures side-effect free: the cache may return a
 * previous object without re-running them.
 */
const caches = new WeakMap<BudgetData, Map<string, unknown>>();

/** Bounded per budget: a long range-drag session would otherwise keep every
 * intermediate range alive until the next budget revision. */
const MAX_ENTRIES_PER_BUDGET = 64;

/** Return the cached value for `(data, key)`, computing it once per budget
 * revision. */
export function reportMemo<T>(data: BudgetData, key: string, compute: () => T): T {
  let byKey = caches.get(data);
  if (!byKey) {
    byKey = new Map();
    caches.set(data, byKey);
  }
  if (byKey.has(key)) return byKey.get(key) as T;
  const value = compute();
  if (byKey.size >= MAX_ENTRIES_PER_BUDGET) byKey.clear();
  byKey.set(key, value);
  return value;
}

/** Stable cache-key fragment for a category filter set (order-insensitive;
 * `null`/empty means "no filter"). */
export function categoryIdsKey(ids: Set<number> | null | undefined): string {
  if (!ids || ids.size === 0) return "all";
  return Array.from(ids)
    .sort((a, b) => a - b)
    .join(",");
}
