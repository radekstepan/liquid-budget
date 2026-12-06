---
"@ynab/theme": patch
---

## Tooltip keeps note line breaks and left-aligns its text

Account-note tooltips rendered with `whitespace-normal`, which collapsed the
notes' newlines into spaces, so a multi-line note read as one run-on line. The
tooltip bubble now uses `whitespace-pre-line` (explicit breaks survive, runs of
spaces still collapse, long text still wraps at the bubble's max width) and is
left-aligned so wrapped note lines read as a block.

Affects every note tooltip: both sidebar account lists (open and closed) and
the register toolbar. Regression test added in `packages/ui/tests/Tooltip.test.tsx`.
