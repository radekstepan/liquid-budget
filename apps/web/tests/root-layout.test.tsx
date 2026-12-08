import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isValidElement, type ReactElement } from "react";
import { THEME_IDS } from "@ynab/theme";
import RootLayout from "../src/app/layout";

describe("RootLayout", () => {
  it("pre-paint script restores every known theme id", () => {
    // themes.ts requires THEME_IDS and this script to stay in sync: any id
    // missing here flashes the default sidebar on reload.
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      path.resolve(here, "../src/app/layout.tsx"),
      "utf8"
    );
    for (const id of THEME_IDS) {
      expect(source, `pre-paint script is missing theme "${id}"`).toContain(
        `v==="${id}"`
      );
    }
  });

  it("suppresses hydration warnings on <html> for the theme pre-paint script", () => {
    // The synchronous theme script sets data-theme on <html> before React
    // hydrates, so the client attribute intentionally differs from the
    // server HTML. Without suppressHydrationWarning this logs a hydration
    // mismatch error on every load with a non-default theme.
    const el = RootLayout({ children: "x" }) as ReactElement<{
      suppressHydrationWarning?: boolean;
    }>;
    expect(isValidElement(el)).toBe(true);
    expect(el.type).toBe("html");
    expect(el.props.suppressHydrationWarning).toBe(true);
  });
});
