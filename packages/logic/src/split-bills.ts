import type { AccountKind } from "./types.js";

/** Minimal account shape needed to describe a split-bill flow. */
export type SplitBillAccountRef = {
  name: string;
  kind: AccountKind | string;
};

/**
 * Explain a split-bill account's side of a transaction for the Add/Edit
 * modal. The message is only shown when the selected account (or, for a
 * transfer, its destination) is a split-bill account.
 *
 * Sign convention matches the register: `amountCents` is signed from the
 * selected source account's perspective. A transfer destination sees the
 * opposite sign, so an outflow from the user's checking account into a
 * split-bill account (an inflow to that account) reads as "You paid for X",
 * while money coming from the split-bill account reads as "X paid for you".
 */
export function splitBillMessage(opts: {
  account?: SplitBillAccountRef | null;
  transferAccount?: SplitBillAccountRef | null;
  amountCents: number;
}): string | null {
  const raw = Number.isFinite(opts.amountCents) ? Math.round(opts.amountCents) : 0;
  if (raw === 0) return null;

  let splitAccount: SplitBillAccountRef | null = null;
  let effectiveAmount = raw;
  if (opts.account?.kind === "split") {
    splitAccount = opts.account;
  } else if (opts.transferAccount?.kind === "split") {
    splitAccount = opts.transferAccount;
    effectiveAmount = -raw;
  }
  if (!splitAccount) return null;

  const name = splitAccount.name.trim();
  if (!name) return null;
  return effectiveAmount < 0 ? `${name} paid for you` : `You paid for ${name}`;
}
