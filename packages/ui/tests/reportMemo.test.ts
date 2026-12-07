import { describe, expect, it, vi } from "vitest";
import type { BudgetData } from "@ynab/logic";
import { categoryIdsKey, reportMemo } from "../src/reportMemo.js";

function makeData(): BudgetData {
  // A fresh object every call — exactly the revision signal the cache uses.
  return {
    accounts: [],
    groups: [],
    categories: [],
    assignments: [],
    transactions: [],
    recurring: [],
  };
}

describe("reportMemo", () => {
  it("computes once per (budget revision, key) and reuses the result", () => {
    const data = makeData();
    const compute = vi.fn(() => ({ value: 42 }));
    const first = reportMemo(data, "networth|2026-01|2026-04", compute);
    const second = reportMemo(data, "networth|2026-01|2026-04", compute);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("keeps separate entries per key on the same budget", () => {
    const data = makeData();
    expect(reportMemo(data, "a", () => 1)).toBe(1);
    expect(reportMemo(data, "b", () => 2)).toBe(2);
    // The stale value wins for a repeated key: the closure is not re-run.
    expect(reportMemo(data, "a", () => 3)).toBe(1);
  });

  it("drops the cache when the budget object is replaced (the revision signal)", () => {
    const compute = vi.fn(() => "value");
    reportMemo(makeData(), "trends|||", compute);
    reportMemo(makeData(), "trends|||", compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("evicts old keys instead of growing without bound", () => {
    const data = makeData();
    reportMemo(data, "old", () => 1);
    // A long range-drag session writes a new key per intermediate range.
    for (let i = 0; i < 500; i++) reportMemo(data, `range|${i}`, () => i + 1);
    // The cache is bounded, so the oldest entry was dropped and recomputes.
    const compute = vi.fn(() => 1);
    expect(reportMemo(data, "old", compute)).toBe(1);
    expect(compute).toHaveBeenCalledTimes(1);
    // Recently written keys still hit.
    const recent = vi.fn(() => 0);
    expect(reportMemo(data, "range|499", recent)).toBe(500);
    expect(recent).not.toHaveBeenCalled();
  });
});

describe("categoryIdsKey", () => {
  it("collapses null and empty sets to the same no-filter key", () => {
    expect(categoryIdsKey(null)).toBe("all");
    expect(categoryIdsKey(undefined)).toBe("all");
    expect(categoryIdsKey(new Set())).toBe("all");
  });

  it("is order-insensitive so equivalent filter sets share a cache entry", () => {
    expect(categoryIdsKey(new Set([3, 1, 2]))).toBe(categoryIdsKey(new Set([1, 2, 3])));
    expect(categoryIdsKey(new Set([1, 2]))).not.toBe(categoryIdsKey(new Set([1, 2, 3])));
  });
});
