"use client";

import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetData, NetWorthPoint, SurplusMonthPoint } from "@ynab/logic";
import { NetWorthReport } from "./NetWorthReport.js";
import { SurplusReport } from "./SurplusReport.js";
import { SpendingTrendsReport } from "./SpendingTrendsReport.js";
import { ReportsView } from "./ReportsView.js";

function makeSurplusPoints(months: string[]): SurplusMonthPoint[] {
  return months.map((month, i) => ({
    month,
    income: 200000,
    outflow: 100000 + i * 1000,
    surplus: 100000 - i * 1000,
  }));
}

function makeNetWorthPoints(months: string[]): NetWorthPoint[] {
  return months.map((month, i) => ({
    month,
    assets: 500000 + i * 10000,
    debts: -100000,
    net: 400000 + i * 10000,
  }));
}

function makeTrendsData(months: string[]): BudgetData {
  return {
    accounts: [
      { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Budget", balance: "0", onBudget: true, sort: 0 },
    ],
    groups: [{ id: 1, name: "Living", sort: 0, isCreditCardPayments: false }],
    categories: [
      { id: 10, groupId: 1, name: "Groceries", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
    ],
    assignments: [],
    transactions: months.map((m, i) => ({
      id: i + 1,
      accountId: 1,
      categoryId: 10,
      date: `${m}-10`,
      payee: "Store",
      memo: "",
      amount: `${-10000 - i * 1000}`,
      status: "c" as const,
    })),
    recurring: [],
  };
}

/** Chart container carrying the drag-select handlers. */
function chartArea(container: HTMLElement): HTMLElement {
  const area = container.querySelector('[data-testid="report-chart-area"]');
  expect(area).not.toBeNull();
  return area as HTMLElement;
}

function drag(area: HTMLElement, fromX: number, toX: number) {
  fireEvent.mouseDown(area, { clientX: fromX, button: 0 });
  fireEvent.mouseMove(window, { clientX: toX });
  fireEvent.mouseUp(window);
}

describe("report chart range drag-select", () => {
  const origWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const origHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

  beforeAll(() => {
    // jsdom reports zero sizes; give the charts a real layout box
    // (800x600, container left edge at viewport x=0 so clientX maps
    // directly onto chart coordinates).
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      value: 600,
    });
  });

  afterAll(() => {
    if (origWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origWidth);
    if (origHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", origHeight);
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("cash flow drag commits the min/max months under the drag", () => {
    const onRangeChange = vi.fn();
    const { container } = render(
      <SurplusReport
        points={makeSurplusPoints(["2026-01", "2026-02", "2026-03", "2026-04"])}
        onRangeChange={onRangeChange}
      />
    );
    // padL=64, colW=179.5: x=100 -> idx 0, x=500 -> idx 2.
    drag(chartArea(container), 100, 500);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange).toHaveBeenCalledWith("2026-01", "2026-03");
  });

  it("cash flow right-to-left drag still commits chronological min/max", () => {
    const onRangeChange = vi.fn();
    const { container } = render(
      <SurplusReport
        points={makeSurplusPoints(["2026-01", "2026-02", "2026-03", "2026-04"])}
        onRangeChange={onRangeChange}
      />
    );
    drag(chartArea(container), 500, 100);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange).toHaveBeenCalledWith("2026-01", "2026-03");
  });

  it("cash flow plain click does not change the range", () => {
    const onRangeChange = vi.fn();
    const { container } = render(
      <SurplusReport
        points={makeSurplusPoints(["2026-01", "2026-02", "2026-03", "2026-04"])}
        onRangeChange={onRangeChange}
      />
    );
    const area = chartArea(container);
    fireEvent.mouseDown(area, { clientX: 100, button: 0 });
    fireEvent.mouseUp(window);
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  it("cash flow shows the selection band mid-drag and clears it on drop", () => {
    const { container } = render(
      <SurplusReport points={makeSurplusPoints(["2026-01", "2026-02", "2026-03", "2026-04"])} />
    );
    const area = chartArea(container);
    expect(container.querySelector('[data-testid="range-selection"]')).toBeNull();
    fireEvent.mouseDown(area, { clientX: 100, button: 0 });
    fireEvent.mouseMove(window, { clientX: 500 });
    expect(container.querySelector('[data-testid="range-selection"]')).not.toBeNull();
    fireEvent.mouseUp(window);
    expect(container.querySelector('[data-testid="range-selection"]')).toBeNull();
  });

  it("net worth drag commits the min/max months under the drag", () => {
    const onRangeChange = vi.fn();
    const { container } = render(
      <NetWorthReport
        points={makeNetWorthPoints(["2026-01", "2026-02", "2026-03", "2026-04"])}
        onRangeChange={onRangeChange}
      />
    );
    // Point chart: padL=64, stride=239.3: x=100 -> idx 0, x=620 -> idx 2.
    drag(chartArea(container), 100, 620);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange).toHaveBeenCalledWith("2026-01", "2026-03");
  });

  it("net worth drag clamps to the first/last month past the edges", () => {
    const onRangeChange = vi.fn();
    const { container } = render(
      <NetWorthReport
        points={makeNetWorthPoints(["2026-01", "2026-02", "2026-03", "2026-04"])}
        onRangeChange={onRangeChange}
      />
    );
    drag(chartArea(container), -50, 2000);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange).toHaveBeenCalledWith("2026-01", "2026-04");
  });

  it("spending trends drag commits the min/max months without drilling in", () => {
    const onRangeChange = vi.fn();
    const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
    const { container, queryByText } = render(
      <SpendingTrendsReport
        data={makeTrendsData(months)}
        startMonth="2026-01"
        endMonth="2026-04"
        onRangeChange={onRangeChange}
      />
    );
    // padL=58, colW=181: x=100 -> idx 0, x=500 -> idx 2.
    drag(chartArea(container), 100, 500);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange).toHaveBeenCalledWith("2026-01", "2026-03");
    // Still at the top level: no drill-down happened on drop.
    expect(queryByText("↑ Up")).toBeNull();
  });

  it("spending trends swallows the click after a drag but keeps later clicks", async () => {
    const months = ["2026-01", "2026-02", "2026-03", "2026-04"];
    const { container, queryByText } = render(
      <SpendingTrendsReport
        data={makeTrendsData(months)}
        startMonth="2026-01"
        endMonth="2026-04"
        onRangeChange={() => {}}
      />
    );
    const area = chartArea(container);
    drag(area, 100, 500);
    // The release target fires click right after mouseup in a real browser;
    // that click must not drill into the bar's segment.
    const seg = area.querySelector('svg.overflow-visible rect[fill="#5b8a72"]')
      ?? area.querySelector("svg.overflow-visible g g rect");
    expect(seg).not.toBeNull();
    fireEvent.click(seg!);
    expect(queryByText("↑ Up")).toBeNull();
    // Once the suppression window passes, clicking drills again.
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(seg!);
    expect(queryByText("↑ Up")).not.toBeNull();
  });

  it("reports view drag on spending trends updates the From-To selectors", () => {
    // Past-year months so the default range never depends on today's date.
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { container, getByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("January");
    expect(getByRole("button", { name: /to month/i }).textContent).toContain("April");
    // x=300 -> idx 1 (Feb), x=700 -> idx 3 (Apr).
    drag(chartArea(container), 300, 700);
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("February");
    expect(getByRole("button", { name: /to month/i }).textContent).toContain("April");
  });

  it("reports view drag on cash flow updates the From-To selectors", () => {
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { container, getByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    fireEvent.click(getByRole("button", { name: "Cash Flow", exact: true }));
    // padL=64, colW=179.5: x=100 -> idx 0 (Jan), x=500 -> idx 2 (Mar).
    drag(chartArea(container), 100, 500);
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("January");
    expect(getByRole("button", { name: /to month/i }).textContent).toContain("March");
  });

  it("hides the reset link while the range covers everything", () => {
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { queryByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    expect(queryByRole("button", { name: "Show All Months" })).toBeNull();
  });

  it("shows the reset link after a drag and restores the full range on click", () => {
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { container, getByRole, queryByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    // x=300 -> idx 1 (Feb), x=700 -> idx 3 (Apr).
    drag(chartArea(container), 300, 700);
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("February");
    const reset = getByRole("button", { name: "Show All Months" });
    // The link sits before the From filter in the toolbar row.
    const fromMonth = getByRole("button", { name: /from month/i });
    expect(reset.compareDocumentPosition(fromMonth) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(reset);
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("January");
    expect(getByRole("button", { name: /to month/i }).textContent).toContain("April");
    expect(queryByRole("button", { name: "Show All Months" })).toBeNull();
  });

  it("shows the reset link after a selector change and resets on click", () => {
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { getByRole, queryByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    fireEvent.click(getByRole("button", { name: /from month/i }));
    const feb = document.querySelector('.y-dropdown [data-value="1"]');
    expect(feb).not.toBeNull();
    fireEvent.click(feb!);
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("February");
    fireEvent.click(getByRole("button", { name: "Show All Months" }));
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("January");
    expect(queryByRole("button", { name: "Show All Months" })).toBeNull();
  });

  it("restores the From-To range from the URL on mount", () => {
    window.history.replaceState(null, "", "/reports?from=2025-02&to=2025-03");
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { getByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    expect(getByRole("button", { name: /from month/i }).textContent).toContain("February");
    expect(getByRole("button", { name: /to month/i }).textContent).toContain("March");
    expect(getByRole("button", { name: "Show All Months" })).not.toBeNull();
  });

  it("publishes range changes through onRangeChange", () => {
    const onRangeChange = vi.fn();
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { getByRole } = render(
      <ReportsView
        data={makeTrendsData(months)}
        month="2025-02"
        onRangeChange={onRangeChange}
      />
    );
    // Mount publishes the current range so a reload has something to restore.
    expect(onRangeChange).toHaveBeenLastCalledWith("2025-01", "2025-04");

    fireEvent.click(getByRole("button", { name: /from month/i }));
    const feb = document.querySelector('.y-dropdown [data-value="1"]');
    expect(feb).not.toBeNull();
    fireEvent.click(feb!);
    expect(onRangeChange).toHaveBeenLastCalledWith("2025-02", "2025-04");

    fireEvent.click(getByRole("button", { name: "Show All Months" }));
    expect(onRangeChange).toHaveBeenLastCalledWith("2025-01", "2025-04");
  });

  it("hides the reset link when the selectors return to the full span", () => {
    const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
    const { getByRole, queryByRole } = render(
      <ReportsView data={makeTrendsData(months)} month="2025-02" />
    );
    const pickFromMonth = (value: string) => {
      fireEvent.click(getByRole("button", { name: /from month/i }));
      const opt = document.querySelector(`.y-dropdown [data-value="${value}"]`);
      expect(opt).not.toBeNull();
      fireEvent.click(opt!);
    };
    pickFromMonth("1");
    expect(queryByRole("button", { name: "Show All Months" })).not.toBeNull();
    pickFromMonth("0");
    expect(queryByRole("button", { name: "Show All Months" })).toBeNull();
  });
});
