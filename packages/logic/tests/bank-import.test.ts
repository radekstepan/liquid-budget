import { describe, expect, it } from "vitest";
import {
  BANK_IMPORT_CONFIGS,
  BANK_IMPORT_OPTIONS,
  bankImportFileExtension,
  bankTableToCsv,
  defaultBankImportForFileName,
  detectBankImportCsvFormat,
  detectBankImportFormat,
  isBankImportId,
  parseBankCsv,
  type BankImportId,
} from "../src/bank-import.js";
import { parseCsv, parseCsvImport } from "../src/csv-import.js";

const EQ_CSV = [
  "Transfer date,Description,Amount",
  "01 Jan 2023,Interest Paid,$100.00",
  "02 Jan 2023,Coffee Shop,-5.25",
].join("\n");

const SCOTIA_CSV = [
  "Filter,Date,Description,Sub-description,Status,Type of Transaction,Amount",
  "x,2025-05-10,taverna greka,New Westminstbc,posted,Debit,37.88",
  ",2025-04-29,thank you,U,posted,Credit,-5124.07",
  ",2025-05-08,netflix,,posted,Debit,23.99",
].join("\n");

const SCOTIA_BALANCE_CSV = [
  "Filter,Date,Description,Sub-description,Type of Transaction,Amount,Balance",
  '"All available transactions (up to 2 years), From date=2024-12-22",2026-12-17,service charge,Monthly Fees ,Debit,-3.95,423.48',
  ',"2026-02-17","credit memo","1/Equatex Ag-0102 ",Credit,3752.77,3963.21',
  ',"2026-02-17","inter-fi funds transfer",Equitable Bank ,Debit,-3752.77,191.49',
  ',"2026-02-17",service charge, ,Debit,-15.00,3948.21',
].join("\n");

const TD_CSV = [
  "2026-04-24,OPEN ACCOUNT,,,0",
  "2026-04-30,MONTHLY ACCOUNT FEE,4.19,,8995.81",
  "2026-04-30,ACCT BAL REBATE,,4.19,9000",
  "2026-05-15,Concur Canada PAY,,4428.65,13428.65",
].join("\n");

function amexTable(extraRows: string[][] = []): string[][] {
  const preamble = Array.from({ length: 12 }, (_, i) => [`Summary line ${i + 1}`, "", "", ""]);
  return [
    ...preamble,
    ["Date", "Description", "Merchant", "Amount"],
    ["07/25/2023", "Coffee Shop", "Starbucks", "10.50"],
    ["07/26/2023", "PAYMENT - THANK YOU", "", "-200.00"],
    ...extraRows,
  ];
}

