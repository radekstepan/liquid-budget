"use client";

import { memo, useEffect, useState, useRef } from "react";
import type { Account, AppView } from "@ynab/logic";
import { fmt, num } from "@ynab/logic";
import { Button, Icon, Tooltip, cx } from "@ynab/theme";
import { useLocalStorage } from "./useLocalStorage.js";
import { GroupModal } from "./modals/GroupModal.js";

export const SIDEBAR_SECTIONS_STORAGE_KEY = "ynab:sidebar:sections";
export const SIDEBAR_NETWORTH_STORAGE_KEY = "ynab:sidebar:netWorthOpen";
export const SIDEBAR_GROUP_ORDER_STORAGE_KEY = "ynab:sidebar:groupOrder";

const DEFAULT_COLLAPSED_SECTIONS: Record<string, boolean> = {
  Retirement: true,
  "Closed Accounts": true,
};

export function isCollapsedSections(v: unknown): v is Record<string, boolean> {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "boolean")
  );
}

export function isGroupOrder(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/**
 * Effective sidebar group order: persisted labels first (in stored order),
 * then any new labels in default order. Stale labels (groups with no
 * visible accounts right now) are skipped but left in storage, so
 * unarchiving an account restores its group's old slot.
 */
export function mergeGroupOrder(
  stored: readonly string[] | null,
  defaults: readonly string[]
): string[] {
  if (stored == null) return [...defaults];
  const current = new Set(defaults);
  const ordered = stored.filter((label) => current.has(label));
  for (const label of defaults) {
    if (!ordered.includes(label)) ordered.push(label);
  }
  return ordered;
}

export type View = AppView;

type NavItem = { key: View; label: string; icon: string; color: string };
// YNAB4-style nav palette: bright friendly hues, lifted to pastel tints so
// they stay legible on the dark cyan-blue sidebar.
const NAV_TOP: NavItem[] = [
  { key: "budget", label: "Budget", icon: "budget", color: "#a5d6a7" },
  { key: "reports", label: "Reports", icon: "chart", color: "#ffcc80" },
];
const TRANSACTIONS_ICON_COLOR = "#f48fb1";

const DEFAULT_WIDTH = 214;
const MIN_WIDTH = 170;
const MAX_WIDTH = 450;
const STORAGE_KEY = "ynab_sidebar_width";

/**
 * Rendered width of a formatted amount in ch units. Amounts render with
 * tabular figures, so digits are exactly 1ch; $, commas, periods and the
 * minus sign run ~0.55ch. Sizes each group's amount column to its own
 * balances so badges align with almost no gap — a large balance in one
 * group never pushes another group's badges left. min-width only grows,
 * so a small underestimate degrades gracefully.
 */
function estimateAmountCh(formatted: string): number {
  let digits = 0;
  let narrow = 0;
  for (const ch of formatted) {
    if (ch >= "0" && ch <= "9") digits++;
    else narrow++;
  }
  return digits + narrow * 0.55;
}

function amtWidthFor(list: Account[]): string {
  return `${list
    .reduce((m, a) => Math.max(m, estimateAmountCh(fmt(num(a.balance)))), 0)
    .toFixed(2)}ch`;
}

/** Gap between the duplicates and new-count badges. */
const BADGE_GAP = 4;

/**
 * Estimated rendered width of a badge showing `maxCount`. Badges render at
 * 9px with 3px side padding, so one digit fits the 14px min-width and each
 * extra digit adds ~6px. Used only as a min-width (see BadgeCell), so a
 * small miss degrades gracefully: that row grows a pixel or two.
 */
function badgeWidthFor(maxCount: number): number {
  const digits = String(Math.max(0, Math.floor(maxCount))).length;
  return Math.max(16, 9 + digits * 6);
}

/**
 * One sidebar badge. Badges live inside the account row button, so a
 * clickable badge is a span with button semantics (a nested <button> would
 * be invalid HTML); clicks and keys stop propagation so the row itself
 * never toggles.
 */
function Badge({
  count,
  label,
  tip,
  className,
  onActivate,
}: {
  count: number;
  /** Accessible name, e.g. "Show 3 duplicates in Cash". */
  label: string;
  /** Hover tooltip text. */
  tip: string;
  className: string;
  onActivate?: () => void;
}) {
  const badgeStyle = { minWidth: 14, height: 14, fontSize: 9, padding: "0 3px" };
  const badge = (
    <span
      className={className}
      style={badgeStyle}
      role={onActivate ? "button" : undefined}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={onActivate ? label : undefined}
      onClick={
        onActivate
          ? (e) => {
              e.stopPropagation();
              onActivate();
            }
          : undefined
      }
      onKeyDown={
        onActivate
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onActivate();
              }
            }
          : undefined
      }
    >
      {count}
    </span>
  );
  return <Tooltip tip={tip}>{badge}</Tooltip>;
}

