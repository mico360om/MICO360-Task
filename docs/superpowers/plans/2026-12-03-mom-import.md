# Import from previous MOM — plan (3 Dec 2026)

Design: `docs/superpowers/specs/2026-12-03-mom-import-design.md`. Branch `feat/mom-import` from
v1.27.1 (44d3a352), worktree `D:/mico-release/wt-mom-import`. Test-first throughout.

1. **Migration** — `actionItems.copiedFromId` (nullable, indexed, self FK `ON DELETE SET NULL`); schema
   lines added by hand; SQL from `prisma migrate diff`. Apply to `mico360_t_momdb` (3306 + 3307).
2. **Action item chain** — `ActionItemRecord.copiedFromId`; repository create/toRecord carry it;
   `setStatus(COMPLETED)` completes open ancestors (cycle-safe); `listForAssignee` and the series'
   open items hide items with a live copy. Tests: service unit test, DB test.
3. **Rules** (`mom-import.ts`) — `normalizeText`, `buildPreview`, `planImport`, `mergeFinalMinutes`.
   Unit tests first.
4. **Store** (`prisma-mom-import.ts`) — `sources`, `contents`, `targetState`, `apply` (one transaction,
   duplicates re-checked). DB test.
5. **Routes** (`mom-import-routes.ts`) + `app.ts` wiring + `server.ts` + `route-classes.ts` +
   `archive-guard.ts`. Route tests with in-memory stand-ins.
6. **History** — `meeting.imported` on the server; the website's history words.
7. **Website** — `meetingsApi` calls, `MomImportDialog` (pick → preview → import), menu item on the
   meeting page. Component test.
8. **CHANGELOG** under [Unreleased] → New features.
9. **Gates** — backend tsc + vitest; frontend tsc -b + vitest; `npm run build` + `check:size`; DB tests
   on both databases; `mom-import-e2e.mjs` on port 4814.
