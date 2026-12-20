# Monthly Management Reporting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin-built, versioned monthly report templates are assigned to projects and departments. Each month a report opens automatically, and submitters fill it in with live/snapshot figures. Reviewers return or approve it. Approved reports roll up into a consolidated management report per company (plus "All companies") with an AI summary, a PDF and a sign-in-link distribution. All of it has full history and strict access, and **nothing runs until an admin sets it up**.

**Architecture:**
- **Backend module** `modules/monthly-reports/`: pure rules; Prisma + memory stores; template/assignment service; figures; report service; the cycle sweep; consolidation + AI; PDF + distribution; routes.
- **Plugs into:**
  - notification service (new policy kind `monthlyReports`);
  - `JobLock` (`monthly-reports-sweep`) and `reminder_logs`;
  - AI job runner (new `AiJobKind` `monthly-summary`);
  - `lib/pdf-document`;
  - backups `extraDirs`, personal-data removal;
  - route-classes and archive-guard.
- **Read-only use** of: KPI engine/snapshot store, departments, project health/risks, meetings, inspections and `ProjectKpi`.
- **Website:** lazy pages for setup (templates/builder, assignments, settings), My reports, the report page (Form · Comments · History · Trends), and Management reports.

**Tech Stack:** Fastify 5, Prisma 7 (adapter-mariadb), zod, vitest; React 18, React Query, Vite 7, Tailwind tokens.

**Spec:** `Plans/monthly-management-reporting/design.md`. **§7 overrides everything earlier**, including the owner answer "whole department".

## Global Constraints

**Migration**
- Folder: `prisma/migrations/20261229400000_monthly_reports` (after `20261229300000_birthday_circle_push`).
- New tables only. utf8mb4_unicode_ci. Every NOT NULL column has a DEFAULT except ids and FKs.
- No existing table is altered. v1.47.1 runs on the migrated DB.
- `migration-order.test.ts`: NEWEST = this folder, FOLDERS + 1.

**Tables**

All tables have `id VARCHAR(191)` and `createdAt`/`updatedAt DATETIME(3)` where useful.
- `report_templates`:
  - `name` VARCHAR(200);
  - `lang` VARCHAR(2) DEFAULT 'en';
  - `sections` JSON;
  - `version` INT DEFAULT 1;
  - `status` VARCHAR(12) DEFAULT 'ACTIVE' (ACTIVE|ARCHIVED);
  - `usedAt` DATETIME NULL (first report opened from it);
  - `createdById` NULL FK SET NULL.
- `report_template_versions`:
  - `templateId` FK CASCADE, `version` INT, `name`, `lang`, `sections` JSON, `createdById` NULL;
  - UNIQUE(templateId, version).
- `report_assignments`:
  - `templateId` FK RESTRICT;
  - `openDay` TINYINT DEFAULT 20, `dueDay` TINYINT DEFAULT 5;
  - `startMonth` CHAR(7);
  - `active` BOOL DEFAULT true;
  - `reviewManagers` BOOL DEFAULT false ("Managers of the target's (main) company");
  - `createdById` NULL.
- `report_assignment_targets`:
  - `assignmentId` FK CASCADE;
  - `kind` VARCHAR(10) (PROJECT|DEPARTMENT);
  - `projectId` NULL FK CASCADE, `departmentId` NULL FK CASCADE;
  - `targetKey` VARCHAR(200) (`project:<id>` / `department:<id>`);
  - INDEX(targetKey).
- `report_assignment_people`:
  - `assignmentId` FK CASCADE, `userId` FK CASCADE, `role` VARCHAR(10) (SUBMITTER|REVIEWER);
  - UNIQUE(assignmentId, userId, role).
- `monthly_reports`:
  - `assignmentId` FK RESTRICT, `targetKey`, `kind`, `projectId` NULL, `departmentId` NULL;
  - `month` CHAR(7);
  - `templateId`, `templateVersion` INT, `structure` JSON (the frozen copy), `lang`;
  - `status` VARCHAR(14) DEFAULT 'PENDING';
  - `openedOn` CHAR(10), `dueOn` CHAR(10), `openedLate` BOOL DEFAULT false;
  - `answers` JSON;
  - `figures` JSON NULL, `figuresAt` DATETIME NULL, `figuresFinal` BOOL DEFAULT false;
  - `version` INT DEFAULT 0 (save counter);
  - `lockedById` NULL FK SET NULL, `lockedUntil` NULL;
  - `submittedAt`/`submittedById`/`approvedAt`/`approvedById` NULL;
  - `reopenCount` INT DEFAULT 0;
  - UNIQUE(targetKey, month), INDEX(month, status).
- `monthly_report_events`:
  - `reportId` FK CASCADE, `actorId` NULL FK SET NULL;
  - `type` VARCHAR(20) (OPENED|SAVED|SUBMITTED|RECALLED|REVIEW_STARTED|COMMENT|RETURNED|APPROVED|REOPENED|TEMPLATE_APPLIED);
  - `fieldId` VARCHAR(40) NULL, `body` TEXT NULL;
  - `meta` JSON NULL, `version` INT DEFAULT 0;
  - INDEX(reportId, createdAt).
- `monthly_report_files`:
  - `reportId` FK CASCADE, `fieldId`, `fileKey` VARCHAR(300), `name`, `mime`, `size` INT DEFAULT 0, `uploadedById` NULL.
