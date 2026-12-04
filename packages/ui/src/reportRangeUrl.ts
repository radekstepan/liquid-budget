import { isValidISOMonth } from "@ynab/logic";

export type ReportRange = { from: string; to: string };

/**
 * Reads the Reports From/To range from a URL search string. Invalid or
 * missing sides are omitted so the caller can fall back to its computed
 * defaults. Keeping this pure makes the hard-reload path testable without
 * touching `window`.
 */
export function parseReportRange(search: string): Partial<ReportRange> {
  const params = new URLSearchParams(search);
  const from = params.get("from");
  const to = params.get("to");
  const range: Partial<ReportRange> = {};
  if (from && isValidISOMonth(from)) range.from = from;
  if (to && isValidISOMonth(to)) range.to = to;
  return range;
}

/**
 * Returns `pathname` + search with the Reports range applied, preserving any
 * unrelated query params already on the URL.
 */
export function buildReportsUrl(
  pathname: string,
  search: string,
  from: string,
  to: string
): string {
  const params = new URLSearchParams(search);
  params.set("from", from);
  params.set("to", to);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