/**
 * Badge group right of the account name: the red duplicates badge first
 * (higher priority), then the green new-count badge, always separated by
 * the same gap. Clicking a badge opens the account's register filtered to
 * that kind. The group hugs the amount inside one shared min-width, so
 * leftover space lands before the badges (after the name) — never between
 * them — while amounts stay aligned across rows.
 */
function BadgeCell({
  accountId,
  accountName,
  dupCount,
  newCount,
  showDup,
  showNew,
  minWidth,
  onBadgeClick,
}: {
  accountId: number;
  accountName: string;
  dupCount: number;
  newCount: number;
  showDup: boolean;
  showNew: boolean;
  minWidth: number;
  onBadgeClick?: (accountId: number, kind: "new" | "duplicates") => void;
}) {
  const clickable = onBadgeClick ? " y-badge--clickable" : "";
  return (
    <span
      className="y-side-newcol"
      style={{ minWidth, gap: BADGE_GAP }}
      aria-hidden={dupCount === 0 && newCount === 0 ? true : undefined}
    >
      {showDup && dupCount > 0 && (
        <Badge
          count={dupCount}
          label={`Show ${dupCount} duplicate${dupCount === 1 ? "" : "s"} in ${accountName}`}
          tip={`Show ${dupCount} duplicate${dupCount === 1 ? "" : "s"}`}
          className={`y-badge${clickable}`}
          onActivate={onBadgeClick ? () => onBadgeClick(accountId, "duplicates") : undefined}
        />
      )}
      {showNew && newCount > 0 && (
        <Badge
          count={newCount}
          label={`Show ${newCount} new in ${accountName}`}
          tip={`Show ${newCount} new`}
          className={`y-badge y-badge--new${clickable}`}
          onActivate={onBadgeClick ? () => onBadgeClick(accountId, "new") : undefined}
        />
      )}
    </span>
  );
}