- `management_reports`:
  - `scopeKey` VARCHAR(191) (`company:<id>` | `all`), `companyId` NULL FK SET NULL;
  - `month`, `version` INT DEFAULT 1;
  - `content` JSON;
  - `summary` JSON NULL, `summarySource` VARCHAR(8) DEFAULT 'none' (none|plain|ai|edited), `summaryLang` VARCHAR(2) DEFAULT 'en';
  - `inputsHash` CHAR(64) DEFAULT '';
  - `builtById` NULL, `builtAuto` BOOL DEFAULT false;
  - `pdfKey` VARCHAR(300) NULL;
  - UNIQUE(scopeKey, month, version).
- `management_report_sends`:
  - `reportId` FK CASCADE, `sentById` NULL, `auto` BOOL DEFAULT false, `recipients` INT DEFAULT 0, `version` INT.
- `report_distribution`:
  - `scopeKey`, `kind` VARCHAR(10) (ADMINS|MANAGERS|USER), `userId` NULL FK CASCADE;
  - UNIQUE(scopeKey, kind, userId).
- `report_scope_settings`:
  - `scopeKey` UNIQUE;
  - `consolidationDay` TINYINT DEFAULT 10;
  - `autoBuild` BOOL DEFAULT true, `autoSend` BOOL DEFAULT false;
  - `autoById` NULL FK SET NULL (the admin who last switched automatic building or sending on).
- `monthly_summary_cache`:
  - `hash` CHAR(64) UNIQUE (sha256 of facts + lang), `lang`, `summary` JSON.

**Nothing on deploy**
- No templates, assignments, distribution or settings rows exist on deploy.
- The sweep opens nothing without an active assignment.
- A scope is consolidated only if it has ≥ 1 monthly report that month.
- `autoSend` is false by default. No settings row means the defaults above.

**Assignment rules**
- `startMonth` ≥ the current month (in `COMPANY_TIMEZONE`).
- At least one SUBMITTER who is an active staff account.
- One active assignment per targetKey. A new one replaces the old from its start month: the old one gets `active=false` once its last month < the new start.
- For a shared department, `reviewManagers` must be false and named reviewers are required.
- Archived/deleted projects and inactive departments get no new cycles.

**Dates**
- Report month M = calendar month. `openOn` = `M-<openDay>`, clamped to the month's last day; it opens that day even if it is a non-working day.
- `dueOn` = day `dueDay` of M+1, clamped, then `nextWorkingDay(…, calendar)`. The calendar is the target's company's (project: main company; company department: its company; shared: `rules(null)`).
- Open day 1–31, due day 1–31.
- **Current cycle on a given day** = the latest M whose `openOn` ≤ today.
- **Catch-up** opens only the current cycle. If today > `dueOn` at opening, then `openedLate=true`: no overdue or weekly notices for it.

**Statuses and transitions** (anything else → 409 with words)
- **Save** (`PUT answers`, a submitter or an admin):
  - PENDING→DRAFT; DRAFT and RETURNED stay as they are;
  - needs the lock;
  - `version` must match, otherwise 409 "Someone saved a newer copy".
- **Submit:** PENDING|DRAFT|RETURNED→SUBMITTED, after the required-field check (400 lists the field labels).
- **Recall:** SUBMITTED→DRAFT (a submitter).
- **Start review:** SUBMITTED→UNDER_REVIEW (a reviewer or an admin). A reviewer's comment on a SUBMITTED report also moves it to UNDER_REVIEW.
- **Return:** SUBMITTED|UNDER_REVIEW→RETURNED. Reason required, 3–2000 chars. Optional field comments are allowed.
- **Approve:** SUBMITTED|UNDER_REVIEW→APPROVED.
  - Only when today ≥ day 2 of M+1. Otherwise 409 "Approval opens on {date}".
  - Freezes `figures` (`figuresFinal=true`).
  - **Ruling:** the person who submitted this submission cannot approve it unless they are an admin (owner question).
- **Reopen:** APPROVED→RETURNED. Admin only, reason required, `reopenCount+1`.
- **Overdue** = status ∈ {PENDING, DRAFT, RETURNED} and today > `dueOn`.

**Lock**
- 5-minute lease (`lockedById`/`lockedUntil`), renewed by each save or `POST /lock`.
- `POST /lock {takeOver:true}` takes it from another person (no notice; recorded in the next SAVED event as meta `{tookOverFrom}`).

**Who sees a report**
- Admins (effective admin; Manager View off), current SUBMITTERs/REVIEWERs of its assignment, plus the target's company Managers when `reviewManagers`.
- Everyone else gets **404**. Clients/guests get 404 on every route.
- Company Managers get no access unless they are a reviewer or on a distribution list.

**Figures**
- Project blocks: `tasks`, `milestones`, `health`, `risks`, `meetings`, `inspections`, `kpis`, `projectKpis`.
- Department blocks: the same summed over its projects (each project once), plus `training` and `workload` as department **totals only**.
  - `training` and `workload` are shown only to admins / Training managers.
  - They are never in the consolidated report, the PDF or AI inputs.
- **Before day 2 of M+1:** live (KPI engine over M-01…today), labelled "Month still running — figures up to {date}".
- **From day 2 of M+1:** `sumSlices` of the stored `KpiSnapshot` project rows of month M, falling back to live when the rows are missing.
- Refreshed on every read until APPROVED; frozen at approve.
- Health, risks and early warnings exist only "now". They are taken at read time and frozen at approve; the PDF says "figures as at {date}".
- Department people (submitters, reviewers, distribution) see whole-department totals, never task lists.