// Mirrors the real AMEX "Transaction Details" sheet: preamble rows, then a
// wide header with both Date and Date Processed plus a trailing Merchant
// column, and day-first text dates.
function amexDetailsTable(): string[][] {
  return [
    ["Transaction Details", "American Express Cobalt Card / 02 Dec 2026 to 01 Jan 2027", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Prepared for", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["RADEK STEPAN", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Account Number", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["XXXX-XXXXXX-82007", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Date", "Date Processed", "Description", "Amount", "Foreign Spend Amount", "Commission", "Exchange Rate", "Additional Information", "Merchant", "Address", "City / Province", "Postal Code", "Country", "Reference", ""],
    ["31 Dec 2026", "31 Dec 2026", "COFFEE SHOP", "28.17", " ", "", "", "", "COFFEE SHOP", "12528 HARRIS RD", "PITT MEADOWS", "V3Y 2J4", "CANADA", "AT263650005000010775743", ""],
    ["22 Dec 2026", "22 Dec 2026", "PAYMENT RECEIVED - THANK YOU", "-3191.73", " ", "", "", "", "PAYMENT RECEIVED - THANK YOU", "", "", "", "", "", ""],
  ];
}

// Mirrors the real Scotia chequing XLSX export: header in the first row with
// a trailing Balance column, ISO date strings (as read from Excel date
// cells), and already-signed amounts.
function scotiaBalanceTable(): string[][] {
  return [
    ["Filter", "Date", "Description", "Sub-description", "Type of Transaction", "Amount", "Balance"],
    ["All available transactions (up to 2 years), From date=2025-01-01", "2026-12-17", "service charge", "Monthly Fees ", "Debit", "-3.95", "423.48"],
    ["", "2026-04-30", "credit memo", "1/Equatex Ag-0102 ", "Credit", "3710.35", "9504.6"],
    ["", "2026-04-28", "abm withdrawal", " ", "Debit", "-80", "5794.25"],
  ];
}

function rowsFrom(result: ReturnType<typeof parseBankCsv>) {
  expect(result.error).toBeNull();
  expect(result.csv).not.toBeNull();
  const parsed = parseCsvImport(result.csv!);
  expect(parsed.headerError).toBeNull();
  return parsed.rows;
}

describe("bank import configs", () => {
  it("exposes the four bank-to-ynab4 options in the sibling order", () => {
    expect(BANK_IMPORT_OPTIONS.map((o) => o.id)).toEqual([
      "eqbank",
      "amex",
      "scotiabank",
      "td",
    ]);
    expect(BANK_IMPORT_OPTIONS.map((o) => o.label)).toEqual([
      "EQ Bank (CSV)",
      "American Express (XLS)",
      "Scotiabank (CSV)",
      "TD (CSV)",
    ]);
    for (const option of BANK_IMPORT_OPTIONS) {
      expect(BANK_IMPORT_CONFIGS[option.id].label).toBe(option.label);
    }
  });

  it("detects file extensions and defaults to a matching bank", () => {
    expect(bankImportFileExtension("statement.csv")).toBe("csv");
    expect(bankImportFileExtension("summary.XLS")).toBe("xls");
    expect(bankImportFileExtension("summary.xlsx")).toBe("xlsx");
    expect(bankImportFileExtension("notes.txt")).toBeNull();
    expect(defaultBankImportForFileName("summary.xls")).toBe("amex");
    expect(defaultBankImportForFileName("summary.xlsx")).toBe("amex");
    expect(defaultBankImportForFileName("statement.csv")).toBe("eqbank");
    expect(isBankImportId("td")).toBe(true);
    expect(isBankImportId("unknown")).toBe(false);
  });

  it("detects statement formats from CSV contents instead of the first option", () => {
    expect(detectBankImportCsvFormat(EQ_CSV)).toBe("eqbank");
    expect(detectBankImportCsvFormat(SCOTIA_CSV)).toBe("scotiabank");
    expect(detectBankImportCsvFormat(SCOTIA_BALANCE_CSV)).toBe("scotiabank");
    expect(detectBankImportCsvFormat(TD_CSV)).toBe("td");
    expect(detectBankImportCsvFormat("Date,Payee,Amount\n2023-01-01,Store,-10.00")).toBeNull();
    expect(detectBankImportCsvFormat("not,a,bank,statement\nfoo,bar,baz,qux")).toBeNull();
  });

  it("detects statement formats from parsed table rows", () => {
    expect(detectBankImportFormat(parseCsv(EQ_CSV), { fileKind: "csv" })).toBe("eqbank");
    expect(detectBankImportFormat(parseCsv(SCOTIA_CSV), { fileKind: "csv" })).toBe(
      "scotiabank"
    );
    expect(detectBankImportFormat(parseCsv(TD_CSV), { fileKind: "csv" })).toBe("td");
    expect(detectBankImportFormat(amexTable(), { fileKind: "xls" })).toBe("amex");
    expect(detectBankImportFormat(amexTable(), { fileKind: "xlsx" })).toBe("amex");
  });

  it("detects any header-based format from spreadsheet tables, not just AMEX", () => {
    // The Scotia chequing XLSX export must not fall through to the AMEX
    // default: its Sub-description/Balance columns outscore the AMEX match.
    expect(detectBankImportFormat(scotiaBalanceTable(), { fileKind: "xls" })).toBe("scotiabank");
    expect(detectBankImportFormat(scotiaBalanceTable(), { fileKind: "xlsx" })).toBe("scotiabank");
    expect(detectBankImportFormat(parseCsv(SCOTIA_CSV), { fileKind: "xls" })).toBe("scotiabank");
    expect(detectBankImportFormat(parseCsv(EQ_CSV), { fileKind: "xls" })).toBe("eqbank");
    // And the real AMEX details layout still wins for its own sheets.
    expect(detectBankImportFormat(amexDetailsTable(), { fileKind: "xls" })).toBe("amex");
    expect(detectBankImportFormat(amexDetailsTable(), { fileKind: "xlsx" })).toBe("amex");
  });
});

describe("EQ Bank CSV", () => {
  it("maps Transfer date, Description, and signed Amount", () => {
    const rows = rowsFrom(parseBankCsv(EQ_CSV, "eqbank"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      date: "2023-01-01",
      payee: "Interest Paid",
      memo: "",
      amountCents: 10000,
      error: null,
    });
    expect(rows[1]).toMatchObject({
      date: "2023-01-02",
      payee: "Coffee Shop",
      memo: "",
      amountCents: -525,
      error: null,
    });
  });

  it("round-trips commas, quotes, and newlines through canonical CSV", () => {
    const csv = [
      "Transfer date,Description,Amount",
      '03 Jan 2023,"Coffee, ""The Best"" Shop",-12.34',
    ].join("\n");
    const rows = rowsFrom(parseBankCsv(csv, "eqbank"));
    expect(rows[0]?.payee).toBe('Coffee, "The Best" Shop');
    expect(rows[0]?.amountCents).toBe(-1234);
  });

  it("surfaces row-level date and amount errors instead of dropping them", () => {
    const csv = [
      "Transfer date,Description,Amount",
      "not-a-date,Bad Date,10.00",
      "01 Jan 2023,Bad Amount,abc",
      "01 Jan 2023,,5.00",
    ].join("\n");
    const result = parseBankCsv(csv, "eqbank");
    expect(result.error).toBeNull();
    const rows = rowsFrom(result);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.error).toContain("Invalid date");
    expect(rows[1]?.error).toContain("Invalid amount");
  });

  it("rejects a header that does not match the selected bank", () => {
    const result = parseBankCsv("Date,Payee,Amount\n2023-01-01,Store,-10.00", "eqbank");
    expect(result.csv).toBeNull();
    expect(result.error).toContain("Could not find a EQ Bank (CSV) header row");
    expect(result.error).toContain("Transfer date");
  });
});

describe("American Express XLS table", () => {
  it("finds the header after the summary rows and maps Merchant/Description", () => {
    const result = bankTableToCsv(amexTable(), "amex");
    expect(result.rowCount).toBe(2);
    const rows = rowsFrom(result);
    expect(rows[0]).toMatchObject({
      date: "2023-07-25",
      payee: "Starbucks",
      memo: "Coffee Shop",
      amountCents: -1050,
      error: null,
    });
    // Charges in AMEX summary exports are positive; credits/payments negative.
    expect(rows[1]).toMatchObject({
      date: "2023-07-26",
      payee: "PAYMENT - THANK YOU",
      memo: "",
      amountCents: 20000,
      error: null,
    });
  });

  it("accepts Excel serial dates", () => {
    const result = bankTableToCsv(
      amexTable([["44926", "Serial Date", "Merchant", "5.00"]]),
      "amex"
    );
    const rows = rowsFrom(result);
    const serial = rows.find((r) => r.payee === "Merchant");
    expect(serial).toMatchObject({ date: "2022-12-31", amountCents: -500, error: null });
  });

  it("handles the wide Transaction Details layout with day-first text dates", () => {
    const result = bankTableToCsv(amexDetailsTable(), "amex");
    expect(result.rowCount).toBe(2);
    const rows = rowsFrom(result);
    expect(rows[0]).toMatchObject({
      date: "2026-12-31",
      payee: "COFFEE SHOP",
      memo: "COFFEE SHOP",
      amountCents: -2817,
      error: null,
    });
    expect(rows[1]).toMatchObject({
      date: "2026-12-22",
      payee: "PAYMENT RECEIVED - THANK YOU",
      amountCents: 319173,
      error: null,
    });
  });
});

describe("Scotiabank CSV", () => {
  it("maps Sub-description to payee, Description to memo, and flips amounts", () => {
    const rows = rowsFrom(parseBankCsv(SCOTIA_CSV, "scotiabank"));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      date: "2025-05-10",
      payee: "New Westminstbc",
      memo: "taverna greka",
      amountCents: -3788,
      error: null,
    });
    expect(rows[1]).toMatchObject({
      date: "2025-04-29",
      payee: "U",
      memo: "thank you",
      amountCents: 512407,
      error: null,
    });
    // Empty Sub-description falls back to Description so the row stays importable.
    expect(rows[2]).toMatchObject({
      date: "2025-05-08",
      payee: "netflix",
      memo: "",
      amountCents: -2399,
      error: null,
    });
  });

  it("keeps already-signed amounts when the export has a Balance column", () => {
    const rows = rowsFrom(parseBankCsv(SCOTIA_BALANCE_CSV, "scotiabank"));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      date: "2026-12-17",
      payee: "Monthly Fees",
      memo: "service charge",
      amountCents: -395,
      error: null,
    });
    expect(rows[1]).toMatchObject({
      date: "2026-02-17",
      payee: "1/Equatex Ag-0102",
      memo: "credit memo",
      amountCents: 375277,
      error: null,
    });
    expect(rows[2]).toMatchObject({
      date: "2026-02-17",
      payee: "Equitable Bank",
      memo: "inter-fi funds transfer",
      amountCents: -375277,
      error: null,
    });
    // Blank Sub-description trims to empty and falls back to Description.
    expect(rows[3]).toMatchObject({
      date: "2026-02-17",
      payee: "service charge",
      memo: "",
      amountCents: -1500,
      error: null,
    });
  });
});

