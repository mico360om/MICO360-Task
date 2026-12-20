# Department Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins and company Managers manage shared and company-only departments; people (one each) and projects (several) carry departments; departments filter, report, search and show everywhere — with existing data and behaviour unchanged.

**Architecture:** Extend the existing `departments` table additively (scopeKey/companyId/code/description/active/timestamps) and add `department_heads` + `project_departments`. A new backend module `modules/departments/` (pure rules, Prisma store, service, routes) owns the list, its permissions and the department report; users, projects, reports, training, search and import call into it through small injected ports. The website gets a lazy Departments page + department page, a shared lazy `DepartmentFilter`, a read-only `PersonCard` with an `extra` slot (Birthdays adds day/month), and department pickers in Edit user and the project form.

**Tech Stack:** Fastify 5, Prisma 7 (adapter-mariadb), zod, vitest; React 18, React Query, Vite 7.

**Spec:** `Plans/department-management/design.md` (§7, §8 override); `Plans/birthday-notifications/design.md` "Final review" points 1 and 7.

## Global Constraints

- Migration additive only: `scopeKey VARCHAR(191) NOT NULL DEFAULT 'shared'`, `companyId NULL`, `code NULL`, `description NULL`, `active BOOLEAN NOT NULL DEFAULT TRUE`, `createdAt`/`updatedAt DEFAULT CURRENT_TIMESTAMP(3)`; drop `departments_name_key` and add `(scopeKey,name)` + `(scopeKey,code)` uniques in ONE `ALTER TABLE`; new tables `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`; name stays VARCHAR(191); folder `20261229100000_departments` (sorts after `20261228120000`); `project_departments.departmentId` ON DELETE RESTRICT; `users.departmentId` untouched. No generated columns.
- Name ≤ 80 chars (API), code ≤ 12, description ≤ 500. Unique per scope ignoring case; a company can't reuse a shared name and a shared name can't take a company's (checked under `withSentinelLock(prisma, 'departments-names', …)`); P2002 → 409 "That name is taken."
- `GET /users/departments` stays admin-only, same shape and order, returns shared + active only. `departmentName` resolves only among shared, active departments; `findOrCreate` same filter.
- Person's department checked only when `departmentId` actually changes.
- Every new route in `route-classes.ts`; `object` writes in `ARCHIVE_REFUSED`/`ARCHIVE_ALLOWED`. Archived = `project-archive.ts`.
- Filters/pages/report never reveal projects or people the viewer can't already see. Clients and guests never see departments.
- English + Arabic (`locales/ar/departments.json`); `node tools/i18n/extract.mjs --check` → 0 missing. Server error texts get Arabic in `backend/src/locales/ar` if the server-texts test demands.
- Main chunk ≤ 460,800 bytes; new pages lazy.
- Demo names only (Contoso, Fabrikam, Northwind; Acme in code). No real AI/email/SMS calls in tests.
- CHANGELOG `## [Unreleased]` → `### New features`, LF.

## Review Focus

1. A company Manager calling any department write for a shared or another company's department → 403 (test in Task 3).
2. A department filter on Reports for a company Manager must not add projects outside their scope (intersection only) — Task 6 test.
3. Typing "Engineering" in Edit user when only a company-only "Engineering" exists → creates a NEW shared one, never attaches the company one — Task 4 test.
4. Deleting a department used only by a training rule / frozen assignment / deactivated person / Recycle-Bin project → refused with the reason — Task 3 test.
5. Import fill-in mode with an existing person who already has a department → skipped "nothing to fill", never overwritten; fill rows are never in undo items — Task 8 test.

---

### Task 1: Schema + migration

**Files:** Modify `Web Portal/backend/prisma/schema.prisma` (Department, User unchanged, Project/Company back-relations, new DepartmentHead, ProjectDepartment); create `prisma/migrations/20261229100000_departments/migration.sql`; mirror in `schema.postgres.prisma` only if a test keeps it in step.

- [ ] Model: `Department { id, name @db.VarChar(191), scopeKey String @default("shared") @db.VarChar(191), companyId String?, code String? @db.VarChar(12), description String? @db.VarChar(500), active Boolean @default(true), createdAt DateTime @default(now()), updatedAt DateTime @default(now()) @updatedAt, company Company? @relation(onDelete: Restrict), users, heads, projects; @@unique([scopeKey,name]); @@unique([scopeKey,code]); @@index([companyId]) }`, `DepartmentHead @@id([departmentId,userId]) @@map("department_heads")` (both FKs Cascade), `ProjectDepartment @@id([projectId,departmentId]) @@map("project_departments")` (project Cascade, department Restrict).
- [ ] Hand-write migration.sql per Global Constraints; verify `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script` against a shadow DB prints no change; `npx prisma generate`; `npx tsc --noEmit` passes.
- [ ] Commit.

### Task 2: Pure department rules

**Files:** Create `backend/src/modules/departments/department-rules.ts` (+ `.test.ts`).