**Notifications**
- `POLICY_KINDS` gains `monthlyReports` → types `MONTHLY_REPORT_OPEN`, `MONTHLY_REPORT_DUE`, `MONTHLY_REPORT_OVERDUE`, `MONTHLY_REPORT_SUBMITTED`, `MONTHLY_REPORT_REVIEW_WAITING`, `MONTHLY_REPORT_RETURNED`, `MONTHLY_REPORT_APPROVED`, `MONTHLY_REPORT_REOPENED`, `MANAGEMENT_REPORT_READY`.
  - Defaults: bell on, push on, **email off**.
  - Chip `monthlyReports` in `NOTIFICATION_KINDS`.
  - `entityType` `monthly-report` → `/monthly-reports/:id`; `management-report` → `/management-reports/:id`.
- **Distribution email** is the delivery itself (spec §4): a direct email through the mailer to each recipient, always sent, containing only a sign-in link to `/management-reports/:id`. It also sends a MANAGEMENT_REPORT_READY bell notice.

**Reminders** (all claimed in `reminder_logs` before sending, prefix `np:mr:`, each sent once)
- `open:<reportId>:<user>` — submitters, at opening.
- `due3:` / `due1:` / `due0:<reportId>:<user>` — 3 and 1 calendar days before `dueOn` and on it, at/after the company's `hours.start`.
- `over:<reportId>:<user>` — submitters + reviewers on day `dueOn`+1.
- `overw<N>:<reportId>:<user>` — weekly after that (N = whole weeks late), until submitted.
- `wait:<reportId>:<submissionNo>:<user>` — reviewers, when SUBMITTED/UNDER_REVIEW for more than 3 working days.
- None of these fire for `openedLate` reports, except open/due0.
- Batches of 50 with pauses spread over ≤ `MONTHLY_REPORTS_SPREAD_MS` (default 120 000; 0 in tests).

**Consolidation**
- Scopes: `company:<id>` for every ACTIVE company, plus `all`.
- A project report belongs to each of its companies' scopes. A company-only department belongs to its company. A shared department belongs to `all` only.
- **Automatic build** (when `autoBuild`): once all of the scope's reports for M are APPROVED, or on `consolidationDay` of M+1 with whatever is approved.
  - A new version is made only when `inputsHash` (sorted approved report ids + versions + reopenCounts) differs from the newest version's.
  - **Auto-send** on `consolidationDay` when `autoSend`.
- **Totals** count each project once.
- **Contents:** cover, summary, kpis, projects, departments, monthOnMonth, missing.
- Old versions are kept.

**AI**
- `AiJobKind` `monthly-summary`, subject = managementReportId.
- `requestedById` = the admin who pressed Build/Regenerate. For automatic builds it is `autoById`; when null, plain summary only.
- **Safeguards** copied from `ai-projects/status-report.ts` (+ `numbers.ts` `onlyKnownNumbers`):
  - a plain summary is always built;
  - every AI item must name a known source and use only known numbers, or it is replaced.
- **Cache:** the hash cache in `monthly_summary_cache`.
- When AI is off the summary section is plain. "Prepared with AI" shows when `summarySource` ∈ {ai, edited-from-ai}.
- **Language:** the building admin's language; Regenerate takes `{lang}`.

**Files**
- Private dir `MONTHLY_REPORT_FILES_DIR`. Default `monthly-report-files` next to `UPLOAD_DIR`. It must not be inside UPLOAD_DIR/WEB_ROOT (same checks as `training-files.ts`).
- Uploads go through the `checkTrainingUpload`-style checks, served by access-checked routes only.
- Added to `backups/backup-wiring.ts` `extraDirs` as `monthly-report-files`. PDFs are cached in the same dir under `pdf/`.

**Limits**
- ≤ 20 sections, ≤ 40 fields per section, ≤ 200 fields.
- Label ≤ 200, help ≤ 500, options ≤ 30 (each ≤ 100).
- Table ≤ 8 columns (text|number), ≤ 100 rows.
- Long text ≤ 20 000 chars (cleaned with `lib/rich-text`), short text ≤ 500.
- Files ≤ 10 per field, document size limit as training.

**Test-only env** (ignored when `NODE_ENV=production`)
- `MONTHLY_REPORTS_CLOCK_OFFSET_MS`, `MONTHLY_REPORTS_SWEEP_MS` (default 15 min, first run after 3 min), `MONTHLY_REPORTS_SPREAD_MS`.

**Routes and audit**
- Every route goes in `route-classes.ts`. Every write goes in `ARCHIVE_ALLOWED` ("a monthly report, not a project's tasks").
- Company-matrix gains section (i).
- Audit `module: 'monthly-reports'` on template/assignment/settings/distribution changes and submit/recall/return/approve/reopen/build/send.
- Autosaves are NOT audited. One SAVED event per person per 30 minutes (the last one is updated).

**Untouched:** `inspection-rules`, `form-editor`, the offline worker, `management-pdf.ts`, `kpi-snapshots.ts` (read-only). `kpi-wiring.ts` may only *return* `engine` and `snapshots` in addition to what it returns now.

**Language and build**
- English + Arabic: `src/locales/ar/g-monthly-reports.json` + `e-notices.json`; frontend `locales/ar/monthly-reports.json`.
- New frontend files go in `finished.json`. `node tools/i18n/extract.mjs --check` shows 0 missing.
- Main chunk ≤ 460 800 bytes. Every new page is a `lazyPage`.

