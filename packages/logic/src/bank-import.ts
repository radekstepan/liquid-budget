import { parseAmount, parseCsv, parseDate } from "./csv-import.js";

/**
 * Bank statement import configurations ported from the sibling
 * `bank-to-ynab4` repo. Each config maps a bank's CSV/XLS columns into our
 * YNAB4-style CSV rows (Date,Payee,Category,Memo,Outflow,Inflow). The UI then
 * parses those rows with the same generic CSV preview/import pipeline, so
 * duplicate detection, rename rules, and Payee/Memo swapping stay identical.
 */
export type BankImportId = "eqbank" | "amex" | "scotiabank" | "td";

export type BankImportFileKind = "csv" | "xls";

export type BankImportOption = {
  id: BankImportId;
  label: string;
  fileKind: BankImportFileKind;
};

export const BANK_IMPORT_OPTIONS: readonly BankImportOption[] = [
  { id: "eqbank", label: "EQ Bank (CSV)", fileKind: "csv" },
  { id: "amex", label: "American Express (XLS)", fileKind: "xls" },
  { id: "scotiabank", label: "Scotiabank (CSV)", fileKind: "csv" },
  { id: "td", label: "TD (CSV)", fileKind: "csv" },
];

type DateConvention = "dmy" | "mdy";

type BankImportConfig = {
  label: string;
  fileKind: BankImportFileKind;
  headerless?: boolean;
  dateField: string;
  descriptionField: string;
  payeeField?: string;
  amountField?: string;
  outflowField?: string;
  inflowField?: string;
  dateConvention: DateConvention;
  /**
   * Sign multiplier applied after parsing the bank's amount column. Credit
   * card exports list charges as positive and payments/credits as negative;
   * our import convention is the opposite (outflows negative, inflows positive).
   */
  amountSign?: 1 | -1;
  /**
   * Optional column whose presence means the export already uses our sign
   * convention (Debit negative, Credit positive) and overrides `amountSign`.
   * Scotiabank's newer online-banking CSV includes a running Balance column
   * and signed amounts; its older "Status" export flipped the signs.
   */
  signedAmountColumn?: string;
};

export const BANK_IMPORT_CONFIGS: Record<BankImportId, BankImportConfig> = {
  eqbank: {
    label: "EQ Bank (CSV)",
    fileKind: "csv",
    dateField: "Transfer date",
    descriptionField: "Description",
    amountField: "Amount",
    dateConvention: "dmy",
    amountSign: 1,
  },
  amex: {
    label: "American Express (XLS)",
    fileKind: "xls",
    dateField: "Date",
    descriptionField: "Description",
    payeeField: "Merchant",
    amountField: "Amount",
    dateConvention: "mdy",
    amountSign: -1,
  },
  scotiabank: {
    label: "Scotiabank (CSV)",
    fileKind: "csv",
    dateField: "Date",
    descriptionField: "Description",
    payeeField: "Sub-description",
    amountField: "Amount",
    dateConvention: "dmy",
    amountSign: -1,
    signedAmountColumn: "Balance",
  },
  td: {
    label: "TD (CSV)",
    fileKind: "csv",
    headerless: true,
    dateField: "0",
    descriptionField: "1",
    outflowField: "2",
    inflowField: "3",
    dateConvention: "dmy",
  },
};

export const BANK_IMPORT_CSV_HEADER = [
  "Date",
  "Payee",
  "Category",
  "Memo",
  "Outflow",
  "Inflow",
] as const;

export type BankStatementOptions = {
  /** Inclusive YYYY-MM-DD lower bound; unparseable dates are kept. */
  fromDate?: string;
};

export type BankStatementConversion = {
  /** Canonical YNAB4-style CSV, or null when the file/config is invalid. */
  csv: string | null;
  /** Number of data rows emitted into the CSV (including row-level errors). */
  rowCount: number;
  error: string | null;
};

export function isBankImportId(value: string): value is BankImportId {
  return Object.prototype.hasOwnProperty.call(BANK_IMPORT_CONFIGS, value);
}

