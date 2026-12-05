"use client";

import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BudgetData } from "@ynab/logic";
import { SpendingTrendsReport } from "./SpendingTrendsReport.js";

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04"];

function makeTrendsData(): BudgetData {
  const transactions = MONTHS.flatMap((month, i) => [
    {
      id: i * 2 + 1,
      accountId: 1,
      categoryId: 10,
      date: `${month}-10`,
      payee: "Store",
      memo: "",
      amount: `${-10000 - i * 1000}`,
      status: "c" as const,
    },
    {
      id: i * 2 + 2,
      accountId: 1,
      categoryId: 11,
      date: `${month}-12`,
      payee: "Cafe",
      memo: "",
      amount: `${-5000 - i * 500}`,
      status: "c" as const,
    },
  ]);

  return {
    accounts: [
      { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Budget", balance: "0", onBudget: true, sort: 0 },
    ],
    groups: [{ id: 1, name: "Living", sort: 0, isCreditCardPayments: false }],
    categories: [
      { id: 10, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
      { id: 11, groupId: 1, name: "Dining", sort: 1, carryover: "0", goalTarget: null, linkedAccountId: null },
    ],
    assignments: [],
    transactions,
    recurring: [],
  };
}

function chartArea(container: HTMLElement): HTMLElement {
  const area = container.querySelector('[data-testid="report-chart-area"]');
  expect(area).not.toBeNull();
  return area as HTMLElement;
}

/** First clickable bar segment inside the chart. */
function segment(container: HTMLElement): SVGRectElement {
  const area = chartArea(container);
  const seg =
    area.querySelector('svg.overflow-visible rect[fill="#5b8a72"]') ??
    area.querySelector("svg.overflow-visible g g rect");
  expect(seg).not.toBeNull();
  return seg as SVGRectElement;
}

describe("spending trends ArrowUp drill navigation", () => {
  const origWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const origHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 800 });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, value: 600 });
  });

  afterAll(() => {
    if (origWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origWidth);
    if (origHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", origHeight);
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("ArrowUp walks back out one drill level at a time", () => {
    const { container, queryByText, queryByLabelText } = render(
      <SpendingTrendsReport data={makeTrendsData()} startMonth="2026-01" endMonth="2026-04" />
    );

    // Top level: no Up affordance, and ArrowUp is inert.
    expect(queryByText("↑ Up")).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).toBeNull();

    // Drill into the group, then into a category.
    fireEvent.click(segment(container));
    expect(queryByText("↑ Up")).not.toBeNull();
    expect(queryByLabelText("Filter included categories")).not.toBeNull();
    fireEvent.click(segment(container));
    expect(queryByText("↑ Up")).not.toBeNull();
    expect(queryByLabelText("Filter included categories")).toBeNull();

    // Category -> group: still drilled in, filter returns.
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).not.toBeNull();
    expect(queryByLabelText("Filter included categories")).not.toBeNull();

    // Group -> All Categories: the Up affordance disappears.
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).toBeNull();
  });

  it("leaves ArrowUp to editable fields and open dialogs", () => {
    const { container, queryByText } = render(
      <SpendingTrendsReport data={makeTrendsData()} startMonth="2026-01" endMonth="2026-04" />
    );

    fireEvent.click(segment(container));
    expect(queryByText("↑ Up")).not.toBeNull();

    // A focused text field keeps ArrowUp for caret movement.
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).not.toBeNull();
    input.remove();

    // A modal dialog owns the keyboard while it is open.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).not.toBeNull();
    dialog.remove();

    // So does an open dropdown listbox (arrow keys move its active option).
    const listbox = document.createElement("div");
    listbox.setAttribute("role", "listbox");
    document.body.appendChild(listbox);
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).not.toBeNull();
    listbox.remove();

    // Once nothing is in the way, the shortcut works again.
    fireEvent.keyDown(window, { key: "ArrowUp" });
    expect(queryByText("↑ Up")).toBeNull();
  });

  it("ignores ArrowUp with modifier keys", () => {
    const { container, queryByText } = render(
      <SpendingTrendsReport data={makeTrendsData()} startMonth="2026-01" endMonth="2026-04" />
    );

    fireEvent.click(segment(container));
    fireEvent.keyDown(window, { key: "ArrowUp", metaKey: true });
    fireEvent.keyDown(window, { key: "ArrowUp", altKey: true });
    expect(queryByText("↑ Up")).not.toBeNull();
  });
});