describe("Scotiabank XLSX table", () => {
  it("converts the chequing export with ISO dates and signed amounts", () => {
    const result = bankTableToCsv(scotiaBalanceTable(), "scotiabank");
    expect(result.rowCount).toBe(3);
    const rows = rowsFrom(result);
    expect(rows[0]).toMatchObject({
      date: "2026-12-17",
      payee: "Monthly Fees",
      memo: "service charge",
      amountCents: -395,
      error: null,
    });
    expect(rows[1]).toMatchObject({
      date: "2026-04-30",
      payee: "1/Equatex Ag-0102",
      memo: "credit memo",
      amountCents: 371035,
      error: null,
    });
    expect(rows[2]).toMatchObject({
      date: "2026-04-28",
      payee: "abm withdrawal",
      memo: "",
      amountCents: -8000,
      error: null,
    });
  });
});

describe("TD headerless CSV", () => {
  it("maps positional columns and computes inflow minus outflow", () => {
    const rows = rowsFrom(parseBankCsv(TD_CSV, "td"));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      date: "2026-04-24",
      payee: "OPEN ACCOUNT",
      memo: "",
      amountCents: 0,
      error: "Amount is zero",
    });
    expect(rows[1]).toMatchObject({
      date: "2026-04-30",
      payee: "MONTHLY ACCOUNT FEE",
      amountCents: -419,
      error: null,
    });
    expect(rows[2]).toMatchObject({
      date: "2026-04-30",
      payee: "ACCT BAL REBATE",
      amountCents: 419,
      error: null,
    });
    expect(rows[3]).toMatchObject({
      date: "2026-05-15",
      payee: "Concur Canada PAY",
      amountCents: 442865,
      error: null,
    });
  });
});

