"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BudgetData, Transaction } from "@ynab/logic";
import {
  monthKey,
  parseMonthKey,
  todayISO,
  MONTHS_LONG,
  computeNetWorthReport,
  computeMonthlySurplus,
  computeIncomeBreakdown,
  computeMonthlySankeySeries,
  computeSpendingGroupFlow,
} from "@ynab/logic";
import { Button, Icon, Toolbar, Select, Tabs, Tooltip } from "@ynab/theme";
import { NetWorthReport } from "./NetWorthReport.js";
import { SurplusReport } from "./SurplusReport.js";
import { SpendingReport } from "./SpendingReport.js";
import { SpendingTrendsReport } from "./SpendingTrendsReport.js";
import { parseReportRange } from "./reportRangeUrl.js";
import { reportMemo } from "./reportMemo.js";
import { useLocalStorage } from "./useLocalStorage.js";

type SubTab = "trends" | "spending" | "networth" | "surplus";

const SUB_TABS: { key: SubTab; label: string }[] = [
  { key: "trends", label: "Spending Trends" },
  { key: "spending", label: "Spending by Category" },
  { key: "networth", label: "Net Worth" },
  { key: "surplus", label: "Cash Flow" },
];

/**
 * Per-tab report wrappers.
 *
 * Each tab's aggregations are expensive on a large budget (a merchant Sankey
 * is a full transaction scan), so they are computed in the mounted tab's own
 * component — never eagerly for all four tabs — and memoized per budget
 * revision and range (`reportMemo`). Switching tabs therefore pays only for
 * the tab being shown, and switching back reuses the previous result.
 */
function ConnectedSpendingReport({
  data,
  startMonth,
  endMonth,
}: {
  data: BudgetData;
  startMonth: string;
  endMonth: string;
}) {
  const range = `${startMonth}|${endMonth}`;
  const categoryFlow = useMemo(
    () =>
      reportMemo(data, `flow|categories|${range}`, () =>
        computeSpendingGroupFlow(data, startMonth, endMonth, "categories")
      ),
    [data, range, startMonth, endMonth]
  );
  const merchantFlow = useMemo(
    () =>
      reportMemo(data, `flow|merchants|${range}`, () =>
        computeSpendingGroupFlow(data, startMonth, endMonth, "merchants")
      ),
    [data, range, startMonth, endMonth]
  );
  const income = useMemo(
    () =>
      reportMemo(data, `income|${range}`, () =>
        computeIncomeBreakdown(data, startMonth, endMonth)
      ),
    [data, range, startMonth, endMonth]
  );
  const categorySeries = useMemo(
    () =>
      reportMemo(data, `series|categories|${range}`, () =>
        computeMonthlySankeySeries(data, startMonth, endMonth, "categories")
      ),
    [data, range, startMonth, endMonth]
  );
  const merchantSeries = useMemo(
    () =>
      reportMemo(data, `series|merchants|${range}`, () =>
        computeMonthlySankeySeries(data, startMonth, endMonth, "merchants")
      ),
    [data, range, startMonth, endMonth]
  );
  // Budget view ordering: groups by group.sort, categories group-major.
  const groupOrder = useMemo(
    () => [...data.groups].sort((a, b) => a.sort - b.sort).map((g) => g.name),
    [data.groups]
  );
  const categoryOrder = useMemo(() => {
    const groupRank = new Map(data.groups.map((g) => [g.id, g.sort]));
    return [...data.categories]
      .sort(
        (a, b) =>
          (groupRank.get(a.groupId) ?? 0) - (groupRank.get(b.groupId) ?? 0) ||
          a.sort - b.sort
      )
      .map((c) => c.name);
  }, [data.groups, data.categories]);

  return (
    <div className="h-full p-4">
      <SpendingReport
        categoryFlow={categoryFlow}
        merchantFlow={merchantFlow}
        income={income}
        categorySeries={categorySeries}
        merchantSeries={merchantSeries}
        groupOrder={groupOrder}
        categoryOrder={categoryOrder}
      />
    </div>
  );
}

function ConnectedNetWorthReport({
  data,
  startMonth,
  endMonth,
  onRangeChange,
}: {
  data: BudgetData;
  startMonth: string;
  endMonth: string;
  onRangeChange?: (start: string, end: string) => void;
}) {
  const points = useMemo(
    () =>
      reportMemo(data, `networth|${startMonth}|${endMonth}`, () =>
        computeNetWorthReport(data, startMonth, endMonth)
      ),
    [data, startMonth, endMonth]
  );
  return (
    <div className="h-full p-4">
      <NetWorthReport points={points} onRangeChange={onRangeChange} />
    </div>
  );
}

