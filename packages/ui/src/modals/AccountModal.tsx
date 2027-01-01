"use client";

import { useState, useEffect, useMemo } from "react";
import type { Account, AccountKind } from "@ynab/logic";
import { dollarsToCents, evalAmount, num } from "@ynab/logic";
import { TextField, Select, Notice, Checkbox, SearchList, type SearchListOption } from "@ynab/theme";
import { Modal, Field, Btn } from "../ui.js";
import { AmountPreview } from "../AmountInput.js";
import { inputClass } from "./shared.js";

/** Sidebar group for a new account: reuse an existing same-status label when there is one. */
function defaultGroupLabel(accounts: Account[], onBudget: boolean, kind: AccountKind): string {
  const pool = accounts
    .filter((a) => !a.archived && a.onBudget === onBudget)
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);
  const effectiveKind = onBudget ? kind : "offbudget";
  const pick = pool.find((a) => a.kind === effectiveKind) ?? pool[0];
  if (pick) return pick.groupLabel;
  if (!onBudget) return "Off Budget";
  return effectiveKind === "credit" ? "Credit Cards" : "Budget Accounts";
}

export function AccountModal({
  initial,
  accounts = [],
  transactionCount,
  onClose,
  onSave,
  onDelete,
  onArchive,
  onUnarchive,
}: {
  initial?: Account;
  /** All accounts, used for sidebar-group suggestions in sidebar order. */
  accounts?: Account[];
  /** Number of transactions tied to this account. Used only in edit mode to size the delete confirm copy. */
  transactionCount?: number;
  onClose: () => void;
  onSave: (v: {
    name: string;
    kind: AccountKind;
    groupLabel: string;
    balance?: number;
    onBudget: boolean;
    notes: string;
  }) => void;
  /** Edit-only. Triggers a two-step confirm panel; the caller wires the actual API call. */
  onDelete?: () => Promise<void>;
  onArchive?: () => Promise<void>;
  onUnarchive?: () => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  // `kind` holds the on-budget account type; off-budget always saves as
  // "offbudget", and flipping back restores the previously picked type.
  const [kind, setKind] = useState<AccountKind>(
    initial && initial.kind !== "offbudget" ? initial.kind : "liquid"
  );
  const [onBudget, setOnBudget] = useState(initial?.onBudget ?? true);
  const [group, setGroup] = useState(
    initial?.groupLabel ?? defaultGroupLabel(accounts, initial?.onBudget ?? true, initial?.kind ?? "liquid")
  );
  // In create mode the group auto-follows the budget status / type until
  // the user picks or types one; edits always keep the stored label.
  const [groupTouched, setGroupTouched] = useState(initial != null);
  const [balance, setBalance] = useState(
    initial != null ? (Math.abs(num(initial.balance)) / 100).toFixed(2) : ""
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [unarchiving, setUnarchiving] = useState(false);

  useEffect(() => {
    setConfirmingDelete(false);
    setDeleting(false);
    setConfirmingArchive(false);
    setArchiving(false);
    setUnarchiving(false);
    setNotes(initial?.notes ?? "");
  }, [initial?.id]);

  const isEdit = !!initial;
  const isArchived = Boolean(initial?.archived);
  const txCount = transactionCount ?? 0;
  // The server refuses kind/budget changes once a transaction touches the
  // account (it would reinterpret history), so lock both sides together.
  const typeLocked = isEdit && txCount > 0;
  const effectiveKind: AccountKind = onBudget ? kind : "offbudget";

  // Distinct group labels in sidebar order (on-budget sections first),
  // split into On budget / Tracking dropdown sections.
  const groupOptions: SearchListOption[] = useMemo(() => {
    const seen = new Map<string, { minSort: number; isBudget: boolean }>();
    for (const a of accounts) {
      const e = seen.get(a.groupLabel);
      if (!e) seen.set(a.groupLabel, { minSort: a.sort ?? 0, isBudget: a.onBudget });
      else {
        e.minSort = Math.min(e.minSort, a.sort ?? 0);
        e.isBudget = e.isBudget || a.onBudget;
      }
    }
    return [...seen.entries()]
      .sort((a, b) => Number(b[1].isBudget) - Number(a[1].isBudget) || a[1].minSort - b[1].minSort)
      .map(([label, meta]) => ({ label, group: meta.isBudget ? "On budget" : "Tracking" }));
  }, [accounts]);

  const handleBudgetChange = (next: boolean) => {
    setOnBudget(next);
    if (!isEdit && !groupTouched) setGroup(defaultGroupLabel(accounts, next, kind));
  };
  const handleKindChange = (next: AccountKind) => {
    setKind(next);
    if (!isEdit && !groupTouched) setGroup(defaultGroupLabel(accounts, true, next));
  };

  const save = () => {
    if (!name.trim() || !group.trim()) return;
    const b = evalAmount(balance) ?? 0;
    const bCents = dollarsToCents(b);
    const finalBalance = effectiveKind === "credit" ? -Math.abs(bCents) : bCents;
    const trimmedNotes = notes.trim().slice(0, 2000);
    if (isEdit) {
      onSave({ name: name.trim(), kind: effectiveKind, groupLabel: group.trim(), onBudget, notes: trimmedNotes });
    } else {
      onSave({ name: name.trim(), kind: effectiveKind, groupLabel: group.trim(), balance: finalBalance, onBudget, notes: trimmedNotes });
    }
  };

  const confirmDelete = async () => {
    if (!onDelete) return;
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
    }
  };

  const confirmArchive = async () => {
    if (!onArchive) return;
    setArchiving(true);
    try {
      await onArchive();
    } finally {
      setArchiving(false);
    }
  };

  const handleUnarchive = async () => {
    if (!onUnarchive) return;
    setUnarchiving(true);
    try {
      await onUnarchive();
    } finally {
      setUnarchiving(false);
    }
  };

  return (
    <Modal
      title={
        confirmingDelete
          ? `Delete "${initial?.name ?? "Account"}"?`
          : confirmingArchive
            ? `Close "${initial?.name ?? "Account"}"?`
            : isEdit
              ? isArchived
                ? "Edit Account (Closed)"
                : "Edit Account"
              : "Add Account"
      }
      onClose={onClose}
      footer={
        confirmingDelete ? (
          <>
            <div className="flex items-center gap-2 mr-auto">
              <Btn onClick={() => setConfirmingDelete(false)} disabled={deleting}>
                Cancel
              </Btn>
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <Btn variant="danger" onClick={confirmDelete} disabled={deleting}>
                {deleting ? "Deleting" : "Yes, delete it"}
              </Btn>
            </div>
          </>
        ) : confirmingArchive ? (
          <>
            <div className="flex items-center gap-2 mr-auto">
              <Btn onClick={() => setConfirmingArchive(false)} disabled={archiving}>
                Cancel
              </Btn>
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <Btn variant="primary" onClick={confirmArchive} disabled={archiving}>
                {archiving ? "Closing" : "Yes, close it"}
              </Btn>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 mr-auto">
              <Btn onClick={onClose}>Cancel</Btn>
              {isEdit && !isArchived && onArchive && (
                <Btn onClick={() => setConfirmingArchive(true)}>Close account</Btn>
              )}
              {isEdit && isArchived && onUnarchive && (
                <Btn onClick={handleUnarchive} disabled={unarchiving}>
                  {unarchiving ? "Reopening" : "Reopen account"}
                </Btn>
              )}
              {isEdit && onDelete && (
                <Btn variant="danger" onClick={() => setConfirmingDelete(true)}>
                  Delete account
                </Btn>
              )}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <Btn variant="primary" onClick={save} disabled={!name.trim() || !group.trim()}>
                {isEdit ? "Save Changes" : "Add Account"}
              </Btn>
            </div>
          </>
        )
      }
    >
      {confirmingDelete ? (
        <div className="space-y-2 text-[12.5px] leading-relaxed" style={{ color: "var(--y-ink)" }}>
          <p>
            Are you sure you want to delete <strong>{initial?.name}</strong>?
          </p>
          {txCount > 0 ? (
            <Notice tone="warn" title="Associated transactions will be removed">
              This account has {txCount} transaction{txCount === 1 ? "" : "s"}. Deleting it
              will permanently remove them and recalculate category balances.
            </Notice>
          ) : (
            <p className="y-hint text-[11.5px]">This account has no transactions and can be safely deleted.</p>
          )}
        </div>
      ) : confirmingArchive ? (
        <div className="space-y-2 text-[12.5px] leading-relaxed" style={{ color: "var(--y-ink)" }}>
          <p>
            Close <strong>{initial?.name}</strong>?
          </p>
          <p className="y-hint text-[11.5px]">
            Closed accounts collapse under Closed Accounts and are excluded from new
            transaction dropdowns, but all transaction history and reports are
            preserved. You can reopen it at any time.
          </p>
          {initial != null && num(initial.balance) !== 0 && (
            <Notice tone="warn" title={`Balance is ${(num(initial.balance) / 100).toFixed(2)}`}>
              This account still has a non-zero balance. Closing keeps the balance in
              net worth — transfer it to $0 first if you want a clean close.
            </Notice>
          )}
        </div>
      ) : (
        <>
          <Field label="Name">
            <TextField
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. TD Chequing"
              autoFocus
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {/* Same spacing as Field, but not a <label>: the radios bring their own labels. */}
            <div className="mb-3 block">
              <span className="y-label mb-1.5 block">Budget Status</span>
              <div className="flex min-h-[24px] items-center gap-4">
                <Checkbox radio label="On budget" checked={onBudget} disabled={typeLocked} onChange={() => handleBudgetChange(true)} />
                <Checkbox radio label="Tracking" checked={!onBudget} disabled={typeLocked} onChange={() => handleBudgetChange(false)} />
              </div>
            </div>
            <Field label="Account Type">
              <Select
                value={onBudget ? kind : "offbudget"}
                onChange={(v) => handleKindChange(v as AccountKind)}
                className="w-full"
                disabled={!onBudget || typeLocked}
              >
                {onBudget ? (
                  <>
                    <option value="liquid">Checking / Savings / Cash</option>
                    <option value="credit">Credit Card</option>
                    <option value="split">Split Bills (Shared with Others)</option>
                  </>
                ) : (
                  <option value="offbudget">Tracking (Investment/Property)</option>
                )}
              </Select>
            </Field>
          </div>
          {!onBudget && (
            <div className="y-hint text-[11px] pt-1">
              Tracking accounts sit outside the budget — for investments, property, and other monitored balances.
            </div>
          )}
          {typeLocked && (
            <div className="y-hint text-[11px] pt-1">
              Budget status and account type are locked because this account has {txCount} transaction{txCount === 1 ? "" : "s"}.
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Sidebar Group">
              <SearchList
                value={group}
                onChange={(v) => {
                  setGroup(v);
                  setGroupTouched(true);
                }}
                options={groupOptions}
                allowCreate
                placeholder="e.g. Investments"
                className={inputClass}
              />
            </Field>
            <Field label="Starting Balance">
              <TextField
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
                className={inputClass}
                disabled={isEdit}
              />
              {!isEdit && <AmountPreview value={balance} />}
              {!isEdit && effectiveKind === "credit" && (
                <div className="y-hint text-[11px] pt-1">
                  Credit card balance represents debt owed (stored as a negative starting balance).
                </div>
              )}
            </Field>
          </div>
          {isEdit && txCount === 0 && (
            <div className="y-hint text-[11px] pt-1">
              Starting balance is locked after creation. To adjust the working balance, add a transaction or use the Reconcile flow.
            </div>
          )}
          <Field label="Notes">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 2000))}
              placeholder="Optional note — e.g. why this account was closed"
              rows={2}
              maxLength={2000}
              className="y-input w-full py-[3px] min-h-[44px]"
            />
          </Field>
        </>
      )}
    </Modal>
  );
}