**Rules for tests and copy**
- Demo names only: Contoso, Fabrikam, Northwind, Acme.
- No real AI/email/SMS/push in tests. AI uses `e2e/fake-ai-server.mjs` or fakes.
- CHANGELOG `## [Unreleased]` → `### New features`, LF.

**Lane**
- MariaDB 3600 / MySQL 3601; servers 4760–4779 (fake AI 4778); outputs `C:/mico-dev/tmp/mreport/`.
- Scripts `C:/mico-dev/db/mreport-*.sh` (`mreport-dbtest.sh <port> <db> <out> [files]`, `mreport-srv.sh <name> <dbport> [ENV=…]`).
- Never write to D:.

## Review Focus

1. **Server off from the 19th to 7 days after the due day, then restarted, or two servers sweeping at once.** Exactly one report per target and month. Only the current cycle opens, with no overdue or weekly flood. Task 6 test, including two concurrent `run()` calls on the DB (Task 9).
2. **An admin edits a template while March is Submitted and April is Draft.** March's structure is unchanged. April changes only with "apply to Draft/Pending". Renamed fields keep their history (matched by field id). Task 3 test + Task 5 test.
3. **An employee who is a project member, but not a submitter, opens `/monthly-reports/:id`, its files, trends, PDF or the consolidated report.** Every route returns 404. A company Manager not on any list also gets 404, and a foreign `x-company-id` gets 403. Task 5 route tests + company-matrix (i).
4. **Approve pressed on the 30th of the month, or on the 1st of M+1, in Muscat time.** Refused with the opening date. On the 2nd it succeeds and the figures freeze. Later KPI rebuilds don't change them. Task 2 + Task 5 test.
5. **The AI answers with an invented figure ("revenue rose 42%") or points to an unknown project.** That item is replaced by the plain item. With AI off, the build still succeeds, and a rebuild with the same figures makes no AI call (cache). Task 7 test.

---

### Task 1: Schema, migration and pure template rules

**Files:**
- Modify `Web Portal/backend/prisma/schema.prisma`, `src/lib/migration-order.test.ts`.
- Create `prisma/migrations/20261229400000_monthly_reports/migration.sql`, `src/modules/monthly-reports/template-rules.ts` (+ `.test.ts`).

**Produces:**
- `FIELD_TYPES = ['SHORT_TEXT','LONG_TEXT','NUMBER','MONEY','PERCENT','DATE','YES_NO','CHOICE','MULTI_CHOICE','RATING','FILE','TABLE','AUTO'] as const`.
- `AUTO_BLOCKS = ['tasks','milestones','health','risks','meetings','inspections','kpis','projectKpis','training','workload'] as const`.
- `type TemplateField = { id: string; type: FieldType; label: string; help?: string; required: boolean; target?: number; better?: 'HIGHER'|'LOWER'; currency?: string; options?: string[]; columns?: {id:string; label:string; type:'text'|'number'}[]; block?: AutoBlock }`.
- `type TemplateSection = { id: string; title: string; fields: TemplateField[] }`.
- `parseSections(input: unknown): { ok: true; sections: TemplateSection[] } | { ok: false; problem: string }` (zod; Limits; ids `^[a-z0-9_-]{1,40}$` unique across the template; CHOICE/MULTI_CHOICE need ≥ 2 options; TABLE needs ≥ 1 column; AUTO needs a block; currency 3 letters A–Z).
- `defaultSections(lang: 'en'|'ar'): TemplateSection[]`. Seven sections with Arabic titles: Achievements, Activities, Progress, Challenges, Pending matters, KPIs (one AUTO `kpis` + AUTO `projectKpis`), Next month's plan. Each has one LONG_TEXT field; Achievements is required.
- `newFieldId(): string` (`f_` + 8 random base36).
- `checkAnswers(sections, answers: Record<string, unknown>): { ok: true; clean: Record<string, unknown> } | { ok: false; problem: string }`. Value shape per type: string, cleaned HTML, finite number, `YYYY-MM-DD`, boolean, an option, option[], 1–5, file ids, rows of cells. Unknown ids are dropped.
- `missingRequired(sections, answers): string[]` (labels).

- [ ] **Tests:**
  - limits and refusals in words: 21 sections, duplicate id, CHOICE with 1 option, bad currency;
  - `defaultSections('ar')` titles are Arabic;
  - `checkAnswers` drops unknown ids and refuses `RATING 6`;
  - `missingRequired` ignores AUTO and counts empty strings or HTML `<p></p>` as missing.
- [ ] **Migration by hand** per Global Constraints, then `npx prisma generate`, `npx tsc --noEmit`, unit tests.
- [ ] **Commit:** "Monthly reports: additive schema (…) and template rules".

### Task 2: Cycle, status and comparison rules (pure)

**Files:** create `monthly-reports/cycle-rules.ts`, `status-rules.ts`, `compare-rules.ts` (+ tests).

