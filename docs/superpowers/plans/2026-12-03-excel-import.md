# Excel / CSV import — plan (3 Dec 2026)

Design: `docs/superpowers/specs/2026-12-03-excel-import-design.md`. Test-first: each step writes its
test, watches it fail, then makes it pass. Port 4816, DBs `mico360_t_imp*`.

1. **Reading files** — `lib/office-preview.ts` export `readSheetRows`; `modules/imports/import-read.ts`
   (csv parser, xlsx rows, header row, empty rows, row numbers, 1,000-row and 5 MB caps, apostrophe
   guard removed). Unit tests: `import-read.test.ts`.
2. **Fields and matching** — `import-fields.ts` (kinds, required fields, aliases, `suggestMatches`).
   Unit tests: `import-fields.test.ts`.
3. **Values** — `import-values.ts` (dates incl. Excel numbers and day-first, priority, lists, names,
   checklist). Unit tests: `import-values.test.ts`.
4. **Files out** — `import-files.ts` (templates xlsx/csv with demo rows; problem rows xlsx with the
   formula guard). Unit tests: `import-files.test.ts`.
5. **Schema** — `ImportBatch`, `ImportBatchItem`, `User.jobTitle`; migration SQL from
   `prisma migrate diff` against a migrated test DB; job title on the user summary and update route.
6. **Service** — `import-service.ts`: preview + run + list + undo for tasks, users, projects, guests.
   DB tests: `tests/integration/imports.test.ts` (both MySQL 3306 and MariaDB 3307).
7. **Routes** — `import-routes.ts`, wiring in app.ts / server.ts, `route-classes.ts`. Route tests:
   `import-routes.test.ts` (401, admin-only kinds, project check, multipart, file download).
8. **Website** — `api/imports.ts`, `pages/ImportPage.tsx` (lazy), buttons on Projects, project page,
   User Management, Guest contacts; Job title on Edit user. Tests: `ImportPage.test.tsx`.
9. **E2E** — `D:/mico-release/audit-tools/import-e2e.mjs` against a local server on 4816 (real xlsx
   and csv files; skips, problems, problem file, welcome outbox, undo, Recycle Bin, kept users).
10. **Gates** — backend tsc + vitest; frontend tsc -b + vitest; `npm run build`; `check:size`; DB tests
    on both databases; e2e. CHANGELOG under [Unreleased] → New features.
