// apps/web/tests/e2e/import-bank.spec.ts
//
// E2E for the "Import Bank CSV/XLS" flow powered by the bank-to-ynab4 bank
// configurations (EQ Bank, AMEX XLS, Scotiabank, TD):
//
//   - preview shows the rows as they will land in this app (date, payee, memo,
//     amount) and lets the user switch banks / swap payee and memo
//   - AMEX XLS workbooks parse through SheetJS and honor rename rules
//   - TD headerless CSV supports the inclusive import-from date filter
//   - importing writes Uncleared ("u") rows into the selected account and
//     re-uploading the same statement previews them as skipped duplicates
//
// Mutates the shared E2E test DB, so serial + reset to the demo seed around
// every test (same convention as import-csv.spec.ts / import.spec.ts).
test.describe.configure({ mode: "serial" });
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as XLSX from "xlsx";
import { selectModalOption } from "./helpers";

async function resetToDemo(request: APIRequestContext) {
  const res = await request.post("/api/reset");
  expect(res.ok()).toBe(true);
}

async function openDemo(page: Page, request: APIRequestContext) {
  await resetToDemo(request);
  await page.goto("/");
  await expect(page.getByText("Loading budget")).toBeHidden({ timeout: 15_000 });
  await expect(page.getByText("TD Unlimited Chequing")).toBeVisible();
}

async function openBankImport(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer }
) {
  await page.getByRole("button", { name: "Settings" }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByText("Import Bank CSV/XLS").click(),
  ]);
  await chooser.setFiles(file);
  const modal = page.locator(".y-modal").last();
  await expect(modal.getByText(/Import Bank CSV\/XLS/)).toBeVisible();
  return modal;
}

function amexXls(): Buffer {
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
  return XLSX.write(wb, { bookType: "biff8", type: "buffer" }) as Buffer;
}

test("Scotiabank CSV previews payee/memo, swaps them, and imports into the chosen account", async ({
  page,
  request,
}) => {
  await openDemo(page, request);
  const budget = await (await request.get("/api/budget")).json();
  const amex = budget.accounts.find((a: { name: string }) => a.name === "AMEX Cobalt");
  expect(amex?.id).toBeTruthy();

  const modal = await openBankImport(page, {
    name: "scotia.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Filter,Date,Description,Sub-description,Status,Type of Transaction,Amount",
        ",2026-09-10,TAVERNA GREEKA,New Westminster BC,posted,Debit,37.88",
        ",2026-09-11,THANK YOU,U,posted,Credit,-50.00",
      ].join("\n"),
      "utf-8"
    ),
  });

  // .csv defaults to EQ Bank, so the mismatch is called out until the bank is chosen.
  await expect(modal.getByText("Could not parse bank statement")).toBeVisible();
  await modal.getByLabel("Bank statement format").selectOption("scotiabank");

  await expect(modal.getByText("TAVERNA GREEKA")).toBeVisible();
  await expect(modal.getByText("New Westminster BC")).toBeVisible();
  await expect(modal.getByText("-$37.88")).toBeVisible();
  await expect(modal.getByText("$50.00")).toBeVisible();
  await expect(modal.getByRole("button", { name: /^Import 2 transactions$/ })).toBeEnabled();

  await selectModalOption(modal, "Account", "AMEX Cobalt", page);

  await modal.getByText("Swap Payee and Memo").click();
  const firstRow = modal.locator("table.y-table tbody tr.y-row").first();
  await expect(firstRow.locator("td").nth(1)).toHaveText("TAVERNA GREEKA");
  await expect(firstRow.locator("td").nth(2)).toHaveText("New Westminster BC");

  await modal.getByRole("button", { name: /^Import 2 transactions$/ }).click();
  await expect(modal).toBeHidden();

  const after = await (await request.get("/api/budget")).json();
  const imported = after.transactions.find(
    (t: { date: string; payee: string }) =>
      t.date === "2026-09-10" && t.payee === "TAVERNA GREEKA"
  );
  expect(imported).toMatchObject({
    accountId: amex.id,
    amount: "-3788",
    memo: "New Westminster BC",
    status: "u",
  });
  const refund = after.transactions.find(
    (t: { date: string; payee: string }) =>
      t.date === "2026-09-11" && t.payee === "THANK YOU"
  );
  expect(refund).toMatchObject({ accountId: amex.id, amount: "5000", status: "u" });

  await resetToDemo(request);
});