**Produces:**
- `openOn(month, openDay): string`.
- `dueOn(month, dueDay, cal: WorkCalendar): string`.
- `currentCycle(today, openDay): string /*YYYY-MM*/`.
- `approvalOpensOn(month): string` (M+1-02).
- `isOverdue(status, dueOn, today): boolean`.
- `figuresMode(month, today): 'live'|'snapshot'`.
- `reminderKeys(r: {id; dueOn; openedLate; status; submittedAt; submissionNo}, today, cal, people: {submitters; reviewers}, hourOk: boolean): {key: string; userId: string; type: string}[]` (the Reminders list).
- `type ReportStatus = 'PENDING'|'DRAFT'|'SUBMITTED'|'UNDER_REVIEW'|'RETURNED'|'APPROVED'`.
- `type Action = 'save'|'submit'|'recall'|'startReview'|'comment'|'return'|'approve'|'reopen'`.
- `nextStatus(status, action): ReportStatus | null`.
- `allowed(action, who: {admin; submitter; reviewer; isOwnSubmission}): boolean`.
- `compareValue(now: number|null, last: number|null, better?: 'HIGHER'|'LOWER'): { change: number|null; arrow: 'up'|'down'|'same'|null; good: boolean|null }`.
- `ragOf(value, target, better): 'green'|'amber'|'red'|null` (green when it meets the target, amber within 10 % of it, red otherwise).
- `trendSeries(reports: {month; answers; figures}[], key: string /* field id or 'auto:<metric>' */, months: string[]): (number|null)[]`.

- [ ] **Tests:**
  - openDay 31 in February gives the 28th/29th;
  - dueOn moves off a Friday/Saturday weekend and a holiday;
  - `currentCycle('2027-01-10', 20)` = '2026-12' and `currentCycle('2027-01-25', 20)` = '2027-01';
  - approve before M+1-02 is refused (Review Focus 4);
  - every legal transition and a table of illegal ones;
  - own-submission approve refused for non-admin;
  - the reminder schedule: 3/1/0 days, overdue once, weekly N, review-wait after 3 working days, and nothing but open/due0 when `openedLate`; nothing before `hourOk`;
  - `trendSeries` matches by field id across two versions where the label changed (Review Focus 2).
- [ ] Implement; commit.

### Task 3: Notification kinds, wording and Arabic

**Files:**
- `notify-policy/policy.ts` (+test);
- `notify-policy/policy-wiring.ts` (email links);
- `mico-ai/rules/rule-tools.ts` (`KIND_WORDS`);
- `notifications/notification-kinds.ts` (+ the tests that pin it, listed in Birthdays commit 552008a2);
- create `monthly-reports/report-words.ts` (+test);
- `locales/ar/e-notices.json`;
- create `locales/ar/g-monthly-reports.json` and register it in `locales/ar/index.ts`.

**Produces:**
- The type constants above.
- `reportNotice(type, ctx: { target: string; month: string /* "March 2027" via monthLabel */; due?: string; reason?: string; by?: string }): { title: string; body: string }`. English; every title/body pattern is an e-notices key with Arabic.
- `monthName(month, lang)`.

- [ ] **Tests:**
  - `monthlyReports` defaults bell+push on and email off;
  - the chip holds all 9 types;
  - every notice translates to Arabic with the target name kept (the `birthday-words.test.ts` pattern);
  - the links `monthly-report` and `management-report`.
- [ ] Implement; commit.

### Task 4: Stores, template and assignment service, setup routes

**Files:**
- Create `monthly-reports/report-store.ts` (interface), `memory-report-store.ts`, `prisma-report-store.ts`, `setup-service.ts` (+test), `setup-routes.ts` (+ route test).
- Modify `app.ts` (optional dep `monthlyReports`), `companies/route-classes.ts`, `companies/archive-guard.ts`.

**Routes** (all `admin` class; Managers refused; clients 404):
- `GET/POST /monthly-reports/templates`.
- `GET/PUT/DELETE /monthly-reports/templates/:id`.
  - PUT body `{ name?, lang?, sections?, applyToOpen?: boolean }`. A changed body writes version+1 to `report_template_versions`.
  - `applyToOpen` replaces `structure` on this template's PENDING/DRAFT reports, keeping answers whose field ids still exist, plus a TEMPLATE_APPLIED event.
  - DELETE is only allowed when `usedAt` is null; otherwise 409 "Archive it instead".
- `POST /monthly-reports/templates/:id/duplicate`, `POST /monthly-reports/templates/:id/archive` (`{archived:boolean}`), `GET /monthly-reports/templates/:id/versions`.
- `GET/POST /monthly-reports/assignments`, `PUT /monthly-reports/assignments/:id`.
  - Body `{ templateId, targets: {kind, id}[], submitterIds, reviewerIds, reviewManagers, openDay, dueDay, startMonth, active }`. The Assignment rules apply, in words.
  - Default submitters (`GET /monthly-reports/assignments/defaults?kind=&id=`) are the project's project managers / the department's Heads.
- `GET /monthly-reports/options` → `{ projects, departments, people, templates, companies }` (live projects; active departments; active staff).
- `GET/PUT /monthly-reports/settings/:scopeKey` → `{ consolidationDay 1–28, autoBuild, autoSend, distribution: { admins: boolean; managers: boolean; userIds } }`.
  - Turning autoBuild or autoSend on records `autoById`.
  - `managers` is refused for `all`.

- [ ] **Tests (service, memory store):**
  - start month in the past refused;
  - no active submitter refused;
  - a second active assignment on a target replaces from its start month;
  - shared department + reviewManagers refused;
  - template edit leaves a SUBMITTED report's structure identical and applies to Draft only when asked (Review Focus 2);
  - delete-when-used refused; duplicate gives "(copy)" in the template's language.
- [ ] **Route tests:** employee/Manager 403, client 404, route-classes and archive-guard tests green.
- [ ] Commit.

### Task 5: Figures, report service and report routes

