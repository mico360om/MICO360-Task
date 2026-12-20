# Birthday Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each staff member's birthday (day + month, year optional) is entered once (Edit user, Excel import incl. fill-in, My settings); every day at 08:00 site time the person is greeted (bell, push, email) and everyone in their companies gets ONE combined "Birthdays today" bell notice (close circle first, with push), once a year per person, with a history page — existing data and behaviour unchanged.

**Architecture:** Additive columns on `users` + a `birthday_greetings` table. A new backend module `modules/birthdays/` (pure rules, wording, Prisma store, sweep, service, routes) plugs into the existing notification service (two new policy kinds), the JobLock (`birthday-sweep`), `reminder_logs` (per-day keys), the Department person card (`extra.birthday`), the import fill-in (`USER_FILL_FIELDS`) and personal-data removal. The website gets a Birthday card in My settings, a Birthday field in Edit user, a Birthday column in the import, a cake on the Dashboard (special-day store), a Today's birthdays page and an Admin → Birthdays page (lazy).

**Tech Stack:** Fastify 5, Prisma 7 (adapter-mariadb), zod, vitest; React 18, React Query, Vite 7.

**Spec:** `Plans/birthday-notifications/design.md` ("Owner change (20 Dec)" and "Final review (20 Dec)" override the rest).

## Global Constraints

