"use client";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@ynab/logic";
import { Sidebar, SIDEBAR_GROUP_ORDER_STORAGE_KEY, mergeGroupOrder } from "./Sidebar.js";

describe("Sidebar logo", () => {
  it("renders the Font Awesome seedling mark in the logo badge", () => {
    const { container } = render(
      <Sidebar
        view="budget"
        setView={vi.fn()}
        accounts={[]}
        selectedAccountId={null}
        onSelectAccount={vi.fn()}
        onAddAccount={vi.fn()}
      />
    );
    const badge = container.querySelector(".y-logo");
    expect(badge).not.toBeNull();
    expect(badge?.querySelector("i.fa-solid.fa-seedling")).not.toBeNull();
  });
});

function acc(
  id: number,
  name: string,
  groupLabel: string,
  sort: number,
  onBudget = true,
  kind: Account["kind"] = "liquid"
): Account {
  return { id, name, kind, groupLabel, balance: "0", onBudget, sort };
}

const ACCOUNTS: Account[] = [
  acc(1, "TD Chequing", "Budget Accounts", 0),
  acc(2, "EQ Bank", "Budget Accounts", 1),
  acc(3, "AMEX Cobalt", "Credit Cards", 5, true, "credit"),
  acc(4, "Wealthsimple TFSA", "Investments", 2, false, "offbudget"),
  acc(5, "Home Value", "Townhouse", 3, false, "offbudget"),
];

const DEFAULT_ORDER = ["Budget Accounts", "Credit Cards", "Investments", "Townhouse"];

function renderSidebar(
  accounts: Account[],
  extra: {
    onReorderAccount?: (id: number, sort: number) => void;
    onRenameGroup?: (from: string, to: string) => void;
  } = {}
) {
  return render(
    <Sidebar
      view="budget"
      setView={vi.fn()}
      accounts={accounts}
      selectedAccountId={null}
      onSelectAccount={vi.fn()}
      onAddAccount={vi.fn()}
      {...extra}
    />
  );
}

function headerLabels(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll(".y-side-group")].map(
    (g) => g.querySelector(".y-side-head .truncate")?.textContent ?? null
  );
}

function headerRow(container: HTMLElement, label: string): HTMLElement {
  const group = [...container.querySelectorAll(".y-side-group")].find(
    (g) => g.querySelector(".y-side-head .truncate")?.textContent === label
  );
  expect(group).toBeDefined();
  const row = [...group!.children].find((c) => c.classList.contains("y-side-row"));
  expect(row).toBeDefined();
  return row as HTMLElement;
}

