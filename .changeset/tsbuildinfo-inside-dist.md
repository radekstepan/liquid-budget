---
"@ynab/logic": patch
"@ynab/server": patch
"@ynab/theme": patch
"@ynab/ui": patch
---

## Move `tsBuildInfoFile` inside `dist/`

`tsc -b` tracks freshness in `.tsbuildinfo`, which lived in the package root while its outputs lived in `dist/`. Deleting `dist/` left a stale "up to date" marker behind, so rebuilds silently no-op'd and downstream packages failed with `Cannot find module '@ynab/logic'`. The build-info file now lives at `dist/.tsbuildinfo`, so the marker and its outputs can never desync: no `dist/` means a full rebuild.
