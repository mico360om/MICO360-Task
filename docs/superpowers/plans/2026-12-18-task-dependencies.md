# Task dependencies (warn before starting too early) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Starting a task whose earlier ("Blocked by") tasks aren't finished warns (never blocks), is recorded, shows a "Waiting on N" badge, sends a once-only "Ready to start" notice, and warns about start dates in the task form.

**Architecture:** One server-side check in `task-service` (`updateTask` / `moveTask`, which every status path — board, panel, bulk, rules, MICO AI, inspections, client portal — goes through). A request opts in with the header `X-Start-Check: ask` (409 `EARLIER_TASKS_NOT_FINISHED` with the unfinished list) or `X-Start-Check: confirmed`; no header (Android app, extension, offline replays, rules, imports, AI) goes through. Every early start writes a `STARTED_EARLY` activity line. Hidden earlier tasks are counted, never named (route-level filter + `hidden-blockers.ts`).

**Tech Stack:** Fastify 5, Prisma 7 (MySQL 8 / MariaDB 11.8), React 18 + React Query, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-task-dependencies-design.md`

## Global Constraints
- Warn only: no path ever refuses a start for good; old clients keep working.
- Start = from BACKLOG/TODO into IN_PROGRESS/REVIEW/DONE. BLOCKED is not a start.
- Finished = Done (DONE column or completedAt) or archived. Recycle-Bin (deletedAt) and merged tasks never block.
- Hidden earlier tasks: counted, never named (409 details, activity, badge popover, MICO AI).
- Main JS chunk ≤ 450 KB: dialog lazy-loaded; only a tiny wrapper in `api/tasks.ts`.
- Plain English; every new string in Arabic (`extract.mjs --check` clean; no new server-texts failures).
- Tests never call real AI/email/SMS/Meta/Open-Meteo. Demo names: Contoso/Fabrikam/Northwind; Acme in code.
- Migration additive only (works on MariaDB and MySQL; existing data unchanged).

## Review Focus
- Offline replay of a queued move must not pop a dialog or get stuck: replays send no header (task 3 test: header absent ⇒ move saved + recorded).
- Moving a waiting task to BLOCKED or between two not-started columns must not warn (task 1 `isStart` tests).
- A blocker in a project the mover can't see: 409 details `hidden: 1`, no key/title (task 3 route test).
- A task that needs approval finished by a non-approver lands in Review — still a start, still warned (task 2 test).
- "Ready to start" never repeats when a blocker is reopened and finished again, and not when the task already started (task 5 tests).

---

### Task 1: Start-early rules (pure)
**Files:** Create `Web Portal/backend/src/modules/tasks/start-early.ts`, test `start-early.test.ts`.
**Produces:**
- `isStart(from: string|null|undefined, to: string): boolean`
- `interface EarlierTask { id; key; title; projectId; status: string; category: string; dueDate: Date|null; assignees: string[] }`
- `START_EARLY_CODE = 'EARLIER_TASKS_NOT_FINISHED'`; `class StartEarlyError extends ConflictError { earlier: EarlierTask[] }` — default `details = { tasks: [], hidden: n }` (safe if a route forgets to filter).
- `type StartCheck = 'ask' | 'confirmed'`; `startCheckOf(header: unknown): StartCheck | undefined`.
- `visibleEarlier(earlier, canView): Promise<{ tasks: EarlierTaskView[]; hidden: number }>`.
- `startedEarlyMeta(earlier) → { earlier: {id,key}[] }`.
- [ ] Tests: isStart matrix (TODO→IN_PROGRESS true, BACKLOG→DONE true, TODO→BLOCKED false, IN_PROGRESS→DONE false, TODO→TODO false); visibleEarlier splits named/hidden; error default details name nothing. Run, fail, implement, pass, commit.

### Task 2: The check in task-service
**Files:** Modify `task-service.ts`; test `task-service-start-early.test.ts`.
**Interfaces:** deps `earlier?: { unfinished(taskId): Promise<EarlierTask[]> }`, `onStartedEarly?(task: TaskRecord, earlier: EarlierTask[], actorId?: string, offline?: OfflineStamp)`; `updateTask(..., opts.startCheck?)`, `moveTask(..., opts.startCheck?)`.
- [ ] Tests: ask + unfinished ⇒ StartEarlyError, nothing saved; confirmed ⇒ saved + onStartedEarly once; no header ⇒ saved + recorded; nothing unfinished ⇒ no call; BLOCKED target ⇒ no check; approval wait column (REVIEW) ⇒ still a start.
- [ ] Implement: `columnChange` returns target `category`; check before the write, record after it. Commit.

### Task 3: Routes, Prisma source, list counts
**Files:** Modify `task-routes.ts` (PUT /tasks/:id, PATCH /tasks/:id/move read header unless offline stamp; catch StartEarlyError → filtered details; GET `/tasks/:id/earlier` → `{ data: { tasks, hidden } }`), create `prisma-earlier-tasks.ts` (`unfinishedEarlierWhere`, `createPrismaEarlierTasks(prisma)`), modify `prisma-task-repository.ts` (`_count.dependencies` filtered ⇒ `TaskRecord.waitingOn`, 0 when done), `task-repository.ts` type, `server.ts` wiring. Tests: route tests (409 shape, hidden counted, header absent ⇒ 200), integration `tests/integration/task-dependencies.test.ts`.

### Task 4: Activity line
**Files:** `activity/hidden-blockers.ts` (STARTED_EARLY: drop unseen entries, add `hidden`), `activity/activity-feed.ts` + `frontend/src/lib/activity-feed.ts` (identical copies): "started this task before {keys} were finished" / plural hidden "… before {count} earlier task(s) were finished". Tests in existing suites + catalogs (en/ar both sides).

### Task 5: Ready to start notice
**Files:** migration `20261218090000_task_ready_notice` (`tasks.readyNoticeAt DATETIME(3) NULL`), create `tasks/ready-to-start.ts` (`createReadyToStart(ports)` → `blockerFinished(taskId, actorId?)`), hook in `server.ts` statusChanged (finished) + archive; notification type `TASK_READY`, policy kind `readyToStart` (bell+push on, email off), Arabic title in `e-notices.json`, frontend kind lists + icon + settings words. Tests: once only (atomic claim), not if already started, not while another blocker open, archived blocker counts.

### Task 6: Bulk
**Files:** `bulk/task-bulk.ts` (`startEarly(actor, ids, status)`; dry-run rows carry `earlier: { keys, hidden }`), `bulk/task-bulk-routes.ts` (ask ⇒ 409 combined `{ tasks: [{ id, key, title, earlier, hidden }] }`), `bulk-wiring.ts`. Tests in bulk suites.

### Task 7: MICO AI
**Files:** `mico-ai/rules/rule-guide.ts` new entry `task-dependencies` (+ drift test against `isStart` / START words), `rule-tools.ts` why_task row "Start (move to In Progress)" via optional port `earlierOf`, fixture + prisma port.

### Task 8: Website
**Files:** `lib/api-client.ts` (put/patch opts), `api/tasks.ts` (ask header + lazy confirm; `earlier(id)`; `waitingOn`), create `lib/start-early.tsx` (dialog via own root: key, title, status, assignee; hidden line; Start anyway / Cancel; Cancel ⇒ `ApiError(409,'START_CANCELLED')`), callers quiet on cancel (Board, TaskTable, drawer), `offline-replay.ts` replays without asking, create `components/dependencies/WaitingBadge.tsx` (cards, My Tasks, project lists, table), bulk dialog combined warning + `confirmed` header, task form date warning (edit mode; visible earlier tasks with due date after the start date). Tests for each + Arabic catalog.

### Task 9: Verification + e2e + CHANGELOG
`e2e/task-dependencies-e2e.mjs` (board drag → dialog → Cancel/Start anyway → activity line; badge; ready notice; date warning; hidden blocker counted; Arabic), screenshots to `Plans/task-dependencies/`, full battery on MariaDB + MySQL, CHANGELOG [Unreleased] (CRLF).