export const Sidebar = memo(function Sidebar({
  view,
  setView,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onAddAccount,
  onEditAccount,
  onReorderAccount,
  onRenameGroup,
  newByAccount,
  duplicatesByAccount,
  onBadgeClick,
  visibleViews,
  privacyEnabled,
}: {
  view: View;
  setView: (v: View) => void;
  accounts: Account[];
  selectedAccountId: number | null;
  onSelectAccount: (id: number) => void;
  onAddAccount: () => void;
  onEditAccount?: (id: number) => void;
  onReorderAccount?: (id: number, sort: number) => Promise<void> | void;
  /** Rename a sidebar group header (inline pencil). Absence hides the pencil. */
  onRenameGroup?: (from: string, to: string) => Promise<void> | void;
  /** Per-account "new" count: unreviewed imports/posts plus still-due scheduled. */
  newByAccount?: Record<number, number>;
  /** Per-account count of rows still carrying the duplicate marker. */
  duplicatesByAccount?: Record<number, number>;
  /** Badge click: open the account's register filtered to "new" or "duplicates". */
  onBadgeClick?: (accountId: number, kind: "new" | "duplicates") => void;
  /** Per-view menu visibility. Omitted views (or an omitted map) stay visible. */
  visibleViews?: Partial<Record<View, boolean>>;
  /** Privacy mode: subtitle reads "MY DEMO BUDGET". Plain text, never a link. */
  privacyEnabled?: boolean;
}) {
  const isNavVisible = (key: View) => visibleViews?.[key] ?? true;
  const activeAccounts = accounts.filter((a) => !a.archived);
  const archivedAccounts = accounts.filter((a) => !!a.archived);
  // The badge column shows on every account row once at least one account
  // has new items or duplicates, keeping the badges in aligned columns.
  const showNewCol = accounts.some((a) => (newByAccount?.[a.id] ?? 0) > 0);
  const showDupCol = accounts.some((a) => (duplicatesByAccount?.[a.id] ?? 0) > 0);
  const showBadgeCol = showNewCol || showDupCol;
  // One shared badge-group width, sized to the largest counts so every
  // row reserves the same space and amounts stay aligned.
  const maxDupCount = accounts.reduce((m, a) => Math.max(m, duplicatesByAccount?.[a.id] ?? 0), 0);
  const maxNewCount = accounts.reduce((m, a) => Math.max(m, newByAccount?.[a.id] ?? 0), 0);
  const badgeMinWidth =
    (showDupCol ? badgeWidthFor(maxDupCount) : 0) +
    (showDupCol && showNewCol ? BADGE_GAP : 0) +
    (showNewCol ? badgeWidthFor(maxNewCount) : 0);

  // Default group order: budget groups first, then by lowest account sort.
  // This is only the starting point — the effective order is snapshotted to
  // storage on first load (see below) and then lives independently, so
  // reordering accounts within a group (which rewrites their `sort` values)
  // can never move the groups themselves.
  const seen = Array.from(new Set(activeAccounts.map((a) => a.groupLabel)));
  const groupsWithSort = seen.map((groupLabel) => {
    const groupAccs = activeAccounts.filter((a) => a.groupLabel === groupLabel);
    const minSort = groupAccs.length > 0 ? Math.min(...groupAccs.map((a) => a.sort ?? 0)) : 0;
    const isBudget = groupAccs.some((a) => a.onBudget);
    return { groupLabel, minSort, isBudget };
  });

  groupsWithSort.sort((a, b) => {
    if (a.isBudget !== b.isBudget) return a.isBudget ? -1 : 1;
    return a.minSort - b.minSort;
  });

  const defaultGroups = groupsWithSort.map((g) => g.groupLabel);
  const [storedGroupOrder, setStoredGroupOrder] = useLocalStorage<string[] | null>(
    SIDEBAR_GROUP_ORDER_STORAGE_KEY,
    null,
    (v): v is string[] | null => v === null || isGroupOrder(v)
  );
  useEffect(() => {
    if (storedGroupOrder === null && defaultGroups.length > 0) {
      setStoredGroupOrder(defaultGroups);
    }
  }, [storedGroupOrder, defaultGroups, setStoredGroupOrder]);
  const groups = mergeGroupOrder(storedGroupOrder, defaultGroups);
  const [collapsed, setCollapsed] = useLocalStorage<Record<string, boolean>>(
    SIDEBAR_SECTIONS_STORAGE_KEY,
    DEFAULT_COLLAPSED_SECTIONS,
    isCollapsedSections
  );
  const [nwOpen, setNwOpen] = useLocalStorage<boolean>(
    SIDEBAR_NETWORTH_STORAGE_KEY,
    true,
    (v): v is boolean => typeof v === "boolean"
  );

  // Resizable sidebar width with localStorage persistence
  const [width, setWidth] = useState<number>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const n = parseInt(saved, 10);
          if (!isNaN(n) && n >= MIN_WIDTH && n <= MAX_WIDTH) return n;
        }
      } catch {
        // Storage unavailable (private mode / SSR): keep the default width.
      }
    }
    return DEFAULT_WIDTH;
  });

  const isResizing = useRef(false);
  const dragAccId = useRef<number | null>(null);
  const dragGroup = useRef<string | null>(null);
  const [accOverId, setAccOverId] = useState<number | null>(null);
  const [groupOver, setGroupOver] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const clearDragState = () => {
    dragAccId.current = null;
    dragGroup.current = null;
    setAccOverId(null);
    setGroupOver(null);
  };

  const commitRename = (to: string) => {
    const from = renaming;
    setRenaming(null);
    if (!from || !to || to === from) return;
    // Carry the collapsed state to the new label (a rename onto an
    // existing label merges into that section and keeps its state).
    setCollapsed((c) => {
      const v = c[from];
      if (v === undefined) return c;
      const next = { ...c };
      delete next[from];
      if (!(to in next)) next[to] = v;
      return next;
    });
    // Same for the persisted group order: the renamed group keeps its
    // slot (a rename onto an existing label merges into that slot).
    setStoredGroupOrder((order) => {
      if (order == null || !order.includes(from)) return order;
      if (order.includes(to)) return order.filter((label) => label !== from);
      return order.map((label) => (label === from ? to : label));
    });
    // Failure already surfaces as an error toast from the mutation
    // wrapper; nothing left to do with a rejection here.
    void Promise.resolve(onRenameGroup?.(from, to)).catch(() => {});
  };

  const startResizing = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizing.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizing.current) return;
      const newWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, moveEvent.clientX));
      setWidth(newWidth);
    };

    const onMouseUp = (upEvent: MouseEvent) => {
      if (!isResizing.current) return;
      isResizing.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      const finalWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, upEvent.clientX));
      try {
        localStorage.setItem(STORAGE_KEY, String(finalWidth));
      } catch {
        // Storage unavailable: the in-memory width still applies.
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    try {
      localStorage.setItem(STORAGE_KEY, String(DEFAULT_WIDTH));
    } catch {
      // Storage unavailable: reset the in-memory width only.
    }
  };

  // Account drags and group drags are mutually exclusive: each side's
  // handlers ignore a drag the other side started, so an account can never
  // land on a group header and a group can never land on an account row.
  const handleDragStart = (e: React.DragEvent, id: number) => {
    if (dragGroup.current != null) return;
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    dragAccId.current = id;
  };

  const handleDragOver = (e: React.DragEvent, id: number) => {
    if (dragGroup.current != null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (accOverId !== id) setAccOverId(id);
  };

  const handleDrop = (e: React.DragEvent, targetAcc: Account, list: Account[]) => {
    e.preventDefault();
    e.stopPropagation();
    const srcId = dragAccId.current;
    if (srcId == null || srcId === targetAcc.id || dragGroup.current != null || !onReorderAccount) {
      clearDragState();
      return;
    }

    const srcIdx = list.findIndex((a) => a.id === srcId);
    const tgtIdx = list.findIndex((a) => a.id === targetAcc.id);
    if (srcIdx === -1 || tgtIdx === -1) {
      clearDragState();
      return;
    }

    const reordered = [...list];
    const [moved] = reordered.splice(srcIdx, 1);
    reordered.splice(tgtIdx, 0, moved!);

    reordered.forEach((acc, idx) => {
      if (acc.sort !== idx) {
        onReorderAccount(acc.id, idx);
      }
    });

    clearDragState();
  };

  const handleGroupDragStart = (e: React.DragEvent, label: string) => {
    if (dragAccId.current != null) return;
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    dragGroup.current = label;
  };

  const handleGroupDragOver = (e: React.DragEvent, label: string) => {
    if (dragAccId.current != null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (groupOver !== label) setGroupOver(label);
  };

  const handleGroupDrop = (e: React.DragEvent, target: string) => {
    e.preventDefault();
    e.stopPropagation();
    const src = dragGroup.current;
    if (src == null || src === target || dragAccId.current != null) {
      clearDragState();
      return;
    }
    const current = mergeGroupOrder(storedGroupOrder, defaultGroups);
    const srcIdx = current.indexOf(src);
    const tgtIdx = current.indexOf(target);
    clearDragState();
    if (srcIdx === -1 || tgtIdx === -1) return;
    const reordered = [...current];
    const [moved] = reordered.splice(srcIdx, 1);
    reordered.splice(tgtIdx, 0, moved!);
    setStoredGroupOrder(reordered);
  };

  // A drag that ends outside any drop target fires no drop handler, so
  // clear here too — otherwise a stale source would poison the next drag.
  const handleDragEnd = () => {
    clearDragState();
  };

  const liquid = activeAccounts.filter((a) => a.kind === "liquid" || a.kind === "split");
  const credit = activeAccounts.filter((a) => a.kind === "credit");
  const off = activeAccounts.filter((a) => a.kind === "offbudget");

  const liquidTotal = liquid.reduce((s, a) => s + num(a.balance), 0);
  const creditTotal = credit.reduce((s, a) => s + num(a.balance), 0);
  const offAssets = off.filter((a) => num(a.balance) >= 0).reduce((s, a) => s + num(a.balance), 0);
  const offLiab = off.filter((a) => num(a.balance) < 0).reduce((s, a) => s + num(a.balance), 0);
  const archivedTotal = archivedAccounts.reduce((s, a) => s + num(a.balance), 0);
  const archivedAmtWidth = amtWidthFor(archivedAccounts);
  const netWorth = liquidTotal + creditTotal + offAssets + offLiab + archivedTotal;

  const totalFor = (label: string) =>
    activeAccounts.filter((a) => a.groupLabel === label).reduce((s, a) => s + num(a.balance), 0);
  const accountsFor = (label: string) =>
    activeAccounts
      .filter((a) => a.groupLabel === label)
      .slice()
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);

  return (
    <aside
      className="y-sidebar relative flex h-full shrink-0 flex-col"
      style={{ width: `${width}px` }}
    >
      <div className="px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="y-logo">
            <i className="fa-solid fa-seedling" aria-hidden="true" />
          </div>
          <div className="leading-none">
            <div
              className="text-[13px] font-bold text-white tracking-wide"
              style={{ textShadow: "0 1px 1px rgba(0, 0, 0, 0.45)" }}
            >
              LIQUID
            </div>
            <div
              className="text-[9px] tracking-[.14em]"
              style={{
                color: "var(--y-side-ink-dim)",
                textShadow: "0 1px 1px rgba(0, 0, 0, 0.35)",
              }}
            >
              {privacyEnabled ? "MY DEMO BUDGET" : "MY BUDGET"}
            </div>
          </div>
        </div>
      </div>
      <div className="y-side-section-divider" style={{ marginTop: "1px" }} />

      <nav className="px-0 pt-1">
        {NAV_TOP.filter(({ key }) => isNavVisible(key)).map(({ key, label, icon, color }) => {
          const active = view === key;
          return (
            <button
              key={key}
              onClick={() => setView(key)}
              className={cx("y-side-item y-side-nav", active && "is-sel")}
            >
              <Icon name={icon} size={14} color={color} />
              <span className="truncate flex-1">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Transactions row — highlighted when transactions view with no account filter */}
      {isNavVisible("transactions") && (
      <button
        onClick={() => setView("transactions")}
        className={cx(
          "y-side-item y-side-nav",
          view === "transactions" && selectedAccountId == null && "is-sel"
        )}
      >
        <Icon name="swap" size={14} color={TRANSACTIONS_ICON_COLOR} />
        <span className="truncate flex-1">Transactions</span>
        <span
          className="y-side-amt"
          style={{
            color: liquidTotal + creditTotal < 0 ? "var(--y-side-neg)" : undefined,
            fontWeight: 500,
          }}
        >
          {fmt(liquidTotal + creditTotal)}
        </span>
      </button>
      )}

      <div className="y-side-section-divider" />

      <div className="flex-1 overflow-y-auto y-scroll y-scroll--dark">
        {groups.map((label) => {
          const list = accountsFor(label);
          if (list.length === 0) return null;
          const isCollapsed = collapsed[label];
          const total = totalFor(label);
          // Per-group amount width: badges align within the group whether
          // or not other groups hold much larger balances.
          const amtWidth = amtWidthFor(list);
          return (
            <div key={label} className="y-side-group">
              <div
                className={cx("y-side-row", groupOver === label && "is-drop-target")}
                draggable
                onDragStart={(e) => handleGroupDragStart(e, label)}
                onDragOver={(e) => handleGroupDragOver(e, label)}
                onDragLeave={() => setGroupOver(null)}
                onDrop={(e) => handleGroupDrop(e, label)}
                onDragEnd={handleDragEnd}
              >
                <button
                  onClick={() => setCollapsed((c) => ({ ...c, [label]: !c[label] }))}
                  className="y-side-head flex items-center gap-2 w-full"
                >
                  <span
                    className={cx("y-tri ml-[4px] mr-1.5", !isCollapsed && "is-open")}
                    style={{ borderLeftColor: "var(--y-side-sel-top)", flexShrink: 0 }}
                  />
                  <span className="truncate min-w-0 flex-1">{label}</span>
                  <span
                    className="y-side-amt"
                    style={{ color: total < 0 ? "var(--y-side-neg)" : undefined, minWidth: amtWidth }}
                  >
                    {fmt(total)}
                  </span>
                </button>
                {onRenameGroup && (
                  <div className="y-side-actions">
                    <Tooltip tip="Rename group">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenaming(label);
                        }}
                        className="y-side-edit-btn"
                        aria-label={`Rename group ${label}`}
                      >
                        <Icon name="edit" size={11} />
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>
              {!isCollapsed &&
                list.map((a) => {
                  const isSelected = view === "transactions" && selectedAccountId === a.id;
                  const isDropTarget = accOverId === a.id;
                  const hasActions = Boolean(onEditAccount);
                  const accNewCount = newByAccount?.[a.id] ?? 0;
                  const accDupCount = duplicatesByAccount?.[a.id] ?? 0;
                  return (
                    <div
                      key={a.id}
                      className={cx("y-side-row", isDropTarget && "is-drop-target")}
                      draggable={Boolean(onReorderAccount)}
                      onDragStart={(e) => handleDragStart(e, a.id)}
                      onDragOver={(e) => handleDragOver(e, a.id)}
                      onDragLeave={() => setAccOverId(null)}
                      onDrop={(e) => handleDrop(e, a, list)}
                      onDragEnd={handleDragEnd}
                    >
                      <button
                        onClick={() => onSelectAccount(a.id)}
                        className={cx("y-side-item", isSelected && "is-sel")}
                      >
                        <span className="truncate">{a.name}</span>
                        {a.notes ? (
                          <Tooltip tip={a.notes}>
                            <span className="shrink-0 opacity-70" aria-label={`Note on ${a.name}`}>
                              <Icon name="note" size={10} />
                            </span>
                          </Tooltip>
                        ) : null}
                        {showBadgeCol && (
                          <BadgeCell
                            accountId={a.id}
                            accountName={a.name}
                            dupCount={accDupCount}
                            newCount={accNewCount}
                            showDup={showDupCol}
                            showNew={showNewCol}
                            minWidth={badgeMinWidth}
                            onBadgeClick={onBadgeClick}
                          />
                        )}
                        <span
                          className="y-side-amt"
                          style={{
                            color: num(a.balance) < 0 ? "var(--y-side-neg)" : undefined,
                            fontWeight: 500,
                            minWidth: amtWidth,
                          }}
                        >
                          {fmt(num(a.balance))}
                        </span>
                      </button>
                      {hasActions && onEditAccount && (
                        <div className="y-side-actions">
                          <Tooltip tip="Edit account">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditAccount(a.id);
                              }}
                              className="y-side-edit-btn"
                              aria-label={`Edit account ${a.name}`}
                            >
                              <Icon name="edit" size={11} />
                            </button>
                          </Tooltip>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          );
        })}

        {archivedAccounts.length > 0 && (
          <div className="y-side-group">
            <button
              onClick={() =>
                setCollapsed((c) => ({
                  ...c,
                  "Closed Accounts": !c["Closed Accounts"],
                }))
              }
              className="y-side-head flex items-center gap-2 w-full"
            >
              <span
                className={cx(
                  "y-tri ml-[4px] mr-1.5",
                  !collapsed["Closed Accounts"] && "is-open"
                )}
                style={{ borderLeftColor: "var(--y-side-sel-top)", flexShrink: 0 }}
              />
              <span className="truncate min-w-0 flex-1">Closed Accounts</span>
              <span
                className="y-side-amt"
                style={{
                  color: archivedTotal < 0 ? "var(--y-side-neg)" : undefined,
                  minWidth: archivedAmtWidth,
                }}
              >
                {fmt(archivedTotal)}
              </span>
            </button>
            {!collapsed["Closed Accounts"] &&
              archivedAccounts.map((a) => {
                const isSelected = view === "transactions" && selectedAccountId === a.id;
                const isDropTarget = accOverId === a.id;
                const hasActions = Boolean(onEditAccount);
                const accNewCount = newByAccount?.[a.id] ?? 0;
                const accDupCount = duplicatesByAccount?.[a.id] ?? 0;
                return (
                  <div
                    key={a.id}
                    className={cx("y-side-row", isDropTarget && "is-drop-target")}
                    draggable={Boolean(onReorderAccount)}
                    onDragStart={(e) => handleDragStart(e, a.id)}
                    onDragOver={(e) => handleDragOver(e, a.id)}
                    onDragLeave={() => setAccOverId(null)}
                    onDrop={(e) => handleDrop(e, a, archivedAccounts)}
                    onDragEnd={handleDragEnd}
                  >
                    <button
                      onClick={() => onSelectAccount(a.id)}
                      className={cx(
                        "y-side-item opacity-80 hover:opacity-100",
                        isSelected && "is-sel !opacity-100"
                      )}
                    >
                      <span className="truncate">{a.name}</span>
                      {a.notes ? (
                        <Tooltip tip={a.notes}>
                          <span className="shrink-0 opacity-70" aria-label={`Note on ${a.name}`}>
                            <Icon name="note" size={10} />
                          </span>
                        </Tooltip>
                      ) : null}
                      {showBadgeCol && (
                        <BadgeCell
                          accountId={a.id}
                          accountName={a.name}
                          dupCount={accDupCount}
                          newCount={accNewCount}
                          showDup={showDupCol}
                          showNew={showNewCol}
                          minWidth={badgeMinWidth}
                          onBadgeClick={onBadgeClick}
                        />
                      )}
                      <span
                        className="y-side-amt"
                        style={{
                          color: num(a.balance) < 0 ? "var(--y-side-neg)" : undefined,
                          fontWeight: 500,
                          minWidth: archivedAmtWidth,
                        }}
                      >
                        {fmt(num(a.balance))}
                      </span>
                    </button>
                    {hasActions && onEditAccount && (
                      <div className="y-side-actions">
                        <Tooltip tip="Edit account">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditAccount(a.id);
                            }}
                            className="y-side-edit-btn"
                            aria-label={`Edit account ${a.name}`}
                          >
                            <Icon name="edit" size={11} />
                          </button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}

        <div className="flex justify-center mt-2 mb-3">
          <Button
            onClick={onAddAccount}
            variant="primary"
            className="h-[24px]"
          >
            <Icon name="plus" size={11} color="#fff" /> Add Account
          </Button>
        </div>
      </div>

      <div className="y-side-section-divider" />
      <div className="y-side-nw">
        <button
          onClick={() => setNwOpen((o) => !o)}
          className="flex w-full cursor-pointer items-center gap-1.5"
          style={{ color: "var(--y-side-ink)" }}
        >
          <span
            className={cx("y-tri ml-[4px] mr-1", nwOpen && "is-open")}
            style={{ borderLeftColor: "var(--y-side-sel-top)" }}
          />
          <span className="text-[11px] font-bold">Net Worth</span>
          <span className="y-side-amt text-white" style={{ fontWeight: 700 }}>
            {fmt(netWorth)}
          </span>
        </button>
        {nwOpen && (
          <div className="mt-2 space-y-[3px]">
            {[
              ["Liquid Accounts", liquidTotal],
              ["Credit Cards", creditTotal],
              ["Off-Budget Assets", offAssets],
              ["Off-Budget Liabilities", offLiab],
            ].map(([label, val]) => (
              <div
                key={label as string}
                className="flex items-center justify-between text-[10.5px]"
              >
                <span style={{ color: "var(--y-side-ink-dim)" }}>
                  {label as string}
                </span>
                <span
                  className="y-num font-medium"
                  style={{
                    color: (val as number) < 0 ? "var(--y-side-neg)" : "var(--y-side-ink)",
                  }}
                >
                  {fmt(val as number)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vertical Drag Resize Handle on the Right Edge */}
      <div
        onMouseDown={startResizing}
        onDoubleClick={resetWidth}
        className="y-side-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
      />
      {renaming != null && (
        <GroupModal
          initialName={renaming}
          onClose={() => setRenaming(null)}
          onSave={commitRename}
        />
      )}
    </aside>
  );
});