- Migration `prisma/migrations/20261229200000_birthdays` (sorts after `20261229100000_departments`): `users` ADD `birthMonth TINYINT NULL`, `birthDay TINYINT NULL`, `birthYear SMALLINT NULL`, `birthdayShared BOOLEAN NOT NULL DEFAULT true`, INDEX `(birthMonth, birthDay)` in ONE `ALTER TABLE`; new table `birthday_greetings (id, userId FK users CASCADE, year SMALLINT, day CHAR(10), sentAt DATETIME(3) DEFAULT now, toldCount INT DEFAULT 0, UNIQUE(userId, year), INDEX(year))` utf8mb4_unicode_ci. No existing row changes; v1.47.1 code keeps working on the migrated DB.
- Validation: month 1–12; day valid for that month with 29 Feb allowed; year optional, 1900…current year, and (with a year) the date must exist (29 Feb only in a leap year).
- Daily check: at/after 08:00 company time (`COMPANY_TIMEZONE`), every hour (catch-up the same day, never past days). 29 Feb birthdays celebrated 28 Feb in non-leap years. Skipped: not ACTIVE, deletedAt set, client accounts (`STAFF_ONLY_WHERE`).
- Once a year: `birthday_greetings (userId, year)` unique, claimed BEFORE sending. Others' lists include a person only if their greeting row this year has `day` = today and `birthdayShared` is true.
- Others' keys: `reminder_logs.dedupeKey = bday:<YYYY-MM-DD>:<recipientId>:<personId>` (per day; pruned after 35 days as today). Lock name `birthday-sweep`.
- Kinds: policy kinds `birthdayGreeting` → `['BIRTHDAY_GREETING']` (bell, push, email ON) and `birthdays` → `['BIRTHDAYS', 'BIRTHDAYS_TEAM']` (bell ON, push OFF, no email channel: in `NO_EMAIL_CHANNEL`). `BIRTHDAYS_TEAM` (a list holding someone of the recipient's close circle) defaults push ON unless the person chose push off for the kind. Notice chip `birthdays` in `NOTIFICATION_KINDS` with all three types; icons in `NotificationKindIcon`; Arabic everywhere.
- Audience of a person's birthday: active staff who are `CompanyMember` of one of the person's ACTIVE companies, plus their close circle (Reports-to manager, same department, teammates on a live project with status PLANNING/ACTIVE/ON_HOLD and no deletedAt) even outside those companies. Never the person themself; never clients/guests.
- Close-circle marks, first that applies: "reports to you" (person.reportsToId = recipient), "your team" (shared live project), "your department". Close-circle names first, then the rest alphabetical.
- No floods: notices in batches of 50, pause between batches so the whole run spreads over ≤ 3 minutes (min 0 ms in tests); push and email of both kinds expire at the end of the birthday (company midnight) so nothing is sent late.
- Privacy: year returned only to the person and administrators; `birthdayShared=false` → greeted only, left out of every list, card and upcoming list for others; nothing to clients/guests/client portal. Personal-data removal clears the four columns (shared back to true) and deletes `birthday_greetings` rows.
- Every new route in `route-classes.ts`; every new write in `ARCHIVE_ALLOWED` ("a person’s birthday, not a project’s"); company-matrix gets a (h) section.
- English + Arabic (`backend/src/locales/ar/g-birthdays.json` + `e-notices.json`; frontend `locales/ar/birthdays.json`); `node tools/i18n/extract.mjs --check` 0 missing. Main chunk ≤ 460,800 bytes; new pages lazy.
- Test-only env (never in production): `BIRTHDAY_CLOCK_OFFSET_MS`, `BIRTHDAY_SWEEP_MS`, `BIRTHDAY_SPREAD_MS`.
- Demo names only (Contoso, Fabrikam, Northwind, Acme). No real email/SMS/push/AI in tests. CHANGELOG `## [Unreleased]` → `### New features`, LF.

## Review Focus

1. A server restarted (or two servers) during the 08:00 run → nobody gets a second notice about the same person — Task 4 DB test runs two sweeps at once.
2. A birthday typed for today at 14:00 → greeted at the next hourly check; people already told today about others get one more notice naming ONLY the new person — Task 3 test.
3. A person changes their birthday to today after being greeted earlier this year → no second greeting and no lists — Task 3 test.
4. An admin who is not a member of a company → never gets that company's list; a Beta person sharing only a department with an Alpha person → told by name, nobody else of Beta — Task 3 test.
5. 31 April / 30 Feb / year 1899 / 29 Feb 2023 typed in any of the three ways in → refused with words; "15/03", "15 March", "March 15", "1990-03-15", Excel date numbers accepted — Task 1 test.

---

### Task 1: Schema, migration and pure rules

**Files:** Modify `Web Portal/backend/prisma/schema.prisma`; create `prisma/migrations/20261229200000_birthdays/migration.sql`, `src/modules/birthdays/birthday-rules.ts` (+ `.test.ts`).

**Produces:** `type Birthday = { month: number; day: number; year: number | null }`; `checkBirthday(input: {month?: unknown; day?: unknown; year?: unknown}, now: Date): { ok: true; value: Birthday } | { ok: false; problem: string }`; `parseBirthdayCell(cell: string, now: Date)` → same result type (formats in Review Focus 5; day first for d/m; Excel serial 1..80000); `isBirthdayOn(b: {month:number; day:number}, ymd: string): boolean` (29 Feb → 28 Feb in non-leap years); `companyDayAndHour(now: Date, zone: string): { day: string; year: number; hour: number }`; `endOfDay(day: string, zone: string): Date`; `upcomingWithin(b, fromDay: string, days: number): string | null` (the next date, 'YYYY-MM-DD', within N days incl. today); `markOf(...)` per Global Constraints; `birthdayText(b, lang, withYear)` ("15 March" / "15 مارس").

- [ ] Tests: the formats and refusals of Review Focus 5; 29 Feb: `isBirthdayOn({2,29}, '2027-02-28')` true, `'2028-02-28'` false, `'2028-02-29'` true; upcoming across the year end (28 Dec → 3 Jan within 30); hour in Asia/Muscat.
- [ ] Implement; write the migration by hand; `npx prisma generate`; `npx tsc --noEmit`; commit.

### Task 2: Kinds, wording and Arabic

**Files:** `notify-policy/policy.ts` (+test), `notify-policy/policy-wiring.ts` (notice email link for `birthday` → `/dashboard`), `notifications/notification-kinds.ts` (+test), create `birthdays/birthday-words.ts` (+test), `locales/ar/e-notices.json`, create `locales/ar/g-birthdays.json` (+ index.ts), `notifications/notice-catalog.test.ts`.

**Produces:** `BIRTHDAY_GREETING = 'BIRTHDAY_GREETING'`, `BIRTHDAYS = 'BIRTHDAYS'`, `BIRTHDAYS_TEAM = 'BIRTHDAYS_TEAM'`; `greetingNotice(firstName, company, variant: number): {title, body}` — 4 rotating English wordings, all keys in e-notices.json with Arabic; `listNotice(entries: {name: string; mark: Mark | null}[], lang: Lang, variant): {title, body}` — title is a catalog key (rotating, 3 wordings) and body is the names list written in the recipient's language ("Omar Al-Said (your team) · Hana Rahman"); `variantOf(seed: string): number`.

- [ ] Tests: defaults (greeting email on, birthdays push off, `birthdays` has no email channel), `BIRTHDAYS_TEAM` push on by default and off when the person turned push off; chip `birthdays`; every wording translates to Arabic with the name kept.
- [ ] Implement; commit.

### Task 3: The sweep (pure, ports)

**Files:** create `birthdays/birthday-sweep.ts` (+ `.test.ts` with an in-memory store).

**Interfaces:**
- `BirthdayStore`: `people(): Promise<SweepPerson[]>` (active staff: id, firstName, lastName, locale, companyIds (ACTIVE), departmentId, reportsToId, month, day, shared); `teammates(personIds: string[]): Promise<Map<string, Set<string>>>`; `claimGreeting(userId, year, day): Promise<boolean>`; `greetingsOfYear(year): Promise<Map<string, string>>` (userId → day); `toldKeys(day): Promise<Set<string>>`; `claimKey(key): Promise<boolean>`; `addTold(userId, year, n): Promise<void>`; `companyName(userId): Promise<string>`.
- `createBirthdaySweep(deps: { store; notify(n: CreateNotificationData, opts: NotifyOptions): Promise<unknown>; zone: string; now(): Date; sleep(ms): Promise<void>; spreadMs: number; stopping?(): boolean; logger? })` → `{ run(): Promise<{ greeted: number; told: number }> }`.

- [ ] Tests: before 08:00 nothing; 08:00 greets birthday people once (second run: 0); audience = company members + close circle, marks and order; privacy off → greeted only; admin non-member not told; late entry (Review Focus 2); changed-to-today after greeting (Review Focus 3); 29 Feb on 28 Feb 2027; notices in batches of 50 with sleeps summing ≤ spreadMs; `BIRTHDAYS_TEAM` only with a close-circle name; expiresAt = company midnight.
- [ ] Implement; commit.

### Task 4: Prisma store, service, routes, wiring

**Files:** create `birthdays/prisma-birthday-store.ts`, `birthday-service.ts`, `birthday-routes.ts` (+ route tests), `tests/integration/birthdays.test.ts`; modify `server.ts`, `app.ts` (route deps), `companies/route-classes.ts`, `companies/archive-guard.ts`, `departments/department-service.ts` (`cardExtra` dep), `users/user-routes.ts` (`GET /users/me` adds `birthdayToday`), `data-policy/personal-data-removal.ts`, `users/data-export.ts` (own birthday).

**Routes:**
- own `GET /users/me/birthday` → `{ month, day, year, shared, today }`; own `PUT /users/me/birthday` body `{ month, day, year?, shared? } | { clear: true }` (audit `user.birthday`).
- admin `GET /users/:id/birthday`, `PUT /users/:id/birthday` (same body).
- people `GET /birthdays/today` → today's shared birthdays the viewer is told about (name, jobTitle, avatar, department, mark) — exactly the sweep's audience rule.
- list `GET /birthdays/manage?days=30` → `{ upcoming, sent, missing, counts }` for admins (all, or the pick) and company Managers (their companies ∩ pick); 403 otherwise; list `GET /birthdays/manage/missing.xlsx` → columns First name, Last name, Email, Birthday (empty) — the import's own column names.
- Person card: `extra.birthday = { month, day }` when the subject shares it (or viewer is them / an admin), `+ year` only for them / admins.

- [ ] Tests (unit): route classes + archive-guard green; client 404; employee 403 on manage; Manager sees only own companies; year hidden from others on the card.
- [ ] DB test (MariaDB + MySQL): migration defaults (shared true, columns null), unique (userId, year), 1,000 staff: one sweep → 1,000 notices (999 + greeting…), two sweeps run together → no duplicate key and no second notice, personal-data removal clears.
- [ ] Wire the sweep: `jobs.every(BIRTHDAY_SWEEP_MS ?? 60 min, runExclusive(jobLock, 'birthday-sweep', 10 min, …), { firstAfterMs: 90 s })`; commit.

### Task 5: Import — Birthday column + fill-in

**Files:** `imports/import-fields.ts` (users `birthday`), `imports/import-fill.ts` (`BIRTHDAY_FILL`, `FillPerson.birthMonth`), `imports/import-service.ts` (fillPeople selects it; new people get it), tests.

- [ ] Tests: fill mode fills an empty birthday, never overwrites, bad cell → problem; new people get their birthday; client → problem.
- [ ] Implement; commit.

### Task 6: Website

**Files:** create `api/birthdays.ts`, `lib/birthday.ts` (+test: format, validation mirror, month names), `components/birthdays/BirthdayFields.tsx`, `components/my-settings/BirthdaySettings.tsx`, `components/birthdays/BirthdayCelebration.tsx` (Dashboard card + confetti), `pages/BirthdaysTodayPage.tsx`, `pages/BirthdaysAdminPage.tsx`, `locales/ar/birthdays.json`; modify `EditUserModal.tsx`, `my-settings-catalog.ts` + `SettingsPage.tsx`, `special-day-store.tsx` (`birthday`), `SpecialDay.tsx`/`LazyAppreciation.tsx` (cake chip), `DashboardPage.tsx`, `App.tsx`, `Sidebar.tsx`, `lib/commands.ts`, `notification-links.ts`, `notification-inbox.ts`, `NotificationKindIcon.tsx`, `notify-kinds.ts`, `notice-groups.ts`, `api/notification-settings.ts`, `ImportPage.tsx` (fill-in wording), `PersonCard` callers (birthday line).

- [ ] Unit tests for `lib/birthday.ts`, BirthdaySettings save, EditUserModal sends birthday, notification link targets.
- [ ] `extract.mjs --check` 0 missing; build; main chunk ≤ 460,800; commit.

### Task 7: Verification, design pass, review

- [ ] DB tests on MariaDB 3598 + MySQL 3599 (`C:/mico-dev/db/bday-dbtest.sh`).
- [ ] `e2e/birthdays-e2e.mjs` (fake clock): Edit user, My settings, Excel fill-in, greeting + combined notice in the outbox/bell, Birthdays pages, EN/AR at 390/768/1440, axe; screenshots `C:/mico-dev/tmp/bday/screens`.
- [ ] Re-run departments-e2e, my-settings, notif-clarity, topbar, keyboard-shortcuts, company-matrix, lifecycle, arabic-server.
- [ ] Rehearsal both engines (`bday-rehearse.sh`): rows identical, nothing sent at first start, v1.47.1 runs on the migrated DB, restore identical.
- [ ] Design pass (ui-ux-pro-max), whole-branch review (opus subagent), fixes; CHANGELOG; commit.
