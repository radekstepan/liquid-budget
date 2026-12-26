import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { ReconcileModal } from "../src/ReconcileModal.js";
import type { Account, Category, CategoryGroup, Transaction } from "@ynab/logic";
import { openSearchable } from "./dropdown.js";

vi.mock("@ynab/logic", async () => {
  const actual = await vi.importActual<typeof import("@ynab/logic")>("@ynab/logic");
  return { ...actual, todayISO: () => "2026-08-28" };
});

const account: Pick<Account, "id" | "name" | "lastReconciledAt" | "lastReconciledBalance"> = {
  id: 7,
  name: "Chequing",
  lastReconciledAt: null,
  lastReconciledBalance: null,
};

// 3 cleared sum to 85050, 10 reconciled sum to 40000, 2 uncleared sum to -5000
// Reconcile assumes all are cleared → workingBalance = 120050 (125050 - 5000),
// and the 2 uncleared rows fold into the cleared count (3 + 2 = 5).
const transactions: Transaction[] = [
  { id: 1, accountId: 7, categoryId: 10, date: "2026-06-01", payee: "C1", memo: "", amount: "50000", status: "c" },
  { id: 2, accountId: 7, categoryId: 10, date: "2026-06-02", payee: "C2", memo: "", amount: "25000", status: "c" },
  { id: 3, accountId: 7, categoryId: 10, date: "2026-06-03", payee: "C3", memo: "", amount: "10050", status: "c" },
  ...Array.from({ length: 10 }, (_, i) => ({
    id: 10 + i,
    accountId: 7,
    categoryId: 10,
    date: "2026-05-01",
    payee: `R${i}`,
    memo: "",
    amount: "4000",
    status: "r" as const,
  })),
  { id: 20, accountId: 7, categoryId: 10, date: "2026-06-10", payee: "U1", memo: "", amount: "-2500", status: "u" },
  { id: 21, accountId: 7, categoryId: 10, date: "2026-06-11", payee: "U2", memo: "", amount: "-2500", status: "u" },
];

const groups: CategoryGroup[] = [
  { id: 1, name: "Everyday", sort: 0, isCreditCardPayments: false },
  { id: 2, name: "Credit Cards", sort: 1, isCreditCardPayments: true },
];

