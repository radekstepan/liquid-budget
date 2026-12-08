"use client";

import { fireEvent, render, screen, within } from "@testing-library/react";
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

function renderTransactions() {
  // The shell parses the URL on mount ("/" means the budget view), so point
  // it at the register first — initialView alone does not survive that sync.
  window.history.replaceState(null, "", "/transactions");
  return render(
    <BudgetApp data={makeSeedBudgetData()} api={stubApi()} initialView="transactions" />
  );
}

describe("row highlight under edit modal", () => {
  it("highlights a clicked transaction row like a checked row, without checking it", () => {
    const { container } = renderTransactions();
    const rows = container.querySelectorAll("tr[data-txn-id]");
    expect(rows.length).toBeGreaterThan(1);
    const row = rows[0] as HTMLElement;
    const sibling = rows[1] as HTMLElement;

    fireEvent.click(row);

    // The edit modal opened for the clicked row.
    expect(screen.getByText("Edit Transaction")).toBeInTheDocument();
    // Highlighted exactly like a checked row …
    expect(row).toHaveClass("y-row--selected");
    expect(row).toHaveClass("is-sel");
    // … but the checkbox stays unchecked, and siblings stay plain.
    expect(within(row).getByRole("checkbox")).not.toBeChecked();
    expect(sibling).not.toHaveClass("is-sel");

    // Closing the modal clears the highlight again.
    fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
    expect(screen.queryByText("Edit Transaction")).not.toBeInTheDocument();
    expect(row).not.toHaveClass("is-sel");
  });

  it("highlights a clicked scheduled row like a checked row, without checking it", () => {
    renderTransactions();
    const boxes = screen.getAllByRole("checkbox", {
      name: /Select scheduled transaction/,
    });
    expect(boxes.length).toBeGreaterThan(1);
    const row = boxes[0]!.closest("tr") as HTMLElement;
    const sibling = boxes[1]!.closest("tr") as HTMLElement;

    fireEvent.click(row);

    // The recurring edit modal opened for the clicked row.
    expect(screen.getByText("Edit Recurring Transaction")).toBeInTheDocument();
    // Highlighted exactly like a checked row …
    expect(row).toHaveClass("y-row--selected");
    expect(row).toHaveClass("is-sel");
    // … but the checkbox stays unchecked, and siblings stay plain.
    expect(within(row).getByRole("checkbox")).not.toBeChecked();
    expect(sibling).not.toHaveClass("is-sel");

    // Closing the modal clears the highlight again.
    fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
    expect(screen.queryByText("Edit Recurring Transaction")).not.toBeInTheDocument();
    expect(row).not.toHaveClass("is-sel");
  });
});
