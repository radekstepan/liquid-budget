import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseBankFile, readWorkbookRows } from "../src/bankImportFile.js";

function workbookBytes(bookType: "xlsx" | "biff8"): Uint8Array {
  const rows: string[][] = Array.from({ length: 12 }, (_, i) => [`Summary ${i}`, "", "", ""]);
  rows.push(["Date", "Description", "Merchant", "Amount"]);
  rows.push(["09/15/2026", "COFFEE SHOP", "Starbucks", "10.50"]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Summary");
  const out = XLSX.write(wb, { bookType, type: "array" }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

describe("bank import file adapter", () => {
  it("reads XLS rows and converts them to canonical bank CSV", () => {
    const bytes = workbookBytes("biff8");
    const rows = readWorkbookRows(bytes);
    expect(rows[12]).toEqual(["Date", "Description", "Merchant", "Amount"]);

    const result = parseBankFile({
      bank: "amex",
      fileName: "summary.xls",
      bytes,
    });
    expect(result.error).toBeNull();
    expect(result.rowCount).toBe(1);
    expect(result.csv).toContain("2026-09-15,Starbucks,,COFFEE SHOP,10.50,");
  });

  it("preserves real Excel date cells without timezone shifts", () => {
    const rows: unknown[][] = Array.from({ length: 12 }, (_, i) => [`Summary ${i}`, "", "", ""]);
    rows.push(["Date", "Description", "Merchant", "Amount"]);
    rows.push([new Date(Date.UTC(2026, 8, 15)), "COFFEE SHOP", "Starbucks", 10.5]);
    const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Summary");
    const out = XLSX.write(wb, { bookType: "biff8", type: "array", cellDates: true }) as
      | ArrayBuffer
      | Uint8Array;
    const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
    const result = parseBankFile({ bank: "amex", fileName: "summary.xls", bytes });
    expect(result.error).toBeNull();
    expect(result.csv).toContain("2026-09-15,Starbucks,,COFFEE SHOP,10.50,");
  });

  it("supports XLSX workbooks and ArrayBuffer inputs", () => {
    const bytes = workbookBytes("xlsx");
    const copy = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const result = parseBankFile({
      bank: "amex",
      fileName: "summary.xlsx",
      bytes: copy,
    });
    expect(result.error).toBeNull();
    expect(result.csv).toContain("Starbucks");
  });

  it("parses CSV files via text and filters by fromDate", () => {
    const result = parseBankFile({
      bank: "td",
      fileName: "activity.csv",
      text: [
        "2026-04-24,DEPOSIT,,25.00,25.00",
        "2026-04-30,FEE,4.19,,20.81",
      ].join("\n"),
      fromDate: "2026-04-30",
    });
    expect(result.error).toBeNull();
    expect(result.rowCount).toBe(1);
    expect(result.csv).toContain("2026-04-30,FEE,,,4.19,");
  });

  it("returns friendly errors for unreadable or unsupported inputs", () => {
    expect(parseBankFile({ bank: "eqbank", fileName: "a.csv" }).error).toBe(
      "Could not read the CSV file."
    );
    expect(parseBankFile({ bank: "amex", fileName: "a.xls" }).error).toBe(
      "Could not read the spreadsheet file."
    );
    expect(
      parseBankFile({ bank: "amex", fileName: "a.xls", bytes: new Uint8Array([1, 2, 3]) }).error
    ).toBeTruthy();
    expect(
      parseBankFile({ bank: "eqbank", fileName: "a.pdf", text: "x" }).error
    ).toMatch(/Unsupported file type/);
  });
});