export function bankImportFileExtension(fileName: string): "csv" | "xls" | "xlsx" | null {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "csv") return "csv";
  if (ext === "xls") return "xls";
  if (ext === "xlsx") return "xlsx";
  return null;
}

export function defaultBankImportForFileName(fileName: string): BankImportId {
  const ext = bankImportFileExtension(fileName);
  return ext === "xls" || ext === "xlsx" ? "amex" : "eqbank";
}

export type DetectBankImportOptions = {
  /** Restrict detection to formats compatible with the uploaded file kind. */
  fileKind?: "csv" | "xls" | "xlsx";
};

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isEmptyRow(row: readonly string[] | undefined): boolean {
  return !row || row.every((cell) => (cell ?? "").trim() === "");
}

function cellAt(row: readonly string[], index: number): string {
  if (index < 0) return "";
  const value = row[index];
  return value == null ? "" : String(value).trim();
}

type FieldIndices = {
  date: number;
  description: number;
  payee: number;
  amount: number;
  outflow: number;
  inflow: number;
  /** True when a `signedAmountColumn` is present, so `amountSign` is skipped. */
  alreadySigned: boolean;
};

function resolveHeaderIndices(
  row: readonly string[],
  cfg: BankImportConfig
): FieldIndices | null {
  const columns = new Map<string, number>();
  row.forEach((cell, index) => {
    const key = normalizeHeader(cell ?? "");
    if (key && !columns.has(key)) columns.set(key, index);
  });
  const indexOf = (field?: string): number => {
    if (!field) return -1;
    return columns.get(normalizeHeader(field)) ?? -1;
  };

  const date = indexOf(cfg.dateField);
  const description = indexOf(cfg.descriptionField);
  if (date < 0 || description < 0) return null;

  const payee = indexOf(cfg.payeeField);
  let amount = -1;
  let outflow = -1;
  let inflow = -1;
  if (cfg.amountField) {
    amount = indexOf(cfg.amountField);
    if (amount < 0) return null;
  } else {
    outflow = indexOf(cfg.outflowField);
    inflow = indexOf(cfg.inflowField);
    if (outflow < 0 || inflow < 0) return null;
  }
  const alreadySigned =
    cfg.signedAmountColumn != null && indexOf(cfg.signedAmountColumn) >= 0;
  return { date, description, payee, amount, outflow, inflow, alreadySigned };
}

function resolveHeaderlessIndices(cfg: BankImportConfig): FieldIndices | null {
  const indexOf = (field?: string): number => {
    if (!field) return -1;
    const index = Number(field);
    return Number.isInteger(index) && index >= 0 ? index : -1;
  };
  const date = indexOf(cfg.dateField);
  const description = indexOf(cfg.descriptionField);
  if (date < 0 || description < 0) return null;

  const payee = indexOf(cfg.payeeField);
  let amount = -1;
  let outflow = -1;
  let inflow = -1;
  if (cfg.amountField) {
    amount = indexOf(cfg.amountField);
    if (amount < 0) return null;
  } else {
    outflow = indexOf(cfg.outflowField);
    inflow = indexOf(cfg.inflowField);
    if (outflow < 0 || inflow < 0) return null;
  }
  return { date, description, payee, amount, outflow, inflow, alreadySigned: false };
}

/**
 * Count how many of a format's configured header fields are present in a
 * candidate header row. Used only for ranking; `resolveHeaderIndices` has
 * already verified the required fields.
 */
function headerMatchScore(row: readonly string[], cfg: BankImportConfig): number {
  const columns = new Set(
    row.map((cell) => normalizeHeader(cell ?? "")).filter(Boolean)
  );
  let score = 0;
  for (const field of [
    cfg.dateField,
    cfg.descriptionField,
    cfg.payeeField,
    cfg.amountField,
    cfg.outflowField,
    cfg.inflowField,
    cfg.signedAmountColumn,
  ]) {
    if (field && columns.has(normalizeHeader(field))) score++;
  }
  return score;
}

