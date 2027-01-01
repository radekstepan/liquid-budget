"use client";

import { useMemo, useState } from "react";
import {
  buildRegisterCsv,
  registerCsvFileName,
  type Account,
  type Category,
  type CategoryGroup,
  type Transaction,
} from "@ynab/logic";
import { Select } from "@ynab/theme";
import { Modal, Field, Btn } from "./ui.js";

export function CsvExportModal({
  accounts,
  transactions,
  categories,
  groups,
  defaultAccountId,
  onClose,
  onExport,
}: {
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  groups: CategoryGroup[];
  /** Current register view; falls back to the first usable account. */
  defaultAccountId: number | null;
  onClose: () => void;
  onExport: (fileName: string, csv: string) => void;
}) {
  const availableAccounts = useMemo(() => accounts.filter((a) => !a.archived), [accounts]);
  const [accountId, setAccountId] = useState<number>(
    defaultAccountId != null && availableAccounts.some((a) => a.id === defaultAccountId)
      ? defaultAccountId
      : (availableAccounts[0]?.id ?? 0)
  );
  const account = availableAccounts.find((a) => a.id === accountId);
  const csv = useMemo(
    () =>
      account
        ? buildRegisterCsv({ accountId: account.id, accounts, transactions, categories, groups })
        : null,
    [account, accounts, transactions, categories, groups]
  );
  // Lines minus the header and the trailing empty split segment.
  const rowCount = csv == null ? 0 : csv.split("\r\n").length - 2;

  const doExport = () => {
    if (!account || csv == null) return;
    onExport(registerCsvFileName(account.name), csv);
  };

  return (
    <Modal
      title="Export Transactions to CSV"
      onClose={onClose}
      footer={
        <>
          <div className="flex items-center gap-2 mr-auto">
            <Btn onClick={onClose}>Cancel</Btn>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Btn variant="primary" onClick={doExport} disabled={csv == null}>
              Export
            </Btn>
          </div>
        </>
      }
    >
      <Field label="Account">
        <Select
          value={accountId}
          onChange={(v) => setAccountId(Number(v))}
          className="w-full"
          searchable
          ariaLabel="Export account"
        >
          {availableAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <p className="y-hint text-[11.5px]">
        {csv == null
          ? "Choose an account to export."
          : `Exports ${rowCount} row${rowCount === 1 ? "" : "s"} in YNAB4 register format (date ascending with a running balance).`}
      </p>
    </Modal>
  );
}
