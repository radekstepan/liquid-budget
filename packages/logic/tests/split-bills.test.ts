import { describe, expect, it } from "vitest";
import { splitBillMessage } from "../src/split-bills.js";

const Susie = { name: "Susie", kind: "split" };
const Parents = { name: "Parents", kind: "split" };
const Checking = { name: "Chequing", kind: "liquid" };
const Card = { name: "AMEX Cobalt", kind: "credit" };

describe("splitBillMessage", () => {
  it("explains outflows and inflows on a split-bill account", () => {
    expect(splitBillMessage({ account: Susie, amountCents: -1250 })).toBe(
      "Susie paid for you"
    );
    expect(splitBillMessage({ account: Susie, amountCents: 1250 })).toBe(
      "You paid for Susie"
    );
    expect(splitBillMessage({ account: Parents, amountCents: -500 })).toBe(
      "Parents paid for you"
    );
    expect(splitBillMessage({ account: Parents, amountCents: 500 })).toBe(
      "You paid for Parents"
    );
  });

  it("inverts the source sign when the split-bill account is the transfer destination", () => {
    // Outflow from checking into Susie = Susie receives money = you paid for Susie.
    expect(
      splitBillMessage({
        account: Checking,
        transferAccount: Susie,
        amountCents: -10000,
      })
    ).toBe("You paid for Susie");
    // Inflow into checking from Susie = Susie paid for you.
    expect(
      splitBillMessage({
        account: Checking,
        transferAccount: Susie,
        amountCents: 10000,
      })
    ).toBe("Susie paid for you");
  });

  it("uses the source split-bill account's own sign for transfers out of it", () => {
    expect(
      splitBillMessage({
        account: Susie,
        transferAccount: Checking,
        amountCents: -5000,
      })
    ).toBe("Susie paid for you");
    expect(
      splitBillMessage({
        account: Susie,
        transferAccount: Checking,
        amountCents: 5000,
      })
    ).toBe("You paid for Susie");
  });

  it("returns null for ordinary accounts, zero amounts, or unnamed split accounts", () => {
    expect(splitBillMessage({ account: Checking, amountCents: -100 })).toBeNull();
    expect(
      splitBillMessage({ account: Card, transferAccount: Checking, amountCents: 100 })
    ).toBeNull();
    expect(splitBillMessage({ account: Susie, amountCents: 0 })).toBeNull();
    expect(splitBillMessage({ account: { name: "  ", kind: "split" }, amountCents: 100 })).toBeNull();
    expect(splitBillMessage({ account: null, amountCents: 100 })).toBeNull();
  });

  it("works with credit-card sources transferring to a split-bill account", () => {
    expect(
      splitBillMessage({
        account: Card,
        transferAccount: Susie,
        amountCents: -995,
      })
    ).toBe("You paid for Susie");
  });
});
