"use client";

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { makeSeedBudgetData } from "@ynab/logic";
import { BudgetApp, type BudgetAppApi } from "./BudgetApp.js";

function stubApi(): BudgetAppApi {
  const ok = vi.fn().mockResolvedValue(undefined);
  return {
    reload: ok,
    assign: ok,
    addTransaction: ok,
    updateTransaction: ok,
    deleteTransaction: ok,
    addRecurring: ok,
    updateRecurring: ok,
    deleteRecurring: ok,
    postRecurring: ok,
    saveCategory: ok,
    deleteCategory: ok,
    reorderCategory: ok,
    reorderGroup: ok,
    saveGroup: ok,
    deleteGroup: ok,
    addAccount: ok,
    deleteAccount: ok,
    updateAccount: ok,
    reorderAccount: ok,
    reconcileAccount: ok,
    unreconcileAccount: ok,
    ensurePayee: vi.fn().mockResolvedValue(1),
    renamePayee: ok,
    setPayeeDefaultCategory: ok,
    mergePayees: ok,
    deletePayee: ok,
  };
}

function renderApp() {
  // The shell parses the URL on mount ("/" means the budget view), so point
  // it at the register first — initialView alone does not survive that sync.
  window.history.replaceState(null, "", "/transactions");
  return render(
    <BudgetApp data={makeSeedBudgetData()} api={stubApi()} initialView="transactions" />
  );
}

async function goToReports() {
  fireEvent.click(screen.getByRole("button", { name: "Reports", exact: true }));
  await waitFor(() => expect(document.title).toBe("Reports - Liquid"));
}

async function goToTransactions() {
  fireEvent.click(screen.getByRole("button", { name: /^Transactions/ }));
  await waitFor(() => expect(document.title).toBe("All Transactions - Liquid"));
}

/**
 * Drill down from a Reports row into the register. Returns the focused
 * row's id and its (checked) checkbox. View switches run in a transition,
 * so every hop waits for its landing state.
 */
async function drillDownFromReports() {
  await goToReports();
  // Trends starts at the "all groups" level; drill group -> category to
  // reach the clickable transaction rows.
  for (let level = 0; level < 2; level++) {
    const drillRows = await screen.findAllByRole("row", {
      name: /Click to drill down into/,
    });
    expect(drillRows.length).toBeGreaterThan(0);
    fireEvent.click(drillRows[0]!);
  }
  const reportRows = await screen.findAllByRole("row", {
    name: /Click to view transaction in/,
  });
  expect(reportRows.length).toBeGreaterThan(0);
  fireEvent.click(reportRows[0]!);
  const box = (await screen.findByRole("checkbox", {
    checked: true,
  })) as HTMLInputElement;
  const row = box.closest("tr") as HTMLElement;
  return { rowId: row.dataset.txnId!, box, row };
}

function registerRow(rowId: string) {
  const row = document.querySelector(`tr[data-txn-id="${rowId}"]`) as HTMLElement | null;
  expect(row).not.toBeNull();
  return row!;
}

describe("register selection across view switches", () => {
  it("does not re-check an unchecked row after a Reports round-trip", async () => {
    renderApp();
    const { rowId, box } = await drillDownFromReports();

    fireEvent.click(box);
    expect(box).not.toBeChecked();

    await goToReports();
    await goToTransactions();

    expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
    const row = registerRow(rowId);
    expect(within(row).getByRole("checkbox")).not.toBeChecked();
    expect(row).not.toHaveClass("is-sel");
  });

  it("clears the focused row highlight when its checkbox is unchecked", async () => {
    renderApp();
    const { rowId, box, row } = await drillDownFromReports();
    expect(row).toHaveClass("is-sel");

    fireEvent.click(box);

    expect(box).not.toBeChecked();
    expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
    expect(registerRow(rowId)).not.toHaveClass("is-sel");
  });

  it("leaves no highlight when unchecking after a Reports round-trip", async () => {
    renderApp();
    const { rowId } = await drillDownFromReports();

    await goToReports();
    await goToTransactions();

    const row = registerRow(rowId);
    const box = within(row).getByRole("checkbox") as HTMLInputElement;
    expect(box).toBeChecked();
    fireEvent.click(box);

    expect(box).not.toBeChecked();
    expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
    expect(registerRow(rowId)).not.toHaveClass("is-sel");
  });
});