function looksLikeHeaderlessTdRows(rows: readonly (readonly string[])[]): boolean {
  let dataRows = 0;
  let amountRows = 0;
  for (const row of rows) {
    if (isEmptyRow(row)) continue;
    const date = parseBankDate(cellAt(row ?? [], 0), "dmy");
    const description = cellAt(row ?? [], 1);
    if (!date || !description || (row?.length ?? 0) < 4) return false;
    const outflow = cellAt(row ?? [], 2);
    const inflow = cellAt(row ?? [], 3);
    if (outflow !== "" && parseAmount(outflow) == null) return false;
    if (inflow !== "" && parseAmount(inflow) == null) return false;
    if (outflow !== "" || inflow !== "") amountRows++;
    dataRows++;
    if (dataRows >= 10) break;
  }
  return dataRows > 0 && amountRows > 0;
}

/**
 * Identify which supported bank statement format matches a table of cells
 * (already parsed from CSV or read from a spreadsheet). Header-based formats
 * are matched first; TD's headerless CSV layout is recognized from its first
 * few data rows.
 */
export function detectBankImportFormat(
  rows: readonly (readonly string[])[],
  opts: DetectBankImportOptions = {}
): BankImportId | null {
  if (rows.length === 0) return null;
  const kind: BankImportFileKind | undefined =
    opts.fileKind === "xlsx" ? "xls" : opts.fileKind;
  // Spreadsheet uploads arrive as plain cell tables, so any header-based
  // format can match them — the header scoring below picks the best fit
  // (e.g. a Scotia Balance column outscores the partial AMEX match). CSV
  // uploads keep the file-kind filter so the XLS-only AMEX layout never
  // steals them. (TD's headerless check below stays CSV-only either way.)
  const candidates = BANK_IMPORT_OPTIONS.filter(
    (opt) => kind == null || kind === "xls" || BANK_IMPORT_CONFIGS[opt.id].fileKind === kind
  );

  let best: { id: BankImportId; score: number } | null = null;
  for (const opt of candidates) {
    const cfg = BANK_IMPORT_CONFIGS[opt.id];
    if (cfg.headerless) continue;
    for (const rawRow of rows) {
      if (isEmptyRow(rawRow)) continue;
      const row = rawRow ?? [];
      if (!resolveHeaderIndices(row, cfg)) continue;
      const score = headerMatchScore(row, cfg);
      if (!best || score > best.score) best = { id: opt.id, score };
      break;
    }
  }
  if (best) return best.id;

  if ((kind == null || kind === "csv") && looksLikeHeaderlessTdRows(rows)) {
    return "td";
  }
  return null;
}

export function detectBankImportCsvFormat(text: string): BankImportId | null {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch {
    return null;
  }
  return detectBankImportFormat(rows, { fileKind: "csv" });
}

function formatIsoUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 100000) return null;
  const days = Math.floor(serial);
  const date = new Date(Date.UTC(1899, 11, 30) + days * 24 * 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return formatIsoUtc(date);
}

function parseBankDate(raw: string, convention: DateConvention): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = parseDate(trimmed, convention);
  if (parsed) return parsed;
  // Excel can surface an unformatted date cell as a serial number.
  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    return excelSerialToIso(Number(trimmed));
  }
  return null;
}