**Files:**
- Create `monthly-reports/report-figures.ts` (+test with fakes), `prisma-report-figures-source.ts`, `report-service.ts` (+test), `report-routes.ts` (+ route test), `report-files.ts` (private store, like `training/training-files.ts`).
- Modify `kpis/kpi-wiring.ts` (also return `engine`, `snapshots`), `config/env.ts` (`MONTHLY_REPORT_FILES_DIR` default ''), `backups/backup-wiring.ts` (extraDirs).

**Interfaces:**
- `FiguresSource`, read-only:
  - `projectMonth(projectId, month, mode: 'live'|'snapshot', at: Date)` → `{ tasks: {opened, finished, overdue, onTimePct}, milestones: {due, finished}, health: {rag, reasons}, risks: {code, text}[], meetings: {held, openActions}, inspections: {done, failedItems}, kpis: {metric, value, light}[], projectKpis: {name, unit, value, target, direction}[] }`;
  - `departmentMonth(departmentId, month, mode, at)` → the same summed over its projects (each project once), plus `training: {completionPct}|null` and `workload: {openTasks, people}|null`.
- `figuresFor(report, viewer)` strips `training`/`workload` unless the viewer is an admin or Training manager.
- `ReportService` methods, each taking `viewer` and throwing NotFound/Forbidden/Conflict with words:
  - `list(viewer, { month?, status?, scope?: 'mine'|'review'|'all' })`;
  - `get(viewer, id)` → `{ report, structure, answers, figures, figuresNote, last: { answers, figures } | null, comments, can: {...}, lock }`;
  - `save(viewer, id, { answers, version })`, `lock(viewer, id, takeOver)`;
  - `act(viewer, id, action, body)`;
  - `history(viewer, id)` (events with "Removed person" for null actors);
  - `trends(viewer, targetKey, key)` → 12 months;
  - `uploadFile` / `readFile` / `removeFile`.

**Routes:**
- `GET /monthly-reports/access` (own) → `{ submitter, reviewer, distribution, admin }` for the sidebar.
- `GET /monthly-reports` (list), `GET /monthly-reports/:id` (object).
- `PUT /monthly-reports/:id/answers`, `POST /monthly-reports/:id/lock`.
- `POST /monthly-reports/:id/{submit,recall,start-review,return,approve,reopen}`, `POST /monthly-reports/:id/comments` (`{fieldId?, body}`).
- `GET /monthly-reports/:id/history`.
- `POST /monthly-reports/:id/files` (multipart, `fieldId`), `GET|DELETE /monthly-reports/:id/files/:fileId`.
- `GET /monthly-reports/trends?target=&key=`.
- Notices on submit (to reviewers), return / approve / reopen (to submitters), through `notify`.

- [ ] **Tests:**
  - live vs snapshot by date, and the snapshot fallback when rows are missing;
  - a project in two departments counted once;
  - training/workload stripped for a non-admin reviewer;
  - the lock: a second person gets 409 with the holder's name, and take-over works;
  - version conflict 409;
  - submit lists missing labels;
  - approve freezes figures, and a later source change doesn't alter them (Review Focus 4);
  - reopen admin-only;
  - non-submitter project member 404 on get/files/trends/history (Review Focus 3);
  - file served only through the route, from the private dir;
  - `extraDirs` includes `monthly-report-files`.
- [ ] Commit.

### Task 6: The monthly cycle sweep and reminders

**Files:**
- Create `monthly-reports/cycle-sweep.ts` (+ `.test.ts` with the memory store and a fake clock).
- Modify `server.ts` (wiring, test env, `runExclusive(jobLock, 'monthly-reports-sweep', SWEEP_LEASE_MS, …)`, `jobs.every(MONTHLY_REPORTS_SWEEP_MS || 15 min, …, { firstAfterMs: … || 3 min })`).

**Produces:**
- `createCycleSweep(deps: { store; figures?; notify; rules(companyId|null); zone; now(); sleep; spreadMs; stopping?; claimKey(key): Promise<boolean>; consolidate?(): Promise<void>; logger? })` → `{ run(): Promise<{ opened: number; reminded: number }> }`.
- Opening:
  - for each active assignment target whose current cycle ≥ startMonth, if the project is live / the department is active, create the report with `createMany skipDuplicates` on UNIQUE(targetKey, month);
  - the structure comes from the template's current version; set `usedAt`;
  - then the OPENED event and the open notices.
- Then the reminders (Task 2 `reminderKeys`), then `consolidate()` (Task 7).

- [ ] **Tests:**
  - nothing with no assignments (0 reports, 0 notices);
  - opens on the 20th at 00:xx company time, not on the 19th;
  - catch-up after downtime opens only the current cycle, `openedLate` → no overdue/weekly (Review Focus 1);
  - a second run creates nothing and sends nothing;
  - archived project / inactive department skipped;
  - start month respected;
  - holiday due day moves;
  - weekly overdue stops at submit;
  - review-wait once per submission;
  - batches of 50 with sleeps summing ≤ spreadMs.
- [ ] Commit.

### Task 7: Consolidation and the AI summary

**Files:**
- Create `monthly-reports/consolidate.ts` (+test), `summary-ai.ts` (+test), `management-service.ts` (+test).
- Modify `ai-jobs/ai-job-store.ts` (kind), `server.ts` (`aiJobs.register('monthly-summary', …)`).