function accountRow(container: HTMLElement, name: string): HTMLElement {
  const label = [...container.querySelectorAll(".y-side-item .truncate")].find(
    (el) => el.textContent === name
  );
  expect(label).toBeDefined();
  const row = (label as HTMLElement).closest(".y-side-row");
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

function dragDrop(source: HTMLElement, target: HTMLElement) {
  const dt = () => ({ effectAllowed: "none", dropEffect: "none" });
  fireEvent.dragStart(source, { dataTransfer: dt() });
  fireEvent.dragOver(target, { dataTransfer: dt() });
  fireEvent.drop(target, { dataTransfer: dt() });
}

describe("mergeGroupOrder", () => {
  it("returns the defaults when nothing is stored", () => {
    expect(mergeGroupOrder(null, ["A", "B"])).toEqual(["A", "B"]);
  });

  it("keeps stored positions, appends new labels, drops stale ones", () => {
    expect(mergeGroupOrder(["B", "A", "Gone"], ["A", "B", "C"])).toEqual(["B", "A", "C"]);
  });
});

describe("Sidebar group order", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("orders groups budget-first by account sort and snapshots that order", () => {
    const { container } = renderSidebar(ACCOUNTS);
    expect(headerLabels(container)).toEqual(DEFAULT_ORDER);
    expect(JSON.parse(localStorage.getItem(SIDEBAR_GROUP_ORDER_STORAGE_KEY)!)).toEqual(
      DEFAULT_ORDER
    );
  });

  it("keeps group order when account sorts change after the snapshot", () => {
    const { container, rerender } = renderSidebar(ACCOUNTS);
    expect(headerLabels(container)).toEqual(DEFAULT_ORDER);
    // New sorts whose *default* order would lead with Credit Cards.
    const flipped = ACCOUNTS.map((a) =>
      a.groupLabel === "Credit Cards" ? { ...a, sort: 0 } : { ...a, sort: a.sort + 10 }
    );
    rerender(
      <Sidebar
        view="budget"
        setView={vi.fn()}
        accounts={flipped}
        selectedAccountId={null}
        onSelectAccount={vi.fn()}
        onAddAccount={vi.fn()}
      />
    );
    expect(headerLabels(container)).toEqual(DEFAULT_ORDER);
  });

  it("reorders groups by dragging a header onto another", () => {
    const { container } = renderSidebar(ACCOUNTS);
    const src = headerRow(container, "Credit Cards");
    const tgt = headerRow(container, "Budget Accounts");
    const dt = () => ({ effectAllowed: "none", dropEffect: "none" });
    fireEvent.dragStart(src, { dataTransfer: dt() });
    fireEvent.dragOver(tgt, { dataTransfer: dt() });
    expect(tgt.classList.contains("is-drop-target")).toBe(true);
    fireEvent.drop(tgt, { dataTransfer: dt() });
    const expected = ["Credit Cards", "Budget Accounts", "Investments", "Townhouse"];
    expect(headerLabels(container)).toEqual(expected);
    expect(JSON.parse(localStorage.getItem(SIDEBAR_GROUP_ORDER_STORAGE_KEY)!)).toEqual(expected);
    expect(container.querySelector(".is-drop-target")).toBeNull();
  });

  it("reordering accounts within a group does not move the groups", () => {
    localStorage.setItem(
      SIDEBAR_GROUP_ORDER_STORAGE_KEY,
      JSON.stringify(["Townhouse", "Investments", "Credit Cards", "Budget Accounts"])
    );
    const onReorderAccount = vi.fn();
    const { container } = renderSidebar(ACCOUNTS, { onReorderAccount });
    // Stored order wins over what the account sorts imply.
    expect(headerLabels(container)).toEqual([
      "Townhouse",
      "Investments",
      "Credit Cards",
      "Budget Accounts",
    ]);
    dragDrop(accountRow(container, "EQ Bank"), accountRow(container, "TD Chequing"));
    // The accounts did reorder…
    expect(onReorderAccount).toHaveBeenCalledWith(2, 0);
    expect(onReorderAccount).toHaveBeenCalledWith(1, 1);
    // …but the groups stayed put.
    expect(headerLabels(container)).toEqual([
      "Townhouse",
      "Investments",
      "Credit Cards",
      "Budget Accounts",
    ]);
  });

  it("ignores an account dropped on a group header", () => {
    const onReorderAccount = vi.fn();
    const { container } = renderSidebar(ACCOUNTS, { onReorderAccount });
    const src = accountRow(container, "EQ Bank");
    const tgt = headerRow(container, "Investments");
    const dt = () => ({ effectAllowed: "none", dropEffect: "none" });
    fireEvent.dragStart(src, { dataTransfer: dt() });
    fireEvent.dragOver(tgt, { dataTransfer: dt() });
    expect(tgt.classList.contains("is-drop-target")).toBe(false);
    fireEvent.drop(tgt, { dataTransfer: dt() });
    expect(onReorderAccount).not.toHaveBeenCalled();
    expect(headerLabels(container)).toEqual(DEFAULT_ORDER);
  });

  it("ignores a group dropped on an account row", () => {
    const { container } = renderSidebar(ACCOUNTS);
    const src = headerRow(container, "Investments");
    const tgt = accountRow(container, "EQ Bank");
    const dt = () => ({ effectAllowed: "none", dropEffect: "none" });
    fireEvent.dragStart(src, { dataTransfer: dt() });
    fireEvent.dragOver(tgt, { dataTransfer: dt() });
    expect(tgt.classList.contains("is-drop-target")).toBe(false);
    fireEvent.drop(tgt, { dataTransfer: dt() });
    expect(headerLabels(container)).toEqual(DEFAULT_ORDER);
    expect(JSON.parse(localStorage.getItem(SIDEBAR_GROUP_ORDER_STORAGE_KEY)!)).toEqual(
      DEFAULT_ORDER
    );
  });

  it("carries the group order slot across a rename", () => {
    const onRenameGroup = vi.fn();
    const { container, rerender } = renderSidebar(ACCOUNTS, { onRenameGroup });
    fireEvent.click(screen.getByRole("button", { name: "Rename group Credit Cards" }));
    expect(screen.getByText("Rename Group")).not.toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Cards" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onRenameGroup).toHaveBeenCalledWith("Credit Cards", "Cards");
    // Parent applies the rename by relabelling the accounts.
    const renamed = ACCOUNTS.map((a) =>
      a.groupLabel === "Credit Cards" ? { ...a, groupLabel: "Cards" } : a
    );
    rerender(
      <Sidebar
        view="budget"
        setView={vi.fn()}
        accounts={renamed}
        selectedAccountId={null}
        onSelectAccount={vi.fn()}
        onAddAccount={vi.fn()}
        onRenameGroup={onRenameGroup}
      />
    );
    expect(headerLabels(container)).toEqual(["Budget Accounts", "Cards", "Investments", "Townhouse"]);
  });
});