function formatCents(cents: number): string {
  const safe = Math.abs(cents);
  return `${Math.floor(safe / 100)}.${String(safe % 100).padStart(2, "0")}`;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function serializeBankCsv(rows: readonly (readonly string[])[]): string {
  const header = [...BANK_IMPORT_CSV_HEADER];
  const lines = [header, ...rows].map((row) => row.map(escapeCsvCell).join(","));
  return `${lines.join("\n")}\n`;
}

/**
 * Convert a bank table (from CSV parsing or a spreadsheet sheet) into our
 * canonical YNAB4-style CSV. Both files and tests can call this directly.
 */
export function bankTableToCsv(
  rows: readonly (readonly string[])[],
  bank: BankImportId,
  opts?: BankStatementOptions
): BankStatementConversion {
  if (!isBankImportId(bank)) {
    return { csv: null, rowCount: 0, error: `Unsupported bank: ${String(bank)}` };
  }
  const cfg = BANK_IMPORT_CONFIGS[bank];

  let indices: FieldIndices | null = null;
  let dataRows: readonly (readonly string[])[] = [];

  if (cfg.headerless) {
    indices = resolveHeaderlessIndices(cfg);
    if (!indices) {
      return { csv: null, rowCount: 0, error: `${cfg.label} is missing required column mappings.` };
    }
    dataRows = rows.filter((row) => !isEmptyRow(row));
  } else {
    let headerIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (isEmptyRow(row)) continue;
      const resolved = resolveHeaderIndices(row ?? [], cfg);
      if (resolved) {
        headerIdx = i;
        indices = resolved;
        break;
      }
    }
    if (headerIdx < 0 || !indices) {
      const required = [
        cfg.dateField,
        cfg.descriptionField,
        cfg.amountField ?? cfg.outflowField ?? "",
        cfg.inflowField ?? "",
      ].filter(Boolean);
      return {
        csv: null,
        rowCount: 0,
        error: `Could not find a ${cfg.label} header row. Expected column${required.length === 1 ? "" : "s"}: ${required.join(", ")}.`,
      };
    }
    dataRows = rows.slice(headerIdx + 1).filter((row) => !isEmptyRow(row));
  }

  const resolved = indices;
  const fromDate = opts?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.fromDate) ? opts.fromDate : null;
  const outRows: string[][] = [];

  for (const row of dataRows) {
    const dateRaw = cellAt(row, resolved.date);
    const description = cellAt(row, resolved.description);
    // Match the sibling converter: ignore rows without a date or description.
    if (!dateRaw || !description) continue;

    let amount: number | null = null;
    if (cfg.amountField) {
      const rawAmount = cellAt(row, resolved.amount);
      if (rawAmount !== "") {
        const parsed = parseAmount(rawAmount);
        const sign = resolved.alreadySigned ? 1 : (cfg.amountSign ?? 1);
        amount = parsed == null ? null : parsed * sign;
      }
    } else {
      const rawOutflow = cellAt(row, resolved.outflow);
      const rawInflow = cellAt(row, resolved.inflow);
      const outflow = rawOutflow === "" ? 0 : parseAmount(rawOutflow);
      const inflow = rawInflow === "" ? 0 : parseAmount(rawInflow);
      amount = outflow == null || inflow == null ? null : inflow - outflow;
    }

    const date = parseBankDate(dateRaw, cfg.dateConvention);
    if (fromDate && date != null && date < fromDate) continue;

    let cents: number | null = null;
    if (amount != null) {
      const rounded = Math.round(amount * 100);
      if (Number.isSafeInteger(rounded)) cents = rounded;
    }

    const rawPayee = resolved.payee >= 0 ? cellAt(row, resolved.payee) : "";
    // Our importer requires a payee to import a row. Banks without a dedicated
    // payee column (EQ, TD) — and rows missing the optional payee field — use
    // the description as the payee and leave the memo empty. Swapping Payee
    // and Memo in the preview flips this to description-as-memo (which then
    // surfaces the missing-payee error, matching the generic CSV behavior).
    const payee = rawPayee !== "" ? rawPayee : description;
    const memo = rawPayee !== "" ? description : "";

    const outflow = cents == null ? "" : cents <= 0 ? formatCents(cents) : "";
    const inflow = cents == null ? "" : cents > 0 ? formatCents(cents) : "";
    outRows.push([date ?? "", payee, "", memo, outflow, inflow]);
  }

  return { csv: serializeBankCsv(outRows), rowCount: outRows.length, error: null };
}

export function parseBankCsv(
  text: string,
  bank: BankImportId,
  opts?: BankStatementOptions
): BankStatementConversion {
  if (!isBankImportId(bank)) {
    return { csv: null, rowCount: 0, error: `Unsupported bank: ${String(bank)}` };
  }
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message?: unknown }).message ?? "")
          : "";
    return { csv: null, rowCount: 0, error: message || "Invalid CSV" };
  }
  if (rows.length === 0 || rows.every((row) => isEmptyRow(row))) {
    return { csv: null, rowCount: 0, error: "The file is empty" };
  }
  return bankTableToCsv(rows, bank, opts);
}
