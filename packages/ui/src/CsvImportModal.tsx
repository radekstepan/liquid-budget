"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Account, RenameRule, Transaction } from "@ynab/logic";
import {
  BANK_IMPORT_OPTIONS,
  applyRenameRules,
  bankImportFileExtension,
  defaultBankImportForFileName,
  parseCsvImport,
  swapPayeeMemo,
  buildExistingImportFingerprints,
  identifyImportDuplicates,
  type BankImportId,
} from "@ynab/logic";
import { Checkbox, Notice, Select, money, cx } from "@ynab/theme";
import { Modal, Field, Btn } from "./ui.js";
import { detectBankFileFormat, parseBankFile } from "./bankImportFile.js";

export function CsvImportModal({
  accounts,
  transactions,
  renameRules,
  defaultAccountId,
  file,
  bankMode = false,
  initialBank,
  onClose,
  onImport,
}: {
  accounts: Account[];
  transactions: Transaction[];
  renameRules?: RenameRule[];
  defaultAccountId: number | null;
  file: File;
  /** When true, parse the file with the bank statement formats from bank-to-ynab4. */
  bankMode?: boolean;
  initialBank?: BankImportId;
  onClose: () => void;
  onImport: (input: { accountId: number; swap: boolean; dateFormat?: "auto" | "dmy" | "mdy"; csv: string }) => Promise<void>;
}) {
  const [text, setText] = useState<string | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [swap, setSwap] = useState(false);
  const [dateFormat, setDateFormat] = useState<"auto" | "dmy" | "mdy">("auto");
  const [bank, setBank] = useState<BankImportId>(
    () => initialBank ?? defaultBankImportForFileName(file.name)
  );
  const bankTouchedRef = useRef(false);
  const [fromDate, setFromDate] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    bankTouchedRef.current = false;
    setBank(initialBank ?? defaultBankImportForFileName(file.name));
    setText(null);
    setBytes(null);
    setReadError(null);
    const ext = bankImportFileExtension(file.name);
    const readSpreadsheet = bankMode && (ext === "xls" || ext === "xlsx");
    const detectFormat = (content: { text?: string; bytes?: Uint8Array }) => {
      if (!bankMode || initialBank != null || bankTouchedRef.current) return;
      const detected = detectBankFileFormat({ fileName: file.name, ...content });
      if (detected) setBank(detected);
    };
    if (readSpreadsheet) {
      if (typeof file.arrayBuffer !== "function") {
        setReadError("This browser cannot read spreadsheet files.");
        return () => {
          alive = false;
        };
      }
      file
        .arrayBuffer()
        .then((buf) => {
          if (!alive) return;
          const nextBytes = new Uint8Array(buf);
          setBytes(nextBytes);
          detectFormat({ bytes: nextBytes });
        })
        .catch((e: unknown) => {
          if (alive) setReadError(String(e));
        });
    } else {
      file
        .text()
        .then((t) => {
          if (!alive) return;
          setText(t);
          detectFormat({ text: t });
        })
        .catch((e: unknown) => {
          if (alive) setReadError(String(e));
        });
    }
    return () => {
      alive = false;
    };
  }, [file, bankMode, initialBank]);

  const availableAccounts = useMemo(() => accounts.filter((a) => !a.archived), [accounts]);
  const accountNameById = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);
  const [accountId, setAccountId] = useState<number>(
    defaultAccountId ?? availableAccounts[0]?.id ?? 0
  );

  const bankResult = useMemo(() => {
    if (!bankMode) return null;
    if (text == null && bytes == null) return null;
    return parseBankFile({
      bank,
      fileName: file.name,
      text: text ?? undefined,
      bytes: bytes ?? undefined,
      fromDate: fromDate || undefined,
    });
  }, [bankMode, bank, file.name, text, bytes, fromDate]);

  const parsed = useMemo(() => {
    if (bankMode) {
      if (!bankResult?.csv) return null;
      return parseCsvImport(bankResult.csv, { dateFormat: "auto" });
    }
    return text != null ? parseCsvImport(text, { dateFormat }) : null;
  }, [bankMode, bankResult, text, dateFormat]);

  const bankError = bankMode ? (bankResult?.error ?? null) : null;

  const rows = useMemo(() => {
    if (!parsed) return [];
    // The server applies rename rules after the swap, so the preview mirrors
    // that exactly — this keeps duplicate detection in sync with the import.
    // Preserve the post-swap/pre-rename fields so bank re-import matching can
    // still compare against the raw `imported_payee` stored by YNAB4.
    const rules = renameRules ?? [];
    return swapPayeeMemo(parsed.rows, swap).map((r) => {
      const rawPayee = r.payee ?? "";
      const rawMemo = r.memo ?? "";
      return {
        ...r,
        rawPayee,
        rawMemo,
        payee: r.error ? rawPayee : applyRenameRules(rules, rawPayee),
      };
    });
  }, [parsed, swap, renameRules]);
  const validRows = useMemo(() => rows.filter((r) => !r.error), [rows]);
  const errorRows = useMemo(() => rows.filter((r) => r.error), [rows]);

  // Rows that are an exact duplicate of an existing transaction (same
  // account + date + amount + normalized payee/memo) or of an earlier
  // row in this file. These will be skipped on import.
  const duplicateRowNumbers = useMemo(() => {
    if (validRows.length === 0) return new Set<number>();
    const existingFingerprints = buildExistingImportFingerprints(
      accountId,
      transactions,
      accountNameById,
      renameRules
    );
    const { duplicateRowNumbers: dupSet } = identifyImportDuplicates(
      accountId,
      existingFingerprints,
      validRows
    );
    return dupSet;
  }, [transactions, accountId, validRows, accountNameById, renameRules]);

  const duplicateRows = useMemo(
    () => validRows.filter((r) => duplicateRowNumbers.has(r.rowNumber)),
    [validRows, duplicateRowNumbers]
  );
  const importableRows = useMemo(
    () => validRows.filter((r) => !duplicateRowNumbers.has(r.rowNumber)),
    [validRows, duplicateRowNumbers]
  );

  const csvForImport = bankMode ? (bankResult?.csv ?? null) : text;
  const canImport =
    importableRows.length > 0 && accountId > 0 && !importing && !readError && csvForImport != null;

  const doImport = async () => {
    if (!canImport || csvForImport == null) return;
    setImporting(true);
    setError(null);
    try {
      await onImport({
        accountId,
        swap,
        dateFormat: bankMode ? "auto" : dateFormat,
        csv: csvForImport,
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setImporting(false);
    }
  };

  const selectedBankLabel =
    BANK_IMPORT_OPTIONS.find((opt) => opt.id === bank)?.label ?? bank;

  return (
    <Modal
      wide
      title={`${bankMode ? "Import Bank CSV/XLS" : "Import CSV"}${file.name ? ` — ${file.name}` : ""}`}
      onClose={() => !importing && onClose()}
      footer={
        <>
          <div className="flex items-center gap-2 mr-auto">
            <Btn onClick={onClose} disabled={importing}>
              Cancel
            </Btn>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Btn variant="primary" onClick={doImport} disabled={!canImport}>
              {importing
                ? "Importing"
                : `Import ${importableRows.length} transaction${importableRows.length === 1 ? "" : "s"}`}
            </Btn>
          </div>
        </>
      }
    >
      {readError && (
        <Notice tone="danger" title="Could not read the file">
          {readError}
        </Notice>
      )}
      {bankMode && bankError && (
        <Notice tone="danger" title="Could not parse bank statement">
          {bankError}
        </Notice>
      )}
      {!bankMode && parsed?.headerError && (
        <Notice tone="danger" title="Invalid CSV">
          {parsed.headerError}
        </Notice>
      )}
      {error && (
        <Notice tone="danger" title="Import failed">
          {error}
        </Notice>
      )}
      {!bankMode && parsed?.dateAmbiguous && dateFormat === "auto" && (
        <Notice tone="warn" className="mb-3" title="Ambiguous date format">
          Every date in this file could be read as either DD/MM/YYYY or MM/DD/YYYY, so auto-detect
          defaulted to {parsed.detectedDateFormat?.toUpperCase()}. Pick a format below if that
          looks wrong.
        </Notice>
      )}

      {bankMode && (
        <Field label="Bank statement format">
          <Select
            value={bank}
            onChange={(v) => {
              bankTouchedRef.current = true;
              setBank(v as BankImportId);
            }}
            className="w-full"
            ariaLabel="Bank statement format"
            disabled={importing}
          >
            {BANK_IMPORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <Field label="Account">
        <Select
          value={accountId}
          onChange={(v) => setAccountId(Number(v))}
          className="w-full"
          searchable
          ariaLabel="Import account"
        >
          {availableAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>

      {bankMode && (
        <Field label="Import transactions from (inclusive)">
          <input
            id="bank-import-from-date"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="y-input w-full"
            aria-label="Import from date"
            disabled={importing}
          />
        </Field>
      )}

      <div className="mb-3 flex items-center justify-between gap-4 flex-wrap">
        <Checkbox checked={swap} onChange={setSwap} label="Swap Payee and Memo" />
        {!bankMode && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="csv-date-format" className="y-hint text-[11px] whitespace-nowrap">
              Date Format:
            </label>
            <select
              id="csv-date-format"
              value={dateFormat}
              onChange={(e) => setDateFormat(e.target.value as "auto" | "dmy" | "mdy")}
              className="text-[11px] bg-transparent border rounded px-1.5 py-0.5"
              style={{ borderColor: "var(--y-line)" }}
              aria-label="Date format"
            >
              <option value="auto">
                Auto-detect {parsed?.detectedDateFormat ? `(${parsed.detectedDateFormat.toUpperCase()})` : ""}
              </option>
              <option value="dmy">DD/MM/YYYY</option>
              <option value="mdy">MM/DD/YYYY</option>
            </select>
          </div>
        )}
        <span className="y-hint text-[11px] ml-auto">
          {importableRows.length} importable · {errorRows.length + duplicateRows.length} skipped
        </span>
      </div>

      {errorRows.length > 0 && (
        <Notice tone="warn" className="mb-3" title={`${errorRows.length} row(s) skipped`}>
          <ul className="list-disc pl-4">
            {errorRows.slice(0, 10).map((r) => (
              <li key={r.rowNumber}>
                Row {r.rowNumber}: {r.error}
              </li>
            ))}
            {errorRows.length > 10 && <li>…and {errorRows.length - 10} more</li>}
          </ul>
        </Notice>
      )}

      {duplicateRows.length > 0 && (
        <Notice
          tone="warn"
          className="mb-3"
          title={`${duplicateRows.length} row(s) are duplicates and will be skipped`}
        >
          <ul className="list-disc pl-4">
            {duplicateRows.slice(0, 10).map((r) => (
              <li key={r.rowNumber}>
                Row {r.rowNumber}: {r.date ?? ""} · {r.payee || "—"} · {money(r.amountCents ?? 0)}
              </li>
            ))}
            {duplicateRows.length > 10 && <li>…and {duplicateRows.length - 10} more</li>}
          </ul>
        </Notice>
      )}

      {parsed != null && !parsed.headerError && !bankError && rows.length === 0 && (
        <Notice tone="warn" title={bankMode ? "No transactions found" : "Nothing to import"}>
          {bankMode
            ? `No ${selectedBankLabel} transactions were found in this file${fromDate ? ` on or after ${fromDate}` : ""}. Check the selected bank statement format.`
            : "No importable rows were found in this file."}
        </Notice>
      )}

      {rows.length > 0 && (
        <div className="y-scroll max-h-[320px] overflow-auto border rounded" style={{ borderColor: "var(--y-line)" }}>
          <table className="y-table w-full text-left">
            <thead className="y-thead--sticky">
              <tr>
                <th>Date</th>
                <th>Payee</th>
                <th>Memo</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.rowNumber}
                  className={cx(
                    "y-row",
                    r.error && "y-row--error",
                    !r.error && duplicateRowNumbers.has(r.rowNumber) && "y-row--warn"
                  )}
                >
                  <td className="y-num whitespace-nowrap">{r.date ?? ""}</td>
                  <td>
                    {r.payee ? (
                      r.payee
                    ) : (
                      <span className="y-hint">—</span>
                    )}
                  </td>
                  <td>{r.memo || <span className="y-hint">—</span>}</td>
                  <td className="num y-num">
                    {r.error ? <span className="y-hint">—</span> : money(r.amountCents ?? 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
