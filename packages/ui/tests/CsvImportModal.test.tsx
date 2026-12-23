import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import * as XLSX from "xlsx";
import { CsvImportModal } from "../src/CsvImportModal.js";
import type { Account, Transaction } from "@ynab/logic";

const accounts: Account[] = [
  { id: 1, name: "Chequing", kind: "liquid", groupLabel: "Liquid", balance: "10000", onBudget: true, sort: 0 },
  { id: 2, name: "Credit", kind: "credit", groupLabel: "Cards", balance: "-5000", onBudget: true, sort: 1 },
];

const validCsv = [
  "Date,Payee,Category,Memo,Outflow,Inflow",
  "13/08/2026,PHNOM PENH RESTAURANT,,Vancouver,28.08,",
  "03/08/2026,PAYMENT RECEIVED - THANK YOU,,,,1908.03",
].join("\n");

function makeFile(content: string) {
  const f = new File([content], "import.csv", { type: "text/csv" });
  (f as unknown as { text: () => Promise<string> }).text = () => Promise.resolve(content);
  return f;
}

function makeNamedTextFile(content: string, name: string) {
  const f = new File([content], name, { type: "text/csv" });
  (f as unknown as { text: () => Promise<string> }).text = () => Promise.resolve(content);
  return f;
}

function amexWorkbookBytes(): Uint8Array {
  const rows: string[][] = Array.from({ length: 12 }, (_, i) => [
    `Summary line ${i + 1}`,
    "",
    "",
    "",
  ]);
  rows.push(["Date", "Description", "Merchant", "Amount"]);
  rows.push(["09/15/2026", "COFFEE SHOP", "Starbucks", "10.50"]);
  rows.push(["09/16/2026", "PAYMENT - THANK YOU", "", "-200.00"]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Summary");
  const out = XLSX.write(wb, { bookType: "biff8", type: "array" }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

function makeBinaryFile(bytes: Uint8Array, name: string) {
  const f = new File(["binary"], name, { type: "application/vnd.ms-excel" });
  const copy = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  (f as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer = () =>
    Promise.resolve(copy);
  return f;
}

async function renderModal(
  csv: string,
  onImport = vi.fn().mockResolvedValue(undefined),
  transactions: Transaction[] = []
) {
  const view = render(
    <CsvImportModal
      accounts={accounts}
      transactions={transactions}
      defaultAccountId={null}
      file={makeFile(csv)}
      onClose={() => {}}
      onImport={onImport}
    />
  );
  await waitFor(() => {
    expect(screen.getAllByRole("row").length).toBeGreaterThan(1);
  });
  return { view, onImport };
}

describe("CsvImportModal", () => {
  it("renders a preview of parsed rows with amounts", async () => {
    await renderModal(validCsv);
    expect(screen.getByText("PHNOM PENH RESTAURANT")).toBeInTheDocument();
    expect(screen.getByText("PAYMENT RECEIVED - THANK YOU")).toBeInTheDocument();
    expect(screen.getByText("Vancouver")).toBeInTheDocument();
    expect(screen.getByText("-$28.08")).toBeInTheDocument();
    expect(screen.getByText("$1,908.03")).toBeInTheDocument();
    expect(screen.getByText(/2 importable · 0 skipped/)).toBeInTheDocument();
  });

  it("swaps payee and memo columns when the toggle is on", async () => {
    await renderModal(validCsv);
    fireEvent.click(screen.getByLabelText(/swap payee and memo/i));

    const rows = screen.getAllByRole("row");
    const first = rows[1]!;
    const cells = within(first).getAllByRole("cell");
    await waitFor(() => expect(cells[1]!.textContent).toBe("Vancouver"));
    expect(cells[2]!.textContent).toBe("PHNOM PENH RESTAURANT");
  });

  it("swaps unconditionally and flags rows with an empty payee as error (BUG-31)", async () => {
    await renderModal("Date,Payee,Outflow\n13/08/2026,UBER TRIP,18.63\n");
    fireEvent.click(screen.getByLabelText(/swap payee and memo/i));

    const rows = screen.getAllByRole("row");
    const first = rows[1]!;
    expect(first).toHaveClass("y-row--error");
    const cells = within(first).getAllByRole("cell");
    expect(cells[1]!.textContent).toBe("—");
    expect(cells[2]!.textContent).toBe("UBER TRIP");
    expect(screen.getByText("1 row(s) skipped")).toBeInTheDocument();
    expect(screen.getByText(/Row 2: Missing payee/)).toBeInTheDocument();
  });

  it("imports a single-row file and defaults to the first account", async () => {
    await renderModal("Date,Payee,Outflow\n13/08/2026,UBER TRIP,18.63\n");
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  it("previews invalid rows with their reason while enabling partial import for valid rows (BUG-32)", async () => {
    await renderModal("Date,Payee,Outflow\n13/13/2026,UBER TRIP,18.63\n13/08/2026,WAL-MART,101.76\n");
    expect(screen.getByText("UBER TRIP")).toBeInTheDocument();
    expect(screen.getByText("WAL-MART")).toBeInTheDocument();
    expect(screen.getAllByText(/Invalid date/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
    expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByText("1 row(s) skipped")).toBeInTheDocument();
  });

  it("calls onImport with the account, swap flag, and csv text", async () => {
    const swapCsv = [
      "Date,Payee,Category,Memo,Outflow,Inflow",
      "13/08/2026,PHNOM PENH RESTAURANT,,Vancouver,28.08,",
      "03/08/2026,PAYMENT RECEIVED - THANK YOU,,Refund,1908.03",
    ].join("\n");
    const onImport = vi.fn().mockResolvedValue(undefined);
    await renderModal(swapCsv, onImport);
    fireEvent.click(screen.getByLabelText(/swap payee and memo/i));
    fireEvent.click(screen.getByRole("button", { name: /^import 2 transactions$/i }));

    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
    const [arg] = onImport.mock.calls[0] as [
      { accountId: number; swap: boolean; csv: string }
    ];
    expect(arg.accountId).toBe(1);
    expect(arg.swap).toBe(true);
    expect(arg.csv).toContain("PHNOM PENH RESTAURANT");
  });

  it("surfaces an import failure without closing the modal", async () => {
    const onImport = vi.fn().mockRejectedValue(new Error("boom"));
    await renderModal(validCsv, onImport);
    fireEvent.click(screen.getByRole("button", { name: /^import 2 transactions$/i }));

    await waitFor(() => expect(screen.getByText(/boom/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /^import 2 transactions$/i })).toBeEnabled();
  });

  it("marks rows that duplicate an existing transaction and excludes them from import", async () => {
    const existing: Transaction[] = [
      {
        id: 1,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "PHNOM PENH RESTAURANT",
        memo: "Vancouver",
        amount: "-2808",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: null,
      },
    ];
    await renderModal(validCsv, vi.fn().mockResolvedValue(undefined), existing);

    expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument();
    expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  it("allows multiple identical legitimate rows in the same file and marks only those matching existing transactions (BUG-35)", async () => {
    const dupCsv = [
      "Date,Payee,Outflow",
      "13/08/2026,UBER TRIP,18.63",
      "13/08/2026,UBER TRIP,18.63",
      "13/08/2026,WAL-MART,101.76",
    ].join("\n");

    // 1. Initial import: both identical UBER trips are legitimate and importable
    await renderModal(dupCsv);
    expect(screen.getByText(/3 importable · 0 skipped/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^import 3 transactions$/i })).toBeEnabled();

    // 2. When one UBER trip already exists in the database: 1 duplicate matches existing and 2 rows are importable
    const existing: Transaction[] = [
      {
        id: 1,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "UBER TRIP",
        memo: "",
        amount: "-1863",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: null,
      },
    ];
    await renderModal(dupCsv, vi.fn().mockResolvedValue(undefined), existing);
    expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument();
    expect(screen.getByText(/2 importable · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^import 2 transactions$/i })).toBeEnabled();
  });

  it("previews the renamed payee when a rename rule matches", async () => {
    const csv = [
      "Date,Payee,Outflow",
      "13/08/2026,BCF1,28.08",
      "13/08/2026,BCF22,18.63",
      "13/08/2026,UBER TRIP,11.11",
    ].join("\n");
    const view = render(
      <CsvImportModal
        accounts={accounts}
        transactions={[]}
        renameRules={[{ id: 1, sourcePattern: "BCF[N]", targetPayee: "BC Ferries", createdAt: "" }]}
        defaultAccountId={null}
        file={makeFile(csv)}
        onClose={() => {}}
        onImport={vi.fn().mockResolvedValue(undefined)}
      />
    );
    await waitFor(() => {
      expect(screen.getAllByText("BC Ferries")).toHaveLength(2);
    });
    expect(screen.getByText("UBER TRIP")).toBeInTheDocument();
    view.unmount();
  });

  it("detects duplicates against existing transactions using the renamed payee", async () => {
    const existing: Transaction[] = [
      {
        id: 1,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "BC Ferries",
        memo: "",
        amount: "-2808",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: null,
      },
    ];
    const csv = [
      "Date,Payee,Outflow",
      "13/08/2026,BCF1,28.08",
      "13/08/2026,UBER TRIP,11.11",
    ].join("\n");
    render(
      <CsvImportModal
        accounts={accounts}
        transactions={existing}
        renameRules={[{ id: 1, sourcePattern: "BCF[N]", targetPayee: "BC Ferries", createdAt: "" }]}
        defaultAccountId={null}
        file={makeFile(csv)}
        onClose={() => {}}
        onImport={vi.fn().mockResolvedValue(undefined)}
      />
    );
    await waitFor(() => {
      expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  it("detects duplicates when existing transaction stored raw payee and rename rule was added later (BUG-34)", async () => {
    const existing: Transaction[] = [
      {
        id: 1,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "BCF1",
        memo: "",
        amount: "-2808",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: null,
      },
    ];
    const csv = [
      "Date,Payee,Outflow",
      "13/08/2026,BCF1,28.08",
      "13/08/2026,UBER TRIP,11.11",
    ].join("\n");
    render(
      <CsvImportModal
        accounts={accounts}
        transactions={existing}
        renameRules={[{ id: 1, sourcePattern: "BCF[N]", targetPayee: "BC Ferries", createdAt: "" }]}
        defaultAccountId={null}
        file={makeFile(csv)}
        onClose={() => {}}
        onImport={vi.fn().mockResolvedValue(undefined)}
      />
    );
    await waitFor(() => {
      expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  it("handles US MM/DD CSV files consistently and allows changing date format", async () => {
    const usCsv = [
      "Date,Payee,Outflow",
      "08/13/2026,Store A,10.00",
      "08/05/2026,Store B,20.00",
    ].join("\n");
    const onImport = vi.fn().mockResolvedValue(undefined);
    await renderModal(usCsv, onImport);

    expect(screen.getByText("2026-08-13")).toBeInTheDocument();
    expect(screen.getByText("2026-08-05")).toBeInTheDocument();

    const select = screen.getByLabelText(/date format/i);
    expect(select).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "dmy" } });
    // In DMY format, 08/13/2026 is invalid (month 13) and 08/05/2026 is May 8
    await waitFor(() => {
      expect(screen.getByText("2026-05-08")).toBeInTheDocument();
    });
  });

  it("marks rows that duplicate an existing split parent transaction (BUG-21)", async () => {
    const existing: Transaction[] = [
      // Split parent
      {
        id: 10,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "PHNOM PENH RESTAURANT",
        memo: "Vancouver",
        amount: "-2808",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: null,
      },
      // Split children
      {
        id: 11,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "PHNOM PENH RESTAURANT",
        memo: "Food",
        amount: "-1808",
        status: "c",
        flagColor: null,
        parentId: 10,
        transferAccountId: null,
      },
      {
        id: 12,
        accountId: 1,
        categoryId: null,
        date: "2026-08-13",
        payee: "PHNOM PENH RESTAURANT",
        memo: "Drinks",
        amount: "-1000",
        status: "c",
        flagColor: null,
        parentId: 10,
        transferAccountId: null,
      },
    ];

    await renderModal(validCsv, vi.fn().mockResolvedValue(undefined), existing);

    expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument();
    expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  it("marks rows that duplicate an existing transfer transaction (BUG-21)", async () => {
    const existing: Transaction[] = [
      {
        id: 20,
        accountId: 1,
        categoryId: null,
        date: "2026-08-03",
        payee: "PAYMENT RECEIVED - THANK YOU",
        memo: "",
        amount: "190803",
        status: "c",
        flagColor: null,
        parentId: null,
        transferAccountId: 2,
      },
    ];

    await renderModal(validCsv, vi.fn().mockResolvedValue(undefined), existing);

    expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument();
    expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
  });

  describe("bank statement mode", () => {
    function selectBank(label: string) {
      fireEvent.click(screen.getByRole("button", { name: "Bank statement format" }));
      fireEvent.click(screen.getByRole("option", { name: label }));
    }

    function renderBankModal(
      file: File,
      onImport = vi.fn().mockResolvedValue(undefined),
      transactions: Transaction[] = []
    ) {
      const view = render(
        <CsvImportModal
          accounts={accounts}
          transactions={transactions}
          renameRules={[]}
          defaultAccountId={null}
          file={file}
          bankMode
          onClose={() => {}}
          onImport={onImport}
        />
      );
      return { view, onImport };
    }

    it("parses EQ Bank CSV and previews the app rows with all four bank options", async () => {
      const file = makeNamedTextFile(
        [
          "Transfer date,Description,Amount",
          "15 Sep 2026,Interest Paid,$12.34",
          "16 Sep 2026,Coffee Shop,-4.50",
        ].join("\n"),
        "eqbank.csv"
      );
      renderBankModal(file);

      await waitFor(() => expect(screen.getByText("Interest Paid")).toBeInTheDocument());
      expect(screen.getByText(/Import Bank CSV\/XLS — eqbank\.csv/)).toBeInTheDocument();
      expect(screen.getByText("2026-09-15")).toBeInTheDocument();
      expect(screen.getByText("$12.34")).toBeInTheDocument();
      expect(screen.getByText("-$4.50")).toBeInTheDocument();
      expect(screen.getByText(/2 importable · 0 skipped/)).toBeInTheDocument();

      const formatButton = screen.getByRole("button", { name: "Bank statement format" });
      expect(formatButton).toHaveTextContent("EQ Bank (CSV)");
      fireEvent.click(formatButton);
      expect(
        within(screen.getByRole("listbox"))
          .getAllByRole("option")
          .map((o) => o.textContent)
      ).toEqual([
        "EQ Bank (CSV)",
        "American Express (XLS)",
        "Scotiabank (CSV)",
        "TD (CSV)",
      ]);
    });

    it("auto-detects headerless TD CSV format on initial open", async () => {
      const file = makeNamedTextFile(
        [
          "2026-04-24,OPEN ACCOUNT,,,0",
          "2026-04-30,MONTHLY ACCOUNT FEE,4.19,,8995.81",
          "2026-05-15,Concur Canada PAY,,4428.65,13428.65",
        ].join("\n"),
        "activity.csv"
      );
      renderBankModal(file);

      await waitFor(() => expect(screen.getByText("MONTHLY ACCOUNT FEE")).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Bank statement format" })).toHaveTextContent(
        "TD (CSV)"
      );
      expect(screen.getByText("OPEN ACCOUNT")).toBeInTheDocument();
      expect(screen.getByText("-$4.19")).toBeInTheDocument();
      expect(screen.getByText("$4,428.65")).toBeInTheDocument();
      expect(screen.getByText(/2 importable · 1 skipped/)).toBeInTheDocument();
    });

    it("auto-detects Scotia CSV and re-parses when switching banks, swaps Payee/Memo, and imports canonical CSV", async () => {
      const file = makeNamedTextFile(
        [
          "Filter,Date,Description,Sub-description,Status,Type of Transaction,Amount",
          ",2025-05-10,taverna greka,New Westminstbc,posted,Debit,37.88",
          ",2025-04-29,thank you,U,posted,Credit,-5124.07",
          ",2025-05-08,netflix,,posted,Debit,23.99",
        ].join("\n"),
        "statement.csv"
      );
      const { onImport } = renderBankModal(file);

      await waitFor(() =>
        expect(screen.getByText("New Westminstbc")).toBeInTheDocument()
      );
      expect(screen.getByRole("button", { name: "Bank statement format" })).toHaveTextContent(
        "Scotiabank (CSV)"
      );
      expect(screen.queryByText("Could not parse bank statement")).not.toBeInTheDocument();
      expect(screen.getByText("taverna greka")).toBeInTheDocument();
      expect(screen.getByText("-$37.88")).toBeInTheDocument();
      expect(screen.getByText("$5,124.07")).toBeInTheDocument();
      expect(screen.getByText(/3 importable · 0 skipped/)).toBeInTheDocument();

      selectBank("EQ Bank (CSV)");
      await waitFor(() =>
        expect(screen.getByText("Could not parse bank statement")).toBeInTheDocument()
      );
      selectBank("Scotiabank (CSV)");
      await waitFor(() =>
        expect(screen.getByText("New Westminstbc")).toBeInTheDocument()
      );

      fireEvent.click(screen.getByLabelText(/swap payee and memo/i));
      const first = screen.getAllByRole("row")[1]!;
      const cells = within(first).getAllByRole("cell");
      expect(cells[1]!.textContent).toBe("taverna greka");
      expect(cells[2]!.textContent).toBe("New Westminstbc");

      // The blank Sub-description row has no separate memo, so swapping
      // leaves it without a payee and it is skipped like any other swap.
      expect(screen.getByText(/2 importable · 1 skipped/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^import 2 transactions$/i }));
      await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
      const [arg] = onImport.mock.calls[0] as [
        { accountId: number; swap: boolean; dateFormat?: string; csv: string }
      ];
      expect(arg.accountId).toBe(1);
      expect(arg.swap).toBe(true);
      expect(arg.dateFormat).toBe("auto");
      expect(arg.csv).toContain("Date,Payee,Category,Memo,Outflow,Inflow");
      expect(arg.csv).toContain("2025-05-10,New Westminstbc,,taverna greka,37.88,");
    });

    it("filters preview rows with the inclusive import-from date", async () => {
      const file = makeNamedTextFile(
        [
          "Filter,Date,Description,Sub-description,Status,Type of Transaction,Amount",
          ",2025-05-10,taverna greka,New Westminstbc,posted,Debit,37.88",
          ",2025-04-29,thank you,U,posted,Credit,-5124.07",
          ",2025-05-08,netflix,,posted,Debit,23.99",
        ].join("\n"),
        "scotia.csv"
      );
      renderBankModal(file);
      await waitFor(() => expect(screen.getByText(/3 importable/)).toBeInTheDocument());

      fireEvent.change(screen.getByLabelText("Import from date"), {
        target: { value: "2025-05-01" },
      });
      await waitFor(() => expect(screen.getByText(/2 importable/)).toBeInTheDocument());
      expect(screen.queryByText("thank you")).not.toBeInTheDocument();
      expect(screen.getByText("netflix")).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("Import from date"), {
        target: { value: "2030-01-01" },
      });
      await waitFor(() =>
        expect(screen.getByText("No transactions found")).toBeInTheDocument()
      );
      expect(screen.getByRole("button", { name: /^import 0 transactions$/i })).toBeDisabled();
    });

    it("parses an AMEX XLS workbook and previews payee/memo/amount", async () => {
      const file = makeBinaryFile(amexWorkbookBytes(), "summary.xls");
      const { onImport } = renderBankModal(file);

      await waitFor(() => expect(screen.getByText("Starbucks")).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Bank statement format" })).toHaveTextContent(
        "American Express (XLS)"
      );
      expect(screen.getByText("COFFEE SHOP")).toBeInTheDocument();
      expect(screen.getByText("-$10.50")).toBeInTheDocument();
      expect(screen.getByText("$200.00")).toBeInTheDocument();
      expect(screen.getByText(/2 importable · 0 skipped/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^import 2 transactions$/i }));
      await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
      const [arg] = onImport.mock.calls[0] as [{ csv: string }];
      expect(arg.csv).toContain("2026-09-15,Starbucks,,COFFEE SHOP,10.50,");
      expect(arg.csv).toContain("2026-09-16,PAYMENT - THANK YOU,,,,200.00");
    });

    it("flags bank rows that duplicate existing transactions", async () => {
      const existing: Transaction[] = [
        {
          id: 1,
          accountId: 1,
          categoryId: null,
          date: "2026-09-15",
          payee: "Interest Paid",
          memo: "",
          amount: "1234",
          status: "c",
          flagColor: null,
          parentId: null,
          transferAccountId: null,
        },
      ];
      const file = makeNamedTextFile(
        "Transfer date,Description,Amount\n15 Sep 2026,Interest Paid,$12.34",
        "eqbank.csv"
      );
      renderBankModal(file, vi.fn().mockResolvedValue(undefined), existing);
      await waitFor(() =>
        expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument()
      );
      expect(screen.getByRole("button", { name: /^import 0 transactions$/i })).toBeDisabled();
    });

    it("parses newer Scotia Balance-column exports and flags duplicates by raw descriptor", async () => {
      const existing: Transaction[] = [
        {
          id: 1,
          accountId: 1,
          categoryId: null,
          date: "2025-02-13",
          payee: "Transfer : EquatePlus SAP",
          memo: "stock sale",
          amount: "501606",
          status: "c",
          flagColor: null,
          parentId: null,
          transferAccountId: null,
          importedPayee: "1/Equatex Ag-0102",
        },
      ];
      const file = makeNamedTextFile(
        [
          "Filter,Date,Description,Sub-description,Type of Transaction,Amount,Balance",
          '"All available transactions (up to 2 years), From date=2024-12-22",2026-12-17,service charge,Monthly Fees ,Debit,-3.95,423.48',
          ',"2025-02-13","credit memo","1/Equatex Ag-0102 ",Credit,5016.06,5179.55',
        ].join("\n"),
        "Basic_7624_122226.csv"
      );
      renderBankModal(file, vi.fn().mockResolvedValue(undefined), existing);
      await waitFor(() => expect(screen.getByText("1/Equatex Ag-0102")).toBeInTheDocument());
      expect(screen.getByText("$5,016.06")).toBeInTheDocument();
      expect(screen.getByText("-$3.95")).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByText("1 row(s) are duplicates and will be skipped")).toBeInTheDocument()
      );
      expect(screen.getByText(/1 importable · 1 skipped/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
    });

    it("flags EQ Bank re-imports that match YNAB4 importedPayee with renamed/transfer payees and shifted dates", async () => {
      const existing: Transaction[] = [
        {
          id: 1,
          accountId: 1,
          categoryId: null,
          date: "2026-12-01",
          payee: "EQ Bank",
          memo: "interest",
          amount: "30348",
          status: "c",
          flagColor: null,
          parentId: null,
          transferAccountId: null,
          importedPayee: "Interest received",
        },
        {
          id: 2,
          accountId: 1,
          categoryId: null,
          date: "2026-12-15",
          payee: "Transfer : AMEX Cobalt",
          memo: "",
          amount: "-319173",
          status: "c",
          flagColor: null,
          parentId: null,
          transferAccountId: 2,
          importedPayee: "Payment to AMERICAN EXPRESS CARDS INCL LOC PRO",
        },
      ];
      const file = makeNamedTextFile(
        [
          "Transfer date,Description,Amount",
          "21 Dec 2026,Payment to AMERICAN EXPRESS CARDS INCL LOC PRO,-$3191.73",
          "01 Dec 2026,Interest received,$303.48",
          "22 Dec 2026,Coffee Shop,-$4.50",
        ].join("\n"),
        "eqbank.csv"
      );
      renderBankModal(file, vi.fn().mockResolvedValue(undefined), existing);
      await waitFor(() => expect(screen.getByText("Coffee Shop")).toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getByText("2 row(s) are duplicates and will be skipped")).toBeInTheDocument()
      );
      expect(screen.getByText(/1 importable · 2 skipped/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^import 1 transaction$/i })).toBeEnabled();
    });
  });
});