**Produces:**
- `scopesOf(report, projectCompanies, departmentScope): string[]`.
- `buildContent(scopeKey, month, reports, lastMonthReports, names): ManagementContent`:
  - `ManagementContent = { cover; kpis: tiles (each project once); projects: Condensed[]; departments: Condensed[]; monthOnMonth: {key,label,now,last,change,good}[]; missing: {target, status, overdue}[] }`;
  - Condensed = name, status, numeric fields with RAG/compare, the first 600 chars of each text field (plain), and key figures.
- `inputsHash(reports)`.
- `summaryFacts(content)`, `plainSummary(facts, lang)`, `acceptSummary(answer, facts, lang)` → `{ summary: { highlights|challenges|risks|delays|recommendations: { text; source: {kind; id; name} }[] }, aiParts }` (unknown number or unknown source → plain item).
- `ManagementService`:
  - `build(viewer|auto, scopeKey, month, lang)` (new version; plain summary at once; queues an AI job unless the cache has the hash, or AI is off, or no requester);
  - `list(viewer)`, `get(viewer, id)`, `versions`;
  - `editSummary(admin, id, summary)` → `summarySource 'edited'`, keeping an `aiOrigin` flag;
  - `regenerate(admin, id, lang)`;
  - `autoRun(today)`: the automatic build and send rules.
- Access to consolidated reports:
  - admins: all;
  - distribution: ADMINS → admins; MANAGERS → that company's Managers; USER → the person, scoped to their company's scope;
  - `all` → admins and named USERs only;
  - otherwise 404.

**Routes:**
- `GET /management-reports` (list).
- `GET /management-reports/:id` (object).
- `GET /management-reports/:id/versions` (object).
- `POST /management-reports/build` (admin) `{scopeKey, month}`.
- `PUT /management-reports/:id/summary` (admin).
- `POST /management-reports/:id/summary/regenerate` (admin) `{lang}`.

- [ ] **Tests:**
  - no reports → nothing built for that scope;
  - all approved → auto-build v1, and a second sweep builds no v2;
  - reopen + re-approve → v2;
  - on consolidation day, build with missing reports listed;
  - a project in two companies appears in both scopes and once in `all`;
  - a shared department only in `all`;
  - AI invented number / unknown source replaced (Review Focus 5);
  - cache hit → no AI job;
  - AI off → plain;
  - automatic build with `autoById` null → plain only;
  - distribution access table incl. a Manager not on the list → 404.
- [ ] Commit.

### Task 8: PDF and distribution

**Files:**
- Create `monthly-reports/management-report-pdf.ts` (+test using `lib/pdf-read-text`), `distribution.ts` (+test).
- Modify `management-service.ts`; routes `GET /management-reports/:id/pdf` (object), `POST /management-reports/:id/send` (admin).

**Produces:**
- `managementReportPdf(content, summary, meta: { lang; companyName; logo; builtAt; version; figuresAt; aiMarked }): Buffer`. Uses `PdfDocument`:
  - cover via `reportHeader`;
  - a **contents page** listing sections with page numbers. Render once to learn the pages, then render again with the numbers filled in.
  - summary with "Prepared with AI" when marked;
  - KPI `statTiles`, project/department sections, month-on-month `table` + `barList`, missing list;
  - "Figures as at {date}".
- `recipients(scopeKey)`: active staff account holders only, never clients. `send(viewer|auto, id)`:
  - one email each (mailer, test outbox in tests) with the subject "{Company} management report — {Month} (version N)" and a body with a sign-in link `${APP_URL}/management-reports/:id`, with **no attachment**;
  - plus a MANAGEMENT_REPORT_READY notice;
  - logs `management_report_sends` + audit.
- The PDF is cached in the private dir `pdf/<id>.pdf`.

- [ ] **Tests:**
  - the EN and AR PDFs read back with the section titles and Arabic text;
  - the contents page numbers match the heading pages;
  - "Prepared with AI" only when marked;
  - send: emails only to account holders on the list, deduplicated (ADMINS + named admin once), no attachment, link present;
  - autoSend off → `autoRun` sends nothing.
- [ ] Commit.

### Task 9: Removal, export, company matrix and DB tests

