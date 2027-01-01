import { num } from "./format.js";
import type { Account, Category, CategoryGroup, Transaction } from "./types.js";

export type RegisterCsvInput = {
  accountId: number;
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  groups: CategoryGroup[];
};

const HEADER = "Date,Payee,Category,Memo,Outflow,Inflow,Running Balance,";

/**
 * YNAB4-style register file name for an account export.
 */
export function registerCsvFileName(accountName: string): string {
  return `${accountName.replace(/[\\/:*?"<>|]/g, "-")}-Register.csv`;
}

function escapeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Signed cents to `$1,418.48` / `-$21.94` / `$0.00`. */
function formatMoney(cents: number): string {
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const grouped = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}$${grouped}.${(abs % 100).toString().padStart(2, "0")}`;
}

/** `2026-05-01` to `01/05/2026`; anything unexpected passes through untouched. */
function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y != null && m != null && d != null ? `${d}/${m}/${y}` : iso;
}

/**
 * Builds a YNAB4 register CSV (`Date,Payee,Category,Memo,Outflow,Inflow,
 * Running Balance,` with CRLF endings) for one account, mirroring the
 * register's own row semantics:
 *
 * - Transfers render as `Transfer : <other account>` with an empty category,
 *   incoming or outgoing depending on which side is exported.
 * - Splits emit one row per leg with a `(Split i/n)` memo prefix; every leg
 *   of a split shows the same running balance — the balance after the whole
 *   parent — exactly like the source file. Leg numbering is within the full
 *   split, so an incoming leg viewed from the destination side keeps its
 *   original number (e.g. `(Split 2/2)`).
 * - The running balance accumulates forward from zero in date-ascending
 *   (then id-ascending) order; the account's Starting Balance transaction is
 *   just a regular row.
 */
export function buildRegisterCsv(input: RegisterCsvInput): string {
  const { accountId, accounts, transactions, categories, groups } = input;
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const byId = new Map(transactions.map((t) => [t.id, t]));

  const childrenByParent = new Map<number, Transaction[]>();
  const parentIds = new Set<number>();
  for (const t of transactions) {
    if (t.parentId == null) continue;
    parentIds.add(t.parentId);
    const list = childrenByParent.get(t.parentId);
    if (list) list.push(t);
    else childrenByParent.set(t.parentId, [t]);
  }

  const touchesAccount = (t: Transaction) => t.accountId === accountId || t.transferAccountId === accountId;
  // Source side wins the degenerate self-transfer so the row renders once.
  const isIncoming = (t: Transaction) => t.transferAccountId === accountId && t.accountId !== accountId;

  const categoryLabel = (categoryId: number | null | undefined): string => {
    if (categoryId == null) return "";
    const cat = categoryById.get(categoryId);
    if (!cat) return "";
    const group = groupById.get(cat.groupId);
    return group ? `${group.name}:${cat.name}` : cat.name;
  };

  type Leg = { payee: string; category: string; memo: string; cents: number };
  type RowGroup = { date: string; id: number; legs: Leg[] };
  const rowGroups: RowGroup[] = [];

  const transferName = (id: number): string => accountById.get(id)?.name ?? "Unknown";

  const singleLeg = (t: Transaction): Leg => {
    const incoming = isIncoming(t);
    if (incoming) {
      return { payee: `Transfer : ${transferName(t.accountId)}`, category: "", memo: t.memo ?? "", cents: -num(t.amount) };
    }
    if (t.transferAccountId != null) {
      return { payee: `Transfer : ${transferName(t.transferAccountId)}`, category: "", memo: t.memo ?? "", cents: num(t.amount) };
    }
    return { payee: t.payee, category: categoryLabel(t.categoryId), memo: t.memo ?? "", cents: num(t.amount) };
  };

  const splitLeg = (leg: Transaction, legIndex: number, legTotal: number, fallbackPayee: string): Leg => {
    const base = singleLeg(leg);
    const memo = leg.memo ? `(Split ${legIndex}/${legTotal}) ${leg.memo}` : `(Split ${legIndex}/${legTotal})`;
    // Legs without their own payee inherit the parent's (never for transfers).
    const payee = leg.transferAccountId == null && !leg.payee ? fallbackPayee : base.payee;
    return { ...base, payee, memo };
  };

  // Splits owned by this account: every leg is visible.
  const visibleParents = new Set<number>();
  for (const t of transactions) {
    if (t.parentId != null || !parentIds.has(t.id) || t.accountId !== accountId) continue;
    visibleParents.add(t.id);
    const legs = [...(childrenByParent.get(t.id) ?? [])].sort((a, b) => a.id - b.id);
    if (legs.length === 0) continue;
    rowGroups.push({
      date: t.date,
      id: t.id,
      legs: legs.map((leg, i) => splitLeg(leg, i + 1, legs.length, t.payee)),
    });
  }

  // Plain rows (split parents are emitted as leg groups above, never as rows).
  for (const t of transactions) {
    if (t.parentId != null || parentIds.has(t.id)) continue;
    if (!touchesAccount(t)) continue;
    rowGroups.push({ date: t.date, id: t.id, legs: [singleLeg(t)] });
  }

  // Legs of foreign splits that land in this account: only the incoming legs
  // are visible, still numbered within the full split. A leg held directly
  // (orphan, or a foreign-parented leg on this account) is a plain row.
  const incomingByParent = new Map<number, Transaction[]>();
  for (const t of transactions) {
    if (t.parentId == null || visibleParents.has(t.parentId)) continue;
    if (!touchesAccount(t)) continue;
    if (isIncoming(t)) {
      const list = incomingByParent.get(t.parentId);
      if (list) list.push(t);
      else incomingByParent.set(t.parentId, [t]);
    } else {
      rowGroups.push({ date: t.date, id: t.id, legs: [singleLeg(t)] });
    }
  }
  for (const [parentId, legs] of incomingByParent) {
    legs.sort((a, b) => a.id - b.id);
    const parent = byId.get(parentId);
    const all = [...(childrenByParent.get(parentId) ?? legs)].sort((a, b) => a.id - b.id);
    const indexById = new Map(all.map((leg, i) => [leg.id, i + 1]));
    rowGroups.push({
      date: parent?.date ?? legs[0]!.date,
      id: parent?.id ?? legs[0]!.id,
      legs: legs.map((leg) => splitLeg(leg, indexById.get(leg.id) ?? 1, all.length, parent?.payee ?? leg.payee)),
    });
  }

  rowGroups.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));

  const lines = [HEADER];
  let balance = 0;
  for (const group of rowGroups) {
    balance += group.legs.reduce((sum, leg) => sum + leg.cents, 0);
    const running = formatMoney(balance);
    for (const leg of group.legs) {
      const outflow = formatMoney(leg.cents < 0 ? -leg.cents : 0);
      const inflow = formatMoney(leg.cents > 0 ? leg.cents : 0);
      lines.push(
        [formatDate(group.date), leg.payee, leg.category, leg.memo, outflow, inflow, running, ""]
          .map(escapeCsvCell)
          .join(",")
      );
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}
