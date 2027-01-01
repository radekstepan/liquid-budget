import { describe, expect, it } from "vitest";
import { buildRegisterCsv, registerCsvFileName } from "../src/csv-export.js";
import type { Account, Category, CategoryGroup, Transaction } from "../src/types.js";

const accounts: Account[] = [
  { id: 1, name: "AMEX Cobalt", kind: "credit", groupLabel: "Credit", balance: "0", onBudget: true, sort: 0 },
  { id: 4, name: "Susie", kind: "liquid", groupLabel: "Liquid", balance: "0", onBudget: true, sort: 1 },
];

const groups: CategoryGroup[] = [
  { id: 1, name: "Needs", sort: 0, isCreditCardPayments: false },
  { id: 2, name: "Income", sort: 1, isCreditCardPayments: false },
  { id: 3, name: "Wants", sort: 2, isCreditCardPayments: false },
];

const categories: Category[] = [
  { id: 10, groupId: 2, name: "Available this month", sort: 0, carryover: "0", goalTarget: null, linkedAccountId: null },
  { id: 11, groupId: 1, name: "Groceries", sort: 1, carryover: "0", goalTarget: null, linkedAccountId: null },
  { id: 13, groupId: 3, name: "Car Rental, Petrol", sort: 2, carryover: "0", goalTarget: null, linkedAccountId: null },
];

const tx = (t: Partial<Transaction> & { id: number; accountId: number }): Transaction => ({
  categoryId: null,
  date: "2026-01-01",
  payee: "",
  memo: "",
  amount: "0",
  status: "c",
  ...t,
});

describe("buildRegisterCsv", () => {
  it("matches the YNAB4 register layout: starting balance, transfers, splits, running balance", () => {
    const transactions = [
      tx({ id: 1, accountId: 4, date: "2026-05-01", payee: "Starting Balance", categoryId: 10, amount: "0" }),
      tx({ id: 2, accountId: 4, date: "2026-05-26", payee: "Post Office", categoryId: 11, memo: "Peter postage", amount: "-2194" }),
      tx({
        id: 3,
        accountId: 1,
        transferAccountId: 4,
        date: "2026-06-01",
        payee: "Transfer : Susie",
        memo: "Ricky's Country Restaurant",
        amount: "-1523",
      }),
      tx({ id: 7, accountId: 4, date: "2026-06-19", payee: "Apollo Automotive Centre", categoryId: 13, memo: "car repair", amount: "-141848" }),
      tx({ id: 4, accountId: 4, date: "2026-11-26", payee: "Costco", amount: "-32603" }),
      tx({ id: 5, parentId: 4, accountId: 4, date: "2026-11-26", payee: "Costco", categoryId: 11, memo: "White Spot (4x $40 gift card)", amount: "-13600" }),
      tx({ id: 6, parentId: 4, accountId: 4, date: "2026-11-26", payee: "Costco", categoryId: 11, memo: "Costco", amount: "-19003" }),
    ];
    const csv = buildRegisterCsv({ accountId: 4, accounts, transactions, categories, groups });
    expect(csv).toBe(
      [
        "Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,",
        "01/05/2026,Starting Balance,Income:Available this month,,$0.00,$0.00,$0.00,",
        "26/05/2026,Post Office,Needs:Groceries,Peter postage,$21.94,$0.00,-$21.94,",
        "01/06/2026,Transfer : AMEX Cobalt,,Ricky's Country Restaurant,$0.00,$15.23,-$6.71,",
        '19/06/2026,Apollo Automotive Centre,"Wants:Car Rental, Petrol",car repair,"$1,418.48",$0.00,"-$1,425.19",',
        '26/11/2026,Costco,Needs:Groceries,(Split 1/2) White Spot (4x $40 gift card),$136.00,$0.00,"-$1,751.22",',
        '26/11/2026,Costco,Needs:Groceries,(Split 2/2) Costco,$190.03,$0.00,"-$1,751.22",',
        "",
      ].join("\r\n")
    );
  });

  it("renders outgoing transfers, transfer legs, escaping, and same-date id order", () => {
    const transactions = [
      tx({
        id: 3,
        accountId: 1,
        transferAccountId: 4,
        date: "2026-06-01",
        payee: "Transfer : Susie",
        memo: "Ricky's Country Restaurant",
        amount: "-1523",
      }),
      tx({ id: 15, accountId: 1, date: "2026-06-01", payee: "AAA", categoryId: 11, amount: "-100" }),
      tx({ id: 10, accountId: 1, date: "2026-12-23", payee: "Amazon", amount: "-11254" }),
      tx({ id: 11, parentId: 10, accountId: 1, date: "2026-12-23", payee: "Amazon", categoryId: 11, amount: "-9566" }),
      tx({ id: 12, parentId: 10, accountId: 1, date: "2026-12-23", payee: "Amazon", transferAccountId: 4, amount: "-1688" }),
      tx({ id: 13, accountId: 1, date: "2026-12-24", payee: "Mystery", memo: 'say "hi", ok', amount: "5000" }),
      tx({ id: 14, accountId: 1, date: "2026-12-25", payee: "Ghost", categoryId: 999, amount: "-100" }),
    ];
    const csv = buildRegisterCsv({ accountId: 1, accounts, transactions, categories, groups });
    expect(csv).toBe(
      [
        "Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,",
        "01/06/2026,Transfer : Susie,,Ricky's Country Restaurant,$15.23,$0.00,-$15.23,",
        "01/06/2026,AAA,Needs:Groceries,,$1.00,$0.00,-$16.23,",
        "23/12/2026,Amazon,Needs:Groceries,(Split 1/2),$95.66,$0.00,-$128.77,",
        "23/12/2026,Transfer : Susie,,(Split 2/2),$16.88,$0.00,-$128.77,",
        '24/12/2026,Mystery,,"say ""hi"", ok",$0.00,$50.00,-$78.77,',
        "25/12/2026,Ghost,,,$1.00,$0.00,-$79.77,",
        "",
      ].join("\r\n")
    );
  });

  it("shows only the incoming leg on the destination side, numbered within the full split", () => {
    const transactions = [
      tx({ id: 20, accountId: 1, date: "2026-12-23", payee: "Amazon", amount: "-11254" }),
      tx({ id: 21, parentId: 20, accountId: 1, date: "2026-12-23", payee: "Amazon", categoryId: 11, amount: "-9566" }),
      tx({
        id: 22,
        parentId: 20,
        accountId: 1,
        transferAccountId: 4,
        date: "2026-12-23",
        payee: "Amazon",
        memo: "Susie share",
        amount: "-1688",
      }),
    ];
    const csv = buildRegisterCsv({ accountId: 4, accounts, transactions, categories, groups });
    expect(csv).toBe(
      [
        "Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,",
        "23/12/2026,Transfer : AMEX Cobalt,,(Split 2/2) Susie share,$0.00,$16.88,$16.88,",
        "",
      ].join("\r\n")
    );
  });

  it("emits a header-only file for an account with no rows", () => {
    const csv = buildRegisterCsv({ accountId: 4, accounts, transactions: [], categories, groups });
    expect(csv).toBe("Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,\r\n");
  });
});

describe("registerCsvFileName", () => {
  it("names the file after the account", () => {
    expect(registerCsvFileName("AMEX Cobalt")).toBe("AMEX Cobalt-Register.csv");
  });

  it("sanitizes filesystem-hostile characters", () => {
    expect(registerCsvFileName('A/B\\C:D*E?F"G<H>I|J')).toBe("A-B-C-D-E-F-G-H-I-J-Register.csv");
  });
});