**Files:**
- `data-policy/personal-data-removal.ts` (drop the person's `report_assignment_people` and `report_distribution` rows; null `lockedById`; events keep `actorId` null → "Removed person").
- `users/data-export.ts` (own submitted/approved reports list: month, target, status).
- `e2e/company-matrix.e2e.mjs` section (i) for every new route: foreign pick 403, employee 403/404, no Alpha-only markers in Beta views.
- Create `tests/integration/monthly-reports.test.ts`.

- [ ] **DB tests (both engines via `mreport-dbtest.sh`):**
  - migration defaults on every new column;
  - UNIQUE(targetKey, month) under two concurrent sweep runs → one report and one set of notices (Review Focus 1);
  - FK RESTRICT on a used template / assignment;
  - JSON round trip of Arabic answers;
  - personal-data removal;
  - `reminder_logs` keys survive the 35-day prune (np: prefix).
- [ ] Run on 3600 and 3601 (0 failed); commit.

### Task 10: Website — API, setup pages and navigation

**Files:**
- Create `src/api/monthly-reports.ts` (all calls + query keys), `lib/monthly-reports.ts` (+test: status words, overdue, compare arrow, month label).
- Create `pages/MonthlyReportsSetupPage.tsx` (tabs Templates · Assignments · Settings & distribution), `pages/ReportTemplateBuilderPage.tsx`, `components/monthly-reports/*` (FieldEditor, SectionEditor, FieldPreview, AssignmentDialog, PeopleMultiPicker, SettingsCard).
- Create `locales/ar/monthly-reports.json`.
- Modify `App.tsx` (lazyPage, `AdminSettingsRoute` for setup), `Sidebar.tsx` (Admin group "Monthly reports"; Workspace "Monthly reports" and "Management reports" shown from `/monthly-reports/access`), `lib/commands.ts`, `lib/page-meta.ts`, `locales/finished.json`.

**Builder**
- Sections and fields: add, reorder with up/down buttons (keyboard-accessible), duplicate, delete.
- Per-type settings and a live preview.
- Saving offers "Apply to reports still in Draft or Pending" (unchecked).
- Versions list.

- [ ] **Unit tests:** builder adds a CHOICE field and blocks save with 1 option; AssignmentDialog refuses a past month; the sidebar hides items when access is all false.
- [ ] Build; chunk ≤ 460 800; `extract.mjs --check` 0; commit.

### Task 11: Website — My reports, the report page, notifications UI

**Files:**
- Create `pages/MonthlyReportsPage.tsx` (To fill in · To review · All (admin); month and status filters; Overdue badge), `pages/MonthlyReportPage.tsx` (header with status pill, due, lock banner, part-month banner; tabs Report · History · Trends).
- Create `components/monthly-reports/{ReportField, AutoBlock, CompareChip, CommentsPanel, ReviewBar, ReportHistory, ReportTrends}.tsx`.
- Modify the notification UI files (`notification-links.ts`, `NotificationKindIcon.tsx`, `notification-inbox.ts`, `api/notification-settings.ts`, `notify-kinds.ts`, `notice-groups.ts` → `approvals`) and their tests.

**Behaviour**
- **Autosave:** 2 s debounce with a version check, "Saved · 10:42", a 409 banner with Reload.
- **Offline-safe:** a localStorage draft per report id, restored when it is newer than the server copy and the server version is unchanged.
- LONG_TEXT uses `RichTextEditor` (vendor-editor chunk).
- Reviewer field comments open from a field's "Comment" button.
- Trends use `LineChart` (12 months) with a field/figure picker.

- [ ] **Unit tests:**
  - autosave sends `version`;
  - a 409 shows the banner;
  - Approve is disabled with "Approval opens on {date}" before M+1-02;
  - a read-only view for reviewers;
  - the notification link goes to `/monthly-reports/:id`.
- [ ] Build, chunk, Arabic check; commit.

### Task 12: Website — Management reports

**Files:** create `pages/ManagementReportsPage.tsx` (scope + month list, versions), `pages/ManagementReportPage.tsx` (cover, summary with Edit/Regenerate EN/AR for admins, KPIs, projects, departments, month-on-month `BarChart`, missing; Build/Rebuild, Download PDF, Send to management with a confirm listing the recipient count; send log), components under `components/monthly-reports/management/`.

- [ ] **Unit tests:** non-admin sees no Build/Send/Edit; the confirm shows the count; a summary edit marks it edited.
- [ ] Build, chunk, Arabic check; commit.

### Task 13: End-to-end, battery and rehearsal

**Files:**
- Create `Web Portal/backend/e2e/monthly-reports-e2e.mjs` (the `birthdays-e2e.mjs` skeleton; `mreport-srv.sh`, a fake clock through `MONTHLY_REPORTS_CLOCK_OFFSET_MS`, sweep 3 s, spread 0; fake AI on 4778; outbox).
- Adapt `C:/mico-dev/db/mreport-rehearse.sh` and `mreport-battery.sh`.

**The e2e flow**
1. The admin builds a template in the browser and assigns it to a Contoso project and a department, with a start month = the current month.
2. Clock to the 20th: the report opens and the submitter gets an open notice.
3. Fill in and submit; the reviewer returns it with a field comment; resubmit.
4. Clock to M+1-02: approve.
5. Consolidate; check the AI summary (the stand-in) and the PDF (EN + AR).
6. Set the distribution and send: emails are in the outbox with a link and no attachment.
7. History and Trends.
8. A non-submitter gets 404.
9. EN/AR at 390/768/1440: axe shows no serious/critical issues and there is no sideways scroll. Screenshots go to `C:/mico-dev/tmp/mreport/screens`.

**Rehearsal (both engines)**
- v1.47.1 DB + sample, then the backup, then migrate.
- Old tables identical, new tables empty.
- v1.47.1's server runs on the migrated DB.
- This branch's first start (60 s, sweep 5 s): 0 monthly reports, 0 management reports, 0 notices of the new types, 0 emails, 0 AI jobs, 0 old rows changed.
- Restore: data and schema identical.

- [ ] Run the e2e, the battery (departments, birthdays, management-filters, reports-range, notif-clarity, ai-projects/ai-daily if present, company-matrix, lifecycle, arabic-server) and the rehearsal on 3600 and 3601.
- [ ] Commit.

### Task 14: Design pass, final review, changelog

- [ ] Design pass with ui-ux-pro-max on the builder, assignments, the report, review, consolidated, Trends and History:
  - the existing tokens;
  - EN/AR at 390/768/1440;
  - empty, loading and error states;
  - axe clean;
  - before/after screenshots.
- [ ] Final whole-branch review (opus); fix the findings; re-run the affected checks.
- [ ] CHANGELOG `## [Unreleased]` → `### New features` "Monthly management reports"; commit.