function ConnectedSurplusReport({
  data,
  startMonth,
  endMonth,
  onRangeChange,
}: {
  data: BudgetData;
  startMonth: string;
  endMonth: string;
  onRangeChange?: (start: string, end: string) => void;
}) {
  const points = useMemo(
    () =>
      reportMemo(data, `surplus|${startMonth}|${endMonth}`, () =>
        computeMonthlySurplus(data, startMonth, endMonth)
      ),
    [data, startMonth, endMonth]
  );
  return (
    <div className="h-full p-4">
      <SurplusReport points={points} onRangeChange={onRangeChange} />
    </div>
  );
}

export const ReportsView = memo(function ReportsView({
  data,
  month,
  minYear,
  maxYear,
  resetKey,
  onSelectTransaction,
  onRangeChange,
}: {
  data: BudgetData;
  month: string;
  onPrev?: () => void;
  onNext?: () => void;
  onSetMonth?: (m: string) => void;
  minYear?: number;
  maxYear?: number;
  resetKey?: number;
  onSelectTransaction?: (transaction: Transaction) => void;
  onRangeChange?: (start: string, end: string) => void;
}) {
  const allMonths = useMemo(() => {
    const thisMonth = todayISO().slice(0, 7);
    const s = new Set<string>();
    for (const t of data.transactions) {
      const m = t.date.slice(0, 7);
      if (m <= thisMonth) {
        s.add(m);
      }
    }
    if (s.size === 0) return [month <= thisMonth ? month : thisMonth];
    return Array.from(s).sort();
  }, [data.transactions, month]);

  const defaultStart = allMonths[0] ?? month;
  const defaultEnd = allMonths[allMonths.length - 1] ?? month;

  // A hard reload of /reports?from=YYYY-MM&to=YYYY-MM restores the range.
  // Read once on mount so later navigation (which clears the query) falls
  // back to the computed defaults instead of reviving an old range.
  const [initialRange] = useState(() =>
    typeof window === "undefined" ? {} : parseReportRange(window.location.search)
  );
  const [userCustomizedRange, setUserCustomizedRange] = useState(
    () => initialRange.from !== undefined || initialRange.to !== undefined
  );
  const [startMonth, setStartMonth] = useState<string>(
    () => initialRange.from ?? defaultStart
  );
  const [endMonth, setEndMonth] = useState<string>(() => initialRange.to ?? defaultEnd);
  const [sub, setSub] = useLocalStorage<SubTab>(
    "ynab:reports:subTab",
    "trends",
    (v): v is SubTab => typeof v === "string" && SUB_TABS.some((t) => t.key === v)
  );

  // Sync automatic default ranges when data changes and user has not customized the range
  useEffect(() => {
    if (!userCustomizedRange) {
      setStartMonth(defaultStart);
      setEndMonth(defaultEnd);
    }
  }, [defaultStart, defaultEnd, userCustomizedRange]);

  // Reset customized range when resetKey changes (e.g. clicking Reports in sidebar)
  const prevResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (resetKey !== undefined && resetKey !== prevResetKeyRef.current) {
      prevResetKeyRef.current = resetKey;
      setUserCustomizedRange(false);
      setStartMonth(defaultStart);
      setEndMonth(defaultEnd);
    }
  }, [resetKey, defaultStart, defaultEnd]);

  // Publish every range change (selector, chart drag, reset) so the shell can
  // mirror it into the URL. Optional so the view stays usable in isolation.
  useEffect(() => {
    onRangeChange?.(startMonth, endMonth);
  }, [onRangeChange, startMonth, endMonth]);

  const { year: startYear, month0: startMonth0 } = parseMonthKey(startMonth);
  const { year: endYear, month0: endMonth0 } = parseMonthKey(endMonth);

  const years = useMemo(() => {
    const thisYear = Number(todayISO().slice(0, 4));
    let yMin = thisYear;
    let yMax = thisYear;
    let hasData = false;

    for (const t of data.transactions) {
      const y = Number(t.date.slice(0, 4));
      if (Number.isFinite(y) && y >= 1900 && y <= thisYear) {
        if (!hasData) {
          yMin = y;
          yMax = y;
          hasData = true;
        } else {
          if (y < yMin) yMin = y;
          if (y > yMax) yMax = y;
        }
      }
    }

    if (minYear != null && minYear < yMin) yMin = minYear;
    if (maxYear != null && maxYear <= thisYear && maxYear > yMax) yMax = maxYear;

    const { year: sY } = parseMonthKey(startMonth);
    const { year: eY } = parseMonthKey(endMonth);
    if (sY < yMin) yMin = sY;
    if (sY > yMax && sY <= thisYear) yMax = sY;
    if (eY < yMin) yMin = eY;
    if (eY > yMax && eY <= thisYear) yMax = eY;

    // Newest year first so the current year is at the top of the dropdown.
    const list: number[] = [];
    for (let y = yMax; y >= yMin; y--) list.push(y);
    return list;
  }, [data.transactions, minYear, maxYear, startMonth, endMonth]);

  const actualStart = startMonth <= endMonth ? startMonth : endMonth;
  const actualEnd = startMonth <= endMonth ? endMonth : startMonth;

  // Chart drag-select (Spending Trends, Net Worth, Cash Flow) narrows the
  // same From-To filter the toolbar selectors edit.
  const handleRangeChange = useCallback((start: string, end: string) => {
    setUserCustomizedRange(true);
    setStartMonth(start);
    setEndMonth(end);
  }, []);

  // The range counts as filtered only while it actually differs from the
  // full span — touching a selector and putting it back hides the reset.
  const isFiltered = actualStart !== defaultStart || actualEnd !== defaultEnd;

  const handleResetRange = useCallback(() => {
    setUserCustomizedRange(false);
    setStartMonth(defaultStart);
    setEndMonth(defaultEnd);
  }, [defaultStart, defaultEnd]);

  return (
    <div className="flex h-full flex-col">
      <Toolbar>
        <div className="flex items-center gap-2">
          <Icon name="chart" size={14} color="var(--y-ink)" />
          <span className="text-[13px] font-bold" style={{ color: "var(--y-ink)" }}>Reports</span>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {isFiltered && (
            <Tooltip tip="Show all months">
              <Button size="sm" variant="default" onClick={handleResetRange}>
                Show All Months
              </Button>
            </Tooltip>
          )}
          <div className="flex items-center gap-1.5">
            <span className="y-caps">From</span>
            <Select
              value={String(startMonth0)}
              onChange={(v) => {
                setUserCustomizedRange(true);
                setStartMonth(monthKey(startYear, Number(v)));
              }}
              ariaLabel="From month"
            >
              {MONTHS_LONG.map((m, i) => (
                <option key={m} value={String(i)}>
                  {m}
                </option>
              ))}
            </Select>
            <Select
              value={String(startYear)}
              onChange={(v) => {
                setUserCustomizedRange(true);
                setStartMonth(monthKey(Number(v), startMonth0));
              }}
              ariaLabel="From year"
            >
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="y-caps">To</span>
            <Select
              value={String(endMonth0)}
              onChange={(v) => {
                setUserCustomizedRange(true);
                setEndMonth(monthKey(endYear, Number(v)));
              }}
              ariaLabel="To month"
            >
              {MONTHS_LONG.map((m, i) => (
                <option key={m} value={String(i)}>
                  {m}
                </option>
              ))}
            </Select>
            <Select
              value={String(endYear)}
              onChange={(v) => {
                setUserCustomizedRange(true);
                setEndMonth(monthKey(Number(v), endMonth0));
              }}
              ariaLabel="To year"
            >
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Toolbar>

      <Tabs
        tabs={SUB_TABS.map((t) => t.label)}
        value={SUB_TABS.find((t) => t.key === sub)?.label ?? SUB_TABS[0]!.label}
        onChange={(label) => {
          const match = SUB_TABS.find((t) => t.label === label);
          if (match) setSub(match.key);
        }}
      />

      <div className="min-h-0 flex-1">
        {sub === "trends" && (
          <div className="h-full p-4">
            <SpendingTrendsReport
              data={data}
              startMonth={actualStart}
              endMonth={actualEnd}
              resetKey={resetKey}
              onSelectTransaction={onSelectTransaction}
              onRangeChange={handleRangeChange}
            />
          </div>
        )}

        {sub === "spending" && (
          <ConnectedSpendingReport data={data} startMonth={actualStart} endMonth={actualEnd} />
        )}

        {sub === "networth" && (
          <ConnectedNetWorthReport
            data={data}
            startMonth={actualStart}
            endMonth={actualEnd}
            onRangeChange={handleRangeChange}
          />
        )}

        {sub === "surplus" && (
          <ConnectedSurplusReport
            data={data}
            startMonth={actualStart}
            endMonth={actualEnd}
            onRangeChange={handleRangeChange}
          />
        )}
      </div>
    </div>
  );
});

