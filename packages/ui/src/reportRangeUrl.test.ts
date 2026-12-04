import { describe, expect, it } from "vitest";
import { buildReportsUrl, parseReportRange } from "./reportRangeUrl.js";

describe("parseReportRange", () => {
  it("reads a valid from/to pair", () => {
    expect(parseReportRange("?from=2026-01&to=2026-12")).toEqual({
      from: "2026-01",
      to: "2026-12",
    });
  });

  it("omits missing or invalid sides", () => {
    expect(parseReportRange("")).toEqual({});
    expect(parseReportRange("?from=june&to=2026-12")).toEqual({ to: "2026-12" });
    expect(parseReportRange("?from=2026-01&to=")).toEqual({ from: "2026-01" });
  });

  it("ignores unrelated params", () => {
    expect(parseReportRange("?foo=bar&to=2026-03")).toEqual({ to: "2026-03" });
  });
});

describe("buildReportsUrl", () => {
  it("sets from/to and preserves unrelated params", () => {
    expect(
      buildReportsUrl("/reports", "?foo=bar", "2026-01", "2026-12")
    ).toBe("/reports?foo=bar&from=2026-01&to=2026-12");
  });

  it("replaces an existing range", () => {
    expect(
      buildReportsUrl("/reports", "?from=2025-01&to=2025-02", "2026-01", "2026-12")
    ).toBe("/reports?from=2026-01&to=2026-12");
  });
});
