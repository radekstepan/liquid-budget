import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CsvExportModal } from "../src/CsvExportModal.js";
import type { Account, Category, CategoryGroup, Transaction } from "@ynab/logic";
import { openDropdown } from "./dropdown.js";

const accounts: Account[] = [
  { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Liquid", balance: "0", onBudget: true, sort: 0 },
  { id: 4, name: "Susie", kind: "liquid", groupLabel: "Liquid", balance: "0", onBudget: true, sort: 1 },
];

const groups: CategoryGroup[] = [
  { id: 1, name: "Needs", sort: 0, isCreditCardPayments: false },
];

const categories: Category[] = [
  { id: 11, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
];

const transactions: Transaction[] = [
  { id: 1, accountId: 1, categoryId: 11, date: "2026-05-26", payee: "IGA", memo: "", amount: "-1956", status: "c" },
  { id: 2, accountId: 1, categoryId: 11, date: "2026-05-27", payee: "IGA", memo: "", amount: "-1824", status: "c" },
  {
    id: 3,
    accountId: 1,
    transferAccountId: 4,
    categoryId: null,
    date: "2026-06-01",
    payee: "Transfer : Susie",
    memo: "Canco",
    amount: "-375",
    status: "c",
  },
];

function renderModal(defaultAccountId: number | null, onExport = vi.fn()) {
  return render(
    <CsvExportModal
      accounts={accounts}
      transactions={transactions}
      categories={categories}
      groups={groups}
      defaultAccountId={defaultAccountId}
      onClose={() => {}}
      onExport={onExport}
    />
  );
}

describe("CsvExportModal", () => {
  it("defaults the picker to the current view account and exports its register", () => {
    const onExport = vi.fn();
    renderModal(4, onExport);

    expect(screen.getByRole("button", { name: /export account/i })).toHaveTextContent("Susie");
    expect(screen.getByText(/exports 1 row in ynab4 register format/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    expect(onExport).toHaveBeenCalledTimes(1);
    const [fileName, csv] = onExport.mock.calls[0] as [string, string];
    expect(fileName).toBe("Susie-Register.csv");
    expect(csv).toContain("Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,");
    expect(csv).toContain("Transfer : Chequing");
  });

  it("falls back to the first account when there is no current view", () => {
    renderModal(null);
    expect(screen.getByRole("button", { name: /export account/i })).toHaveTextContent("Chequing");
    expect(screen.getByText(/exports 3 rows in ynab4 register format/i)).toBeInTheDocument();
  });

  it("switching accounts updates the row count and the export", () => {
    const onExport = vi.fn();
    renderModal(null, onExport);

    openDropdown(/export account/i);
    fireEvent.click(screen.getByRole("option", { name: "Susie" }));

    expect(screen.getByText(/exports 1 row in ynab4 register format/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    expect(onExport.mock.calls[0]![0]).toBe("Susie-Register.csv");
  });

  it("skips archived accounts in the picker and as the default", () => {
    const archived: Account = {
      id: 9,
      name: "Old",
      kind: "liquid",
      groupLabel: "Liquid",
      balance: "0",
      onBudget: true,
      sort: 2,
      archived: true,
    };
    render(
      <CsvExportModal
        accounts={[...accounts, archived]}
        transactions={transactions}
        categories={categories}
        groups={groups}
        defaultAccountId={9}
        onClose={() => {}}
        onExport={() => {}}
      />
    );
    // The archived default is ignored in favour of the first usable account.
    expect(screen.getByRole("button", { name: /export account/i })).toHaveTextContent("Chequing");
    openDropdown(/export account/i);
    expect(screen.queryByRole("option", { name: "Old" })).not.toBeInTheDocument();
  });

  it("cancels without exporting", () => {
    const onClose = vi.fn();
    const onExport = vi.fn();
    render(
      <CsvExportModal
        accounts={accounts}
        transactions={transactions}
        categories={categories}
        groups={groups}
        defaultAccountId={1}
        onClose={onClose}
        onExport={onExport}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
  });
});
