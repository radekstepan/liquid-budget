import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The housing replay script is personal data and is gitignored, so this guard
 * runs only where the script exists. It is intentionally value-free: it pins
 * the non-destructive contract without committing names or amounts.
 *
 * The behavioural suite (temp copy of the budget, duplicate-leg abort, sweep
 * move) lives next to it in the gitignored
 * `replay-housing-restructure.personal.test.ts`.
 */
const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const SCRIPT = join(REPO_ROOT, "apps/web/scripts/replay-housing-restructure.ts");

describe.skipIf(!existsSync(SCRIPT))("housing replay restructure source guard", () => {
  const source = existsSync(SCRIPT) ? readFileSync(SCRIPT, "utf8") : "";

  it("contains no destructive SQL", () => {
    expect(source).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(source).not.toMatch(/\bDROP\s+(TABLE|INDEX|VIEW|TRIGGER)\b/i);
    expect(source).not.toMatch(/\bTRUNCATE\s+TABLE\b/i);
  });

  it("keeps the runtime guard that rejects destructive statements", () => {
    expect(source).toMatch(/refusing destructive SQL in replay/);
    expect(source).toMatch(/\bDELETE\|DROP\|TRUNCATE\b/);
  });
});