describe("fromDate filtering", () => {
  it("includes the boundary date and later rows", () => {
    const rows = rowsFrom(parseBankCsv(TD_CSV, "td", { fromDate: "2026-04-30" }));
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.date === "2026-04-24")).toBe(false);
    expect(rows.some((r) => r.date === "2026-04-30")).toBe(true);
  });

  it("can exclude every transaction", () => {
    const result = parseBankCsv(EQ_CSV, "eqbank", { fromDate: "2030-01-01" });
    expect(result.error).toBeNull();
    expect(result.rowCount).toBe(0);
    expect(parseCsvImport(result.csv!).rows).toHaveLength(0);
  });

  it("ignores malformed fromDate values", () => {
    const rows = rowsFrom(parseBankCsv(EQ_CSV, "eqbank", { fromDate: "not-a-date" }));
    expect(rows).toHaveLength(2);
  });
});

describe("bank CSV errors and edge cases", () => {
  it("rejects empty files", () => {
    expect(parseBankCsv("", "eqbank")).toEqual({
      csv: null,
      rowCount: 0,
      error: "The file is empty",
    });
    expect(parseBankCsv("\n  \n", "eqbank")).toEqual({
      csv: null,
      rowCount: 0,
      error: "The file is empty",
    });
  });

  it("surfaces CSV quote errors", () => {
    const result = parseBankCsv('Transfer date,Description,Amount\n"unclosed', "eqbank");
    expect(result.csv).toBeNull();
    expect(result.error).toContain("Unclosed quote");
  });

  it("rejects unknown bank ids at runtime", () => {
    const result = parseBankCsv(EQ_CSV, "mystery" as BankImportId);
    expect(result.csv).toBeNull();
    expect(result.error).toBe("Unsupported bank: mystery");
  });

  it("emits just the canonical header when there are no data rows", () => {
    const result = bankTableToCsv([], "td");
    expect(result.error).toBeNull();
    expect(result.rowCount).toBe(0);
    expect(result.csv?.trim()).toBe("Date,Payee,Category,Memo,Outflow,Inflow");
  });
});
