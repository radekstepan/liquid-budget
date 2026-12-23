import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AccountModal, RecurringModal, TransactionModal } from "../src/Modals.js";
import type { Account, Category } from "@ynab/logic";
import {
  pickFromOpenDropdownByValue,
  pickFromOpenSearchableByValue,
  pickPlaceholderSearchableByIndexByValue,
} from "./dropdown.js";

const accounts: Account[] = [
  { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Liquid", balance: "10000", onBudget: true, sort: 0 },
  { id: 2, name: "AMEX", kind: "credit", groupLabel: "Credit Cards", balance: "-5000", onBudget: true, sort: 1 },
  { id: 10, name: "Susie", kind: "split", groupLabel: "Budget Accounts", balance: "0", onBudget: true, sort: 2 },
  { id: 11, name: "Parents", kind: "split", groupLabel: "Budget Accounts", balance: "0", onBudget: true, sort: 3 },
];

const categories: Category[] = [
  { id: 10, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
  { id: 11, groupId: 1, name: "Rent", sort: 1, carryover: "0", goalTarget: null, linkedAccountId: null },
];

function amountInput() {
  return screen.getByPlaceholderText("0.00");
}

describe("split-bill account hints in transaction modals", () => {
  it("shows who paid whom on a split-bill account's own outflows and inflows", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={10}
        onClose={() => {}}
        onSave={() => {}}
      />
    );

    fireEvent.change(amountInput(), { target: { value: "-42.50" } });
    expect(screen.getByText("Susie paid for you")).toBeInTheDocument();

    fireEvent.change(amountInput(), { target: { value: "42.50" } });
    expect(screen.getByText("You paid for Susie")).toBeInTheDocument();

    fireEvent.change(amountInput(), { target: { value: "0" } });
    expect(screen.queryByText(/paid for/i)).not.toBeInTheDocument();
  });

  it("shows no hint on a normal account", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={1}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    fireEvent.change(amountInput(), { target: { value: "-42.50" } });
    expect(screen.queryByText(/paid for/i)).not.toBeInTheDocument();
  });

  it("shows the hint when the selected account is changed to a split-bill account", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={1}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    pickFromOpenSearchableByValue(/account/i, "11");
    fireEvent.change(amountInput(), { target: { value: "25" } });
    expect(screen.getByText("You paid for Parents")).toBeInTheDocument();
  });

  it("explains transfers TO a split-bill account from a normal account", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={1}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    pickFromOpenSearchableByValue(/transfer to/i, "10");

    fireEvent.change(amountInput(), { target: { value: "-100" } });
    expect(screen.getByText("You paid for Susie")).toBeInTheDocument();

    fireEvent.change(amountInput(), { target: { value: "100" } });
    expect(screen.getByText("Susie paid for you")).toBeInTheDocument();
  });

  it("explains transfers FROM a split-bill account", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={10}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
    pickFromOpenSearchableByValue(/transfer to/i, "1");

    fireEvent.change(amountInput(), { target: { value: "-100" } });
    expect(screen.getByText("Susie paid for you")).toBeInTheDocument();

    fireEvent.change(amountInput(), { target: { value: "100" } });
    expect(screen.getByText("You paid for Susie")).toBeInTheDocument();
  });

  it("shows the hint under a split child transfer to a split-bill account", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={1}
        initialMode="split"
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    pickPlaceholderSearchableByIndexByValue(/category or transfer…/i, 0, "transfer:10");
    fireEvent.change(screen.getByLabelText("Sub-transaction 1 amount"), {
      target: { value: "-25" },
    });
    const hint = screen.getByText("You paid for Susie");
    expect(hint).toBeInTheDocument();
    // Single-line chip aligned to the right edge of the amount field.
    expect(hint.className).toContain("whitespace-nowrap");
    expect(hint.parentElement?.className).toContain("justify-end");
  });

  it("shows the destination hint on a split child transfer when the source is also split-bill", () => {
    render(
      <TransactionModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={11}
        initialMode="split"
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    pickPlaceholderSearchableByIndexByValue(/category or transfer…/i, 0, "transfer:10");
    fireEvent.change(screen.getByLabelText("Sub-transaction 1 amount"), {
      target: { value: "-25" },
    });
    expect(screen.getByText("You paid for Susie")).toBeInTheDocument();
  });

  it("shows the hint in the recurring transaction add/edit modal too", () => {
    render(
      <RecurringModal
        accounts={accounts}
        categories={categories}
        defaultAccountId={11}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    fireEvent.change(amountInput(), { target: { value: "-75" } });
    expect(screen.getByText("Parents paid for you")).toBeInTheDocument();
  });
});

describe("split-bill account type in AccountModal", () => {
  it("offers Split Bills as an on-budget account type", () => {
    const onSave = vi.fn();
    render(<AccountModal onClose={() => {}} onSave={onSave} />);
    fireEvent.change(screen.getByRole("textbox", { name: /name/i }), {
      target: { value: "Parents" },
    });
    pickFromOpenDropdownByValue(/type/i, "split");
    fireEvent.click(screen.getByRole("button", { name: /^add account$/i }));
    expect(onSave).toHaveBeenCalledWith({
      name: "Parents",
      kind: "split",
      groupLabel: "Budget Accounts",
      balance: 0,
      onBudget: true,
      notes: "",
    });
  });
});

describe("split-bill accounts in the sidebar", () => {
  it("counts split-bill accounts alongside liquid accounts in totals", async () => {
    const { Sidebar } = await import("../src/Sidebar.js");
    render(
      <Sidebar
        view="budget"
        setView={() => {}}
        accounts={[
          { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Budget Accounts", balance: "100000", onBudget: true, sort: 0 },
          { id: 2, name: "Susie", kind: "split", groupLabel: "Budget Accounts", balance: "50000", onBudget: true, sort: 1 },
        ]}
        selectedAccountId={null}
        onSelectAccount={() => {}}
        onAddAccount={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: /^transactions/i })).toHaveTextContent("$1,500.00");
    expect(screen.getByText("Liquid Accounts").parentElement).toHaveTextContent("$1,500.00");
  });
});