**Produces:** `SHARED_SCOPE = 'shared'`, `scopeKeyOf(companyId: string|null): string`, `cleanDeptText(raw, max, field)`, `DEPT_LIMITS = { name: 80, code: 12, description: 500 }`, `usableIn(dept: {companyId: string|null; active: boolean}, companyIds: readonly string[]): boolean` (active && (shared || companyIds includes)), `fits(dept, companyIds)` (same, ignoring active), `mayManage(viewer: {admin: boolean; managerCompanyIds: string[]}, dept: {companyId: string|null}): boolean` (admin, or Manager of a company-only dept's company), `parseDepartmentFilter(raw: unknown): { ids: string[]; none: boolean } | null` (comma list, `none` token; null when absent/empty; max 50 ids).

- [ ] Tests: scope key, usable/fits matrix, Manager can't manage shared or other company's, filter parsing (`'a,b,none'` → `{ids:['a','b'],none:true}`, `''` → null, junk ids refused).
- [ ] Implement; tests pass; commit.

### Task 3: Department service, store and routes (list, detail, create/edit/(de)activate/move/delete, heads, options, search)

**Files:** Create `modules/departments/prisma-department-store.ts`, `department-service.ts`, `department-routes.ts` (+ `department-service.test.ts` with an in-memory store, `department-routes.test.ts`); modify `app.ts`, `server.ts`, `companies/route-classes.ts`, `companies/archive-guard.ts`.

**Interfaces (Produces):**
- `DepartmentService` with `list(viewer, opts:{pick: string|null; includeInactive: boolean})`, `options(viewer, companyIds: string[])` (active, usable in those companies), `get(viewer, id)` (dept + heads + visible people + visible projects + `misfits`), `create(viewer, input)`, `update(viewer, id, patch)` (name/code/description/active; `companyId` move admins only, refused with list of misfits), `remove(viewer, id)` (409 `DEPARTMENT_IN_USE` with `reasons: string[]`), `setHeads(viewer, id, userIds)`, `search(viewer, q)`, `projectDepartments(projectIds) → Map<projectId, DeptChip[]>`, `setProjectDepartments(viewer, projectId, ids)`, `checkPersonDepartment(departmentId, companyIds)`.
- `DeptChip = { id: string; name: string; active: boolean; companyId: string|null }`.
- Viewer = `{ id, roles, managerCompanyIds, visibleProjectIds(pick) , knownPeople }` — built in routes from existing `accessibleProjectIds` / `companyAccess.knownPeople`.
- Routes (all refuse client roles with 404): `GET /departments` (list), `GET /departments/options` (list), `GET /departments/search` (list), `GET /departments/:id` (object), `POST /departments` (object, ALLOWED "a department, not a project's"), `PATCH /departments/:id` (object, ALLOWED), `DELETE /departments/:id` (object, ALLOWED), `PUT /departments/:id/heads` (object, ALLOWED), `PUT /projects/:id/departments` (object, REFUSED 'project'), `GET /people/:id/card` (people).
- In-use check counts: users (any status, incl. removed data), project_departments (any project incl. deleted/archived), training_assignments (targetKind DEPARTMENT, incl. withdrawn/frozen), training_rules targetKind DEPARTMENT.
- Audit `module: 'departments'`, actions `department.create|update|activate|deactivate|move|delete|heads`; project departments → audit `project.departments` + project history activity `PROJECT_DEPARTMENTS_CHANGED`.
- Heads: company-only head must be a member of that company; shared: any active staff.
- Person card: `{ id, name, jobTitle, avatarUrl, department: DeptChip|null, extra: {} }`, only for staff viewers and staff subjects the viewer knows (directory rule), else 404.

- [ ] Service tests (in-memory store): Manager creates in own company, 403 on shared/other company; name clash shared↔company and same scope case-insensitive → 409; deactivate keeps users; delete refusals per reason (Review Focus 4); move refused when a person/project doesn't fit; list for staff hides other companies' company-only; detail lists only visible people/projects.
- [ ] Route tests: client role 404; route-classes + archive-guard tests green.
- [ ] Implement, wire in app.ts/server.ts; commit.

### Task 4: Users — department checks, Edit user resolution, GET /users/departments

**Files:** modify `users/prisma-departments.ts` (+test), `users/user-routes.ts` (+test), `users/prisma-user-repository.ts` (summary gains `departmentFits?: boolean`, `departmentCompanyId`), `data-policy/personal-data-removal.ts` (delete head rows).

- [ ] Tests: `list()` returns shared+active only, same order/shape; `findOrCreate('Engineering')` with only company-only Engineering → new shared (Review Focus 3); inactive shared same name → 409 `DEPARTMENT_INACTIVE`; PUT with unchanged departmentId and misfit department → saves other fields; PUT with new departmentId of another company → 400; POST with departmentId checked; personal-data removal removes heads.
- [ ] Implement; commit.

### Task 5: Projects carry departments

**Files:** `projects/project-routes.ts` (payload `departments: DeptChip[]` on GET /projects, /projects/overview, /projects/:id via a `departmentsOf` dep), `projects/project-overview.ts` type, search index project stamp/doc (`search/search-index.ts`, `search-docs.ts`) adding `GROUP_CONCAT` of department names as NULL when none, `projectChanged` after department edits.

- [ ] Tests: overview items include departments; stamp unchanged for a project with no departments (SQL string test), doc contains department names when present.
- [ ] Implement; commit.

### Task 6: Filters + department report (server)

**Files:** `reports/report-routes.ts` + `report-service.ts` (`departments` query → `projectIds` intersected with the department's projects; `departmentPeopleIds` limits workload rows), `management/management-routes.ts` + service (same narrowing), `planning/planning-routes.ts` (workload people filter); create `departments/department-report.ts` (+ `.test.ts`) — `GET /reports/departments` (+ `.xlsx`, `.pdf`; admin+Manager via `COMPANY_MANAGER_OPEN`; route class `admin`), rows per department: people, projects, open, overdue, done in period, on-time rate; "No department" row; counts only viewer's scope.

- [ ] Tests: filter absent → identical filter object (old-vs-new); Manager + filter is a subset (Review Focus 2); report rows from fixture.
- [ ] Implement; commit.

### Task 7: Training Center scoping

**Files:** `training/training-manage.ts` (+ test).

- [ ] Tests: Training manager options show shared + own companies' company-only, active only; assigning a company-only department of another company → 403; `visibleToManager` hides other companies' company-only department rows; existing (shared) departments behave as before.
- [ ] Implement; commit.

### Task 8: Import — Department column + fill-in mode (shared with Birthdays)

**Files:** `imports/import-fields.ts` (users `department`, projects `departments`), `imports/import-service.ts`, create `imports/import-fill.ts` (+test) with `USER_FILL_FIELDS: FillField[]` where `FillField = { key: string; isEmpty(u: {departmentId: string|null}): boolean; resolve(cell, ctx): {value: unknown}|{problem: string}; apply(tx, userId, value): Promise<void>; audit: string }`; `ImportInput.fillMissing?: boolean`; row status `filled` counts as added-like; filled rows NOT written to `import_batch_items`; audit `user.update` with old null.
- [ ] Tests: unknown name → problem; name matching two usable departments → problem; fill mode fills only empty Department, existing value → skipped "Nothing to fill in", other fields untouched; new people still added; undo ignores filled rows; project import sets departments.
- [ ] Implement; commit.

### Task 9: Exports carry Department

**Files:** user Excel export and projects Excel export builders (find via `grep -rn "Job title" backend/src --include=*export*`).
- [ ] Test column present; implement; commit.

### Task 10: Website — API, PersonCard, DepartmentFilter, pickers

**Files:** create `frontend/src/api/departments.ts`, `components/departments/PersonCard.tsx` (props `{ userId; extra?: ReactNode }`), `components/departments/DepartmentFilter.tsx` (multi-select + "No department", value persisted via `localStorage` key `dept-filter:<page>`), `components/departments/DepartmentChips.tsx`, `lib/department-filter.ts` (pure match helpers, tested); modify `EditUserModal.tsx` (grouped select Shared / company; "New shared department…" for admins), project form (multi-select from `/departments/options?companyIds=`) then `PUT /projects/:id/departments` when changed.
- [ ] Unit tests for helpers + EditUserModal sends `departmentId`; implement; commit.

### Task 11: Website — pages and filters

**Files:** create `pages/DepartmentsPage.tsx`, `pages/DepartmentPage.tsx`, `components/departments/DepartmentReport.tsx` (Reports → Departments tab), routes in `App.tsx` (`/departments`, `/departments/:id`, lazy), Sidebar/settings-hub/command entries; filters + chips on ProjectsPage, UsersPage, ReportsPage, ManagementPage, WorkloadPage; search results section; ImportPage fill-in tick; `locales/ar/departments.json`.
- [ ] Tests for pages' key behaviours; `extract.mjs --check` 0 missing; build; main chunk size; commit.

### Task 12: Verification

- [ ] DB tests on MariaDB 3596 + MySQL 3597 (`C:/mico-dev/db/dept-dbtest.sh`), new integration test `departments.integration.test.ts` (migration defaults, unique per scope, restrict FK).
- [ ] `e2e/departments-e2e.mjs` in a real browser, 390/768/1440 px, en+ar, screenshots to `C:/mico-dev/tmp/dept/screens`.
- [ ] Upgrade rehearsal both engines (`dept-rehearse.sh`): rows identical, departments shared+active, Training unchanged, v1.47.1 server runs on the migrated DB, restore works.
- [ ] company-matrix + permissions probes; tsc, lint, build; CHANGELOG; whole-branch review (opus subagent) and fixes.