test("AMEX XLS imports through the chosen account, applies rename rules, and flags duplicates", async ({
  page,
  request,
}) => {
  await openDemo(page, request);
  const budget = await (await request.get("/api/budget")).json();
  const amex = budget.accounts.find((a: { name: string }) => a.name === "AMEX Cobalt");
  expect(amex?.id).toBeTruthy();

  const rule = await request.post("/api/rename-rules", {
    data: { sourcePattern: "Starbucks", targetPayee: "Starbucks Coffee" },
  });
  expect(rule.ok()).toBe(true);
  // Reload so the client has the new rename rule for its preview.
  await page.reload();
  await expect(page.getByText("Loading budget")).toBeHidden({ timeout: 15_000 });

  const modal = await openBankImport(page, {
    name: "summary.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: amexXls(),
  });

  await expect(modal.getByLabel("Bank statement format")).toHaveValue("amex");
  await expect(modal.getByText("Starbucks Coffee")).toBeVisible();
  await expect(modal.getByText("COFFEE SHOP")).toBeVisible();
  await expect(modal.getByText("PAYMENT - THANK YOU")).toBeVisible();
  await expect(modal.getByText("-$10.50")).toBeVisible();
  await expect(modal.getByText("$200.00")).toBeVisible();

  await selectModalOption(modal, "Account", "AMEX Cobalt", page);
  await modal.getByRole("button", { name: /^Import 2 transactions$/ }).click();
  await expect(modal).toBeHidden();

  const after = await (await request.get("/api/budget")).json();
  const purchase = after.transactions.find(
    (t: { date: string; payee: string }) =>
      t.date === "2026-09-15" && t.payee === "Starbucks Coffee"
  );
  expect(purchase).toMatchObject({
    accountId: amex.id,
    amount: "-1050",
    memo: "COFFEE SHOP",
    status: "u",
  });
  const payment = after.transactions.find(
    (t: { date: string; payee: string }) =>
      t.date === "2026-09-16" && t.payee === "PAYMENT - THANK YOU"
  );
  expect(payment).toMatchObject({ accountId: amex.id, amount: "20000", status: "u" });

  // Re-uploading the same statement previews both rows as duplicates.
  // Re-open the modal without resetting: the import reloaded the budget data.
  const again = await openBankImport(page, {
    name: "summary.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: amexXls(),
  });
  await selectModalOption(again, "Account", "AMEX Cobalt", page);
  await expect(again.getByText("2 row(s) are duplicates and will be skipped")).toBeVisible();
  await expect(again.getByText(/0 importable · 2 skipped/)).toBeVisible();
  await expect(again.getByRole("button", { name: /^Import 0 transactions$/ })).toBeDisabled();
  await again.getByRole("button", { name: "Cancel" }).click();

  await resetToDemo(request);
});

test("TD headerless CSV previews rows and honors the import-from date filter", async ({
  page,
  request,
}) => {
  await openDemo(page, request);

  const modal = await openBankImport(page, {
    name: "td-activity.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "2026-09-21,DEBIT PURCHASE,12.34,,100.00",
        "2026-09-22,DEPOSIT,,50.00,150.00",
        "2026-09-23,LATE FEE,5.00,,145.00",
      ].join("\n"),
      "utf-8"
    ),
  });

  await modal.getByLabel("Bank statement format").selectOption("td");
  await expect(modal.getByText("DEBIT PURCHASE")).toBeVisible();
  await expect(modal.getByText("-$12.34")).toBeVisible();
  await expect(modal.getByText("$50.00")).toBeVisible();
  await expect(modal.getByRole("button", { name: /^Import 3 transactions$/ })).toBeEnabled();

  await modal.getByLabel("Import from date").fill("2026-09-22");
  await expect(modal.getByText(/2 importable · 0 skipped/)).toBeVisible();
  await expect(modal.getByText("DEBIT PURCHASE")).toHaveCount(0);
  await expect(modal.getByText("DEPOSIT")).toBeVisible();

  await modal.getByRole("button", { name: /^Import 2 transactions$/ }).click();
  await expect(modal).toBeHidden();

  const after = await (await request.get("/api/budget")).json();
  expect(
    after.transactions.some(
      (t: { date: string; payee: string }) =>
        t.date === "2026-09-21" && t.payee === "DEBIT PURCHASE"
    )
  ).toBe(false);
  const deposit = after.transactions.find(
    (t: { date: string; payee: string }) => t.date === "2026-09-22" && t.payee === "DEPOSIT"
  );
  expect(deposit).toMatchObject({ amount: "5000", status: "u" });
  const fee = after.transactions.find(
    (t: { date: string; payee: string }) => t.date === "2026-09-23" && t.payee === "LATE FEE"
  );
  expect(fee).toMatchObject({ amount: "-500", status: "u" });

  await resetToDemo(request);
});

test("EQ Bank CSV smart-defaults and previews then imports all rows", async ({
  page,
  request,
}) => {
  await openDemo(page, request);

  const modal = await openBankImport(page, {
    name: "eqbank.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Transfer date,Description,Amount",
        "15 Sep 2026,Interest Paid,$12.34",
        "16 Sep 2026,Coffee Shop,-4.50",
      ].join("\n"),
      "utf-8"
    ),
  });

  await expect(modal.getByLabel("Bank statement format")).toHaveValue("eqbank");
  await expect(modal.getByText("2026-09-15")).toBeVisible();
  await expect(modal.getByText("Interest Paid")).toBeVisible();
  await expect(modal.getByText("-$4.50")).toBeVisible();
  await expect(modal.getByRole("button", { name: /^Import 2 transactions$/ })).toBeEnabled();

  await modal.getByRole("button", { name: /^Import 2 transactions$/ }).click();
  await expect(modal).toBeHidden();

  const after = await (await request.get("/api/budget")).json();
  const interest = after.transactions.find(
    (t: { date: string; payee: string }) => t.date === "2026-09-15" && t.payee === "Interest Paid"
  );
  expect(interest).toMatchObject({ amount: "1234", status: "u" });
  const coffee = after.transactions.find(
    (t: { date: string; payee: string }) => t.date === "2026-09-16" && t.payee === "Coffee Shop"
  );
  expect(coffee).toMatchObject({ amount: "-450", status: "u" });

  await resetToDemo(request);
});
