import * as XLSX from "xlsx";
import {
  bankImportFileExtension,
  bankTableToCsv,
  detectBankImportFormat,
  detectBankImportCsvFormat,
  parseBankCsv,
  type BankImportId,
  type BankStatementConversion,
  type BankStatementOptions,
} from "@ynab/logic";

function formatIsoUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/**
 * Read the first worksheet of an XLS/XLSX workbook into a rectangular string
 * table. The sibling bank-to-ynab4 app uses SheetJS with the same
 * `header: 1` layout so AMEX summary sheets (header on row 13) work unchanged.
 */
export function readWorkbookRows(bytes: Uint8Array | ArrayBuffer): string[][] {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const workbook = XLSX.read(data, {
    type: "array",
    cellDates: true,
    dateNF: "yyyy-mm-dd",
  });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return [];
  // raw: true preserves the cell's actual value (Date objects stay UTC
  // dates, numbers stay numbers) instead of letting SheetJS format dates in
  // local time, which can shift them by a day in negative-offset timezones.
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: "",
    blankrows: false,
  });
  return raw.map((row) =>
    row.map((cell) => {
      if (cell instanceof Date) return formatIsoUtc(cell);
      return cell == null ? "" : String(cell);
    })
  );
}

export type DetectBankFileFormatInput = {
  fileName: string;
  text?: string;
  bytes?: Uint8Array | ArrayBuffer;
};

/**
 * Detect which supported bank statement format matches an uploaded file's
 * contents. Returns null when the contents don't match any known format.
 */
export function detectBankFileFormat(input: DetectBankFileFormatInput): BankImportId | null {
  const ext = bankImportFileExtension(input.fileName);
  if (ext === "csv") {
    return input.text == null ? null : detectBankImportCsvFormat(input.text);
  }
  if (ext === "xls" || ext === "xlsx") {
    if (input.bytes == null) return null;
    try {
      return detectBankImportFormat(readWorkbookRows(input.bytes), { fileKind: "xls" });
    } catch {
      return null;
    }
  }
  return null;
}

export type ParseBankFileInput = {
  bank: BankImportId;
  fileName: string;
  text?: string;
  bytes?: Uint8Array | ArrayBuffer;
  fromDate?: string;
};

/**
 * Parse an uploaded bank statement (CSV, XLS, or XLSX) into the canonical
 * YNAB4-style CSV consumed by the preview and the existing CSV import API.
 */
export function parseBankFile(input: ParseBankFileInput): BankStatementConversion {
  const ext = bankImportFileExtension(input.fileName);
  const opts: BankStatementOptions = { fromDate: input.fromDate };

  if (ext === "csv") {
    if (input.text == null) {
      return { csv: null, rowCount: 0, error: "Could not read the CSV file." };
    }
    return parseBankCsv(input.text, input.bank, opts);
  }

  if (ext === "xls" || ext === "xlsx") {
    if (input.bytes == null) {
      return { csv: null, rowCount: 0, error: "Could not read the spreadsheet file." };
    }
    let rows: string[][];
    try {
      rows = readWorkbookRows(input.bytes);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        csv: null,
        rowCount: 0,
        error: `Could not read spreadsheet: ${message}`,
      };
    }
    return bankTableToCsv(rows, input.bank, opts);
  }

  return {
    csv: null,
    rowCount: 0,
    error: "Unsupported file type. Please upload a CSV, XLS, or XLSX file.",
  };
}