const categories: Category[] = [
  { id: 10, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
  { id: 11, groupId: 1, name: "Rent", sort: 1, carryover: "0", goalTarget: null, linkedAccountId: null },
  { id: 12, groupId: 2, name: "AMEX", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
];

function renderModal(overrides: Partial<Parameters<typeof ReconcileModal>[0]> = {}) {
  const onClose = vi.fn();
  const onReconcile = vi.fn(async () => {});
  const onUnreconcile = vi.fn(async () => {});
  const view = render(
    <ReconcileModal
      account={account}
      transactions={transactions}
      categories={categories}
      groups={groups}
      onClose={onClose}
      onReconcile={onReconcile}
      onUnreconcile={onUnreconcile}
      {...overrides}
    />
  );
  return { onClose, onReconcile, onUnreconcile, view };
}

describe("ReconcileModal", () => {
  it("shows the three summary stats, assuming uncleared rows are cleared", () => {
    renderModal();
    expect(screen.getByText("Working Balance")).toBeInTheDocument();
    expect(screen.getByText("$1,200.50")).toBeInTheDocument();
    expect(screen.getByText(/5 cleared \+ reconciled/)).toBeInTheDocument();
    expect(screen.getByText("Uncleared")).toBeInTheDocument();
    expect(screen.getByText("0 not yet on a statement")).toBeInTheDocument();
    expect(screen.getByText("Last Reconciled")).toBeInTheDocument();
    expect(screen.getByText("never")).toBeInTheDocument();
  });

  it("shows 'never' for Last Reconciled value when lastReconciledBalance is null", () => {
    renderModal();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows the statement date field defaulting to today with type=date", () => {
    renderModal();
    const dateInput = screen.getByPlaceholderText("YYYY-MM-DD");
    expect(dateInput).toHaveValue("2026-08-28");
    expect(dateInput).toHaveAttribute("type", "date");
  });

  it("disables Reconcile when statement date is invalid (BUG-27)", () => {
    const { onReconcile } = renderModal();
    const dateInput = screen.getByPlaceholderText("YYYY-MM-DD");
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeEnabled();

    // Invalid date string
    fireEvent.change(dateInput, { target: { value: "June statement" } });
    expect(reconcile).toBeDisabled();
    fireEvent.click(reconcile);
    expect(onReconcile).not.toHaveBeenCalled();

    // Empty date
    fireEvent.change(dateInput, { target: { value: "" } });
    expect(reconcile).toBeDisabled();

    // Restore valid date
    fireEvent.change(dateInput, { target: { value: "2026-08-28" } });
    expect(reconcile).toBeEnabled();
  });

  it("adjusts statement date with keyboard shortcuts (BUG-27)", () => {
    renderModal();
    const dateInput = screen.getByPlaceholderText("YYYY-MM-DD");
    fireEvent.keyDown(dateInput, { key: "+" });
    expect(dateInput).toHaveValue("2026-08-29");
    fireEvent.keyDown(dateInput, { key: "-" });
    expect(dateInput).toHaveValue("2026-08-28");
  });

  it("shows the balanced banner and enables Reconcile when statement matches working balance", async () => {
    const { onReconcile } = renderModal();
    expect(screen.getByText("Balanced — ready to reconcile")).toBeInTheDocument();
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeEnabled();
    await act(async () => {
      fireEvent.click(reconcile);
    });
    expect(onReconcile).toHaveBeenCalledWith({
      accountId: 7,
      statementBalance: 120050,
      statementDate: "2026-08-28",
      adjustmentCategoryId: null,
      expectedWorkingBalance: 120050,
    });
  });

  it("shows the difference and disables Reconcile until armed when the statement differs", () => {
    const { onReconcile } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });

    expect(screen.getByText("Difference: -$200.50")).toBeInTheDocument();
    expect(screen.getByText("Absorb the difference")).toBeInTheDocument();
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeDisabled();
    expect(onReconcile).not.toHaveBeenCalled();
  });

  it("enables Reconcile with the chosen adjustment category after arming", async () => {
    const { onReconcile } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });

    const arm = screen.getByRole("button", { name: /mark for adjustment/i });
    expect(arm).toBeEnabled();
    fireEvent.click(arm);
    expect(screen.getByRole("button", { name: /will create adjustment/i })).toBeInTheDocument();

    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeEnabled();
    await act(async () => {
      fireEvent.click(reconcile);
    });
    expect(onReconcile).toHaveBeenCalledWith({
      accountId: 7,
      statementBalance: 100000,
      statementDate: "2026-08-28",
      adjustmentCategoryId: 10,
      expectedWorkingBalance: 120050,
    });
  });

  it("renders the adjustment category search input in the field position with group headings", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "1000" } });

    const input = openSearchable(/category/i);
    const list = screen.getByRole("listbox");
    expect(within(list).getByText("Everyday")).toBeInTheDocument();
    expect(list).not.toContainElement(input);
    expect(input).toHaveFocus();
  });

  it("resets the armed state when the statement input changes again", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /mark for adjustment/i }));
    expect(screen.getByRole("button", { name: /^reconcile$/i })).toBeEnabled();

    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1100" },
    });
    expect(screen.getByRole("button", { name: /^reconcile$/i })).toBeDisabled();
  });

  it("shows a signed difference for a positive diff", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1400" },
    });
    expect(screen.getByText("Difference: +$199.50")).toBeInTheDocument();
  });

  it("excludes credit-card payment categories from the adjustment dropdown", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });
    openSearchable(/category/i);
    const list = screen.getByRole("listbox");
    const optionEls = within(list).getAllByRole("option") as HTMLButtonElement[];
    const labels = optionEls.map(
      (o) => o.querySelector(".y-dropdown-item-label")?.textContent ?? ""
    );
    expect(labels).toEqual(["Groceries", "Rent"]);
  });

  it("aligns the arm button with the category field bottom edge", () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });
    // The row uses items-end and Field carries mb-3: without a matching
    // bottom margin the button sinks a full label-margin below the select.
    expect(screen.getByRole("button", { name: /mark for adjustment/i })).toHaveClass("mb-3");
  });

  it("shows 'No categories available' and disables arming when no eligible category exists", () => {
    renderModal({ categories: [categories[2]!] });
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000" },
    });
    expect(screen.getByText("No categories available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /mark for adjustment/i })).toBeDisabled();
  });

  it("allows an expression in the statement balance field", async () => {
    const { onReconcile } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "1000 + 200.50" },
    });
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeEnabled();
    await act(async () => {
      fireEvent.click(reconcile);
    });
    expect(onReconcile).toHaveBeenCalledWith({
      accountId: 7,
      statementBalance: 120050,
      statementDate: "2026-08-28",
      adjustmentCategoryId: null,
      expectedWorkingBalance: 120050,
    });
  });

  it("calls onUnreconcile when the undo link is clicked", () => {
    const { onUnreconcile } = renderModal({
      account: {
        ...account,
        lastReconciledAt: "2026-06-01",
        lastReconciledBalance: 120000,
      },
    });
    expect(screen.getByText(/already reconciled/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /undo the last reconciliation/i }));
    expect(onUnreconcile).toHaveBeenCalledWith(7);
  });

  it("hides the undo notice when onUnreconcile is not provided", () => {
    renderModal({
      account: { ...account, lastReconciledAt: "2026-06-01", lastReconciledBalance: 1200 },
      onUnreconcile: undefined,
    });
    expect(screen.queryByText(/already reconciled/i)).not.toBeInTheDocument();
  });

  it("disables the Reconcile button while busy", () => {
    renderModal({ busy: true });
    expect(screen.getByRole("button", { name: /^reconcile$/i })).toBeDisabled();
  });

  it("calls onClose from Cancel", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("submits statementDate with a past date when the user changes it", async () => {
    const { onReconcile } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("YYYY-MM-DD"), {
      target: { value: "2026-07-31" },
    });
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    expect(reconcile).toBeEnabled();
    await act(async () => {
      fireEvent.click(reconcile);
    });
    expect(onReconcile).toHaveBeenCalledWith({
      accountId: 7,
      statementBalance: 120050,
      statementDate: "2026-07-31",
      adjustmentCategoryId: null,
      expectedWorkingBalance: 120050,
    });
  });

  it("BUG-17: catches submission error with fresh state, updates working balance, and shows notice", async () => {
    const freshState = {
      accountId: 7,
      accountName: "Chequing",
      workingBalance: 135050,
      unclearedTotal: 0,
      unclearedCount: 0,
      clearedCount: 4,
      reconciledCount: 10,
      lastReconciledAt: null,
      lastReconciledBalance: null,
    };
    const onReconcile = vi.fn().mockRejectedValueOnce({
      status: 422,
      message: "Account balance changed",
      state: freshState,
    });

    renderModal({ onReconcile });
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    fireEvent.click(reconcile);

    expect(await screen.findByText(/Account transactions changed since this modal was opened/)).toBeInTheDocument();
    expect(screen.getByText("$1,350.50")).toBeInTheDocument();
    expect(screen.getByText("Difference: -$150.00")).toBeInTheDocument();
  });

  it("BUG-17: fetches fresh state on submission failure when onFetchState is provided", async () => {
    const freshState = {
      accountId: 7,
      accountName: "Chequing",
      workingBalance: 140000,
      unclearedTotal: 0,
      unclearedCount: 0,
      clearedCount: 5,
      reconciledCount: 10,
      lastReconciledAt: null,
      lastReconciledBalance: null,
    };
    const onReconcile = vi.fn().mockRejectedValueOnce(new Error("Request failed (422)"));
    const onFetchState = vi.fn().mockResolvedValueOnce(freshState);

    renderModal({ onReconcile, onFetchState });
    const reconcile = screen.getByRole("button", { name: /^reconcile$/i });
    fireEvent.click(reconcile);

    expect(await screen.findByText(/Account transactions changed since this modal was opened/)).toBeInTheDocument();
    expect(onFetchState).toHaveBeenCalledWith(7, "2026-08-28");
    expect(screen.getByText("$1,400.00")).toBeInTheDocument();
  });
});
