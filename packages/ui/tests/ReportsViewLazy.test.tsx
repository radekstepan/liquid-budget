import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { BudgetData } from "@ynab/logic";

/**
 * Reports must never pay for a tab nobody opened.
 *
 * A full-budget merchant Sankey is a whole-transaction scan (hundreds of ms
 * on a real budget), so the trend is that ReportsView only computes the
 * mounted tab's aggregations. These tests spy on the logic entry points and
 * assert which ones run on mount / after a tab switch.
 */
const calls = vi.hoisted(() => ({
  spendingGroupFlow: [] as string[],
  sankeySeries: [] as string[],
  incomeBreakdown: 0,
  netWorth: 0,
  surplus: 0,
  trends: 0,
}));

vi.mock("@ynab/logic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ynab/logic")>();
  return {
    ...actual,
    computeSpendingGroupFlow: (...args: Parameters<typeof actual.computeSpendingGroupFlow>) => {
      calls.spendingGroupFlow.push(args[3]);
      return actual.computeSpendingGroupFlow(...args);
    },
    computeMonthlySankeySeries: (
      ...args: Parameters<typeof actual.computeMonthlySankeySeries>
    ) => {
      calls.sankeySeries.push(args[3]);
      return actual.computeMonthlySankeySeries(...args);
    },
    computeIncomeBreakdown: (...args: Parameters<typeof actual.computeIncomeBreakdown>) => {
      calls.incomeBreakdown++;
      return actual.computeIncomeBreakdown(...args);
    },
    computeNetWorthReport: (...args: Parameters<typeof actual.computeNetWorthReport>) => {
      calls.netWorth++;
      return actual.computeNetWorthReport(...args);
    },
    computeMonthlySurplus: (...args: Parameters<typeof actual.computeMonthlySurplus>) => {
      calls.surplus++;
      return actual.computeMonthlySurplus(...args);
    },
    computeSpendingTrends: (...args: Parameters<typeof actual.computeSpendingTrends>) => {
      calls.trends++;
      return actual.computeSpendingTrends(...args);
    },
  };
});

const { ReportsView } = await import("../src/ReportsView.js");

function reset() {
  calls.spendingGroupFlow.length = 0;
  calls.sankeySeries.length = 0;
  calls.incomeBreakdown = 0;
  calls.netWorth = 0;
  calls.surplus = 0;
  calls.trends = 0;
}

function makeData(): BudgetData {
  return {
    accounts: [
      { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Liquid", balance: "0", onBudget: true, sort: 0 },
    ],
    groups: [{ id: 1, name: "Everyday", sort: 0, isCreditCardPayments: false }],
    categories: [
      { id: 10, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
    ],
    assignments: [],
    transactions: [
      { id: 1, accountId: 1, categoryId: null, date: "2026-04-01", payee: "Payroll", memo: "", amount: "300000", status: "u" },
      { id: 2, accountId: 1, categoryId: 10, date: "2026-04-05", payee: "Store", memo: "", amount: "-20000", status: "u" },
    ],
    recurring: [],
  };
}

describe("ReportsView per-tab laziness", () => {
  it("computes only the Spending Trends aggregation on a default mount", () => {
    reset();
    render(<ReportsView data={makeData()} month="2026-04" />);
    expect(calls.trends).toBeGreaterThan(0);
    // None of the other tabs' aggregations run.
    expect(calls.spendingGroupFlow).toEqual([]);
    expect(calls.sankeySeries).toEqual([]);
    expect(calls.incomeBreakdown).toBe(0);
    expect(calls.netWorth).toBe(0);
    expect(calls.surplus).toBe(0);
  });

  it("computes the spending aggregations only once that tab opens", () => {
    reset();
    render(<ReportsView data={makeData()} month="2026-04" />);
    fireEvent.click(screen.getByRole("button", { name: "Spending by Category" }));
    expect(calls.spendingGroupFlow.sort()).toEqual(["categories", "merchants"]);
    expect(calls.sankeySeries.sort()).toEqual(["categories", "merchants"]);
    expect(calls.incomeBreakdown).toBeGreaterThan(0);
    // Still never touches the other tabs.
    expect(calls.netWorth).toBe(0);
    expect(calls.surplus).toBe(0);
  });

  it("reuses the cached aggregations when switching tabs away and back", () => {
    reset();
    render(<ReportsView data={makeData()} month="2026-04" />);
    fireEvent.click(screen.getByRole("button", { name: "Net Worth" }));
    const netWorthAfterFirstOpen = calls.netWorth;
    expect(netWorthAfterFirstOpen).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Spending Trends" }));
    fireEvent.click(screen.getByRole("button", { name: "Net Worth" }));
    // Same budget revision and range: the cached points are reused.
    expect(calls.netWorth).toBe(netWorthAfterFirstOpen);
  });
});
