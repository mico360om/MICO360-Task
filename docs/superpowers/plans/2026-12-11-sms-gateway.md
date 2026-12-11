# SMS alerts for Super Urgent tasks — implementation plan

Design: `docs/superpowers/specs/2026-12-11-sms-gateway-design.md`. Worktree `C:/mico-dev/wt-sms`, branch
`feat/sms-gateway`. TDD per task (failing test first), one commit per task. BE = `Web Portal/backend`,
FE = `Web Portal/frontend`. New backend code lives in `src/modules/sms/`.

## Task 1 — Schema and migration
- `prisma/schema.prisma`: `Priority` + `SUPER_URGENT`; `Task.superUrgentAt DateTime?`, `Task.superUrgentById String?`;
  `User.smsPhone String? @db.VarChar(20)`, `User.smsUrgent Boolean @default(false)`; model `SmsMessage` (`sms_messages`:
  id, dedupeKey unique, taskId, userId, kind, beforeMinutes, dueDay, phone, text, status, reason, attempts,
  nextAttemptAt, heldUntil, acceptedAt, sentAt, deliveredAt, failedAt, cancelledAt, checkAfter, gatewayState,
  createdAt, updatedAt; indexes status+nextAttemptAt, status+checkAfter, taskId+userId, userId+createdAt, createdAt).
- `prisma/migrations/20261215000000_sms_gateway/migration.sql` (MySQL 8 + MariaDB 11.8): widen the five `priority`
  columns, add the columns and the table.
- `src/lib/migration-order.test.ts`: NEWEST = `20261215000000_sms_gateway`, FOLDERS + 1.
- Test: migration-order test; `prisma migrate deploy` on fresh `sms_my` (3316) and `sms_ma` (3317) databases.

## Task 2 — Phone numbers (`sms/phone.ts`, FE copy `lib/sms-phone.ts` + drift test)
- `SMS_COUNTRIES` (Oman first), `normalizePhone(input, dial?) → { ok: true, e164 } | { ok: false, reason }`,
  `maskPhone(e164)`, `splitPhone(e164) → { dial, national }`.
- Tests `phone.test.ts`: Oman 8 digits 7/9, spaces/dashes, +968 / 00968 prefixes, other countries by length, too
  short/long, letters, masking.

## Task 3 — Message text (`sms/sms-text.ts`)
- `isGsm7(text)`, `gsmLength(text)`, `buildSmsText({ kind, key, title, dueDay, timeZone, now, link }) → string`.
- Tests `sms-text.test.ts`: each kind's opening, "no due date", year shown when not this year, GSM title trimmed to
  ≤ 306, Arabic title → ≤ 134, extension characters count two, link kept whole.

## Task 4 — Gateway client (`sms/gateway-client.ts`)
- `createGatewayClient({ fetch, timeoutMs })` → `send(cfg, { id, phone, text, ttlSeconds })`, `status(cfg, id)`,
  `listWebhooks(cfg)`, `registerWebhook(cfg, { url, event })`. Results: `{ ok: true, state }` |
  `{ ok: false, retry: boolean, reason }` (plain words).
- Tests `gateway-client.test.ts` (mock fetch): 202, 409 on resend = accepted, 401, 400, 503 QueueLimitExceeded,
  network error, timeout, Basic header, base URL joining, status mapping with recipient error.

## Task 5 — Webhook signature (`sms/webhook-signature.ts`)
- `verifySignature({ key, body, timestamp, signature, now })` → `ok | 'missing' | 'bad' | 'old'`.
- Tests: valid, wrong key, changed body, old (> 5 min) and future timestamps, missing headers, non-hex.

## Task 6 — Gateway settings (`sms/sms-config.ts`)
- Sealed store over `system_settings` (`sms.gateway`) with the secret box; `fingerprint()`; service: `view()` (no
  secrets), `save(patch, actor)` (detail change → off + untested), `recordTest(ok)`, `setEnabled(on)` (409 before a
  test), `reminders()` / `saveReminders()` (`sms.reminders`, defaults 24 h + 2 h, 09:00, 7).
- Tests `sms-config.test.ts`: password never in view, sealed at rest, enable refused before test, test then enable,
  detail change turns off, unchanged save keeps on, signing key removal, reminder validation and defaults.

## Task 7 — Planning (`sms/sms-plan.ts`, pure)
- `deadlineOf(dueDay, workdayEnd, timeZone)`, `planSms({ now, timeZone, settings, tasks, eligible, existing })` →
  rows to create; `stopReason(row, facts, now)`; `holdUntil(kind, prefs, ctx, now)`; `capWait(lastAcceptedAt, now)`.
- Tests `sms-plan.test.ts` (fake clock): first alert Assigned vs Became, 60-min window, actor skipped, 24 h and 2 h
  slots, slot before episode skipped, overdue daily 09:00 from the day after due, cap 7 per due day, no backfill,
  dedupe keys, quiet hours hold reminders not first alerts, Pause holds both, one per hour, every stop condition.

## Task 8 — Outbox sweep (`sms/sms-service.ts`, `sms/prisma-sms-store.ts`, `sms/memory-sms-store.ts`)
- `createSmsService({ store, facts, config, gateway, prefs, timeZone, appUrl, now })` → `run()` (stamp, plan, cancel,
  send, poll, cleanup), `sendTest(phone, actor)`, `applyWebhook(event)`.
- Tests `sms-service.test.ts` with the memory store + fake gateway: sends once, no duplicates on two runs, retries
  1/5/30 min then Failed, 400 fails at once, held → sent after quiet hours, completion cancels, unassign cancels,
  newly assigned gets the first SMS, due date change cancels, poll after 10 min → Delivered, 24 h limit, 90-day cleanup,
  SMS off → nothing sent and waiting rows cancelled, disabled account never texted.
- DB test `tests/integration/sms-outbox.test.ts` (both engines): unique dedupe key, Prisma facts loader, cleanup.

## Task 9 — Super Urgent permission (task service)
- `TaskServiceDeps.superUrgent?: { maySet(userId, projectId) }`; create/update refuse with
  `SUPER_URGENT_WORDS`; `superUrgentAt/ById` stamped. Wired to `projectAuthz.canManageProject`.
- Tests `task-service-super-urgent.test.ts`: employee refused set and remove, manager allowed, other edits of a
  Super Urgent task by an employee allowed, stamps.

## Task 10 — Routes (`sms/sms-routes.ts`) and wiring (`app.ts`, `server.ts`, route classes)
- Admin: `GET/PUT /sms/config`, `POST /sms/config/test` (5/min), `PUT /sms/config/enabled`,
  `POST /sms/config/webhooks`, `GET/PUT /sms/reminders`, `GET /sms/log`, `GET/PUT /sms/users/:id`.
  Own: `GET/PUT /sms/me`. Public: `POST /sms/webhook` (raw body in its own scope).
- server.ts: the store, service, sweep every minute (`sms-sweep` lease), kicks from the task hooks.
- Tests `sms-routes.test.ts` (inject): admin only, password never returned, test rate limit, enable gating, webhook
  signature valid/invalid/old, unsigned webhook only schedules a check, own number validation, audit entries masked.

## Task 11 — Super Urgent everywhere (BE)
- Every priority list/label/rank/colour/zod enum for tasks: colour-scheme (both copies), export-format, daily email,
  dashboard priorities, imports ("super urgent"), search words, bulk, merge words, page PDFs, KPI/health weights
  (SQL CASE), workload/timeline types, MICO AI schemas and words, Describe task / triage prompts.
- Tests: extend the existing tests of those modules (labels, ranks, import words, schemas).

## Task 12 — Super Urgent everywhere (FE)
- Priority type, `PriorityBadge` (Zap + red), `priority-option` (lock + "Only managers can set Super Urgent"), card
  and table red edge, sort ranks, filters, bulk, calendar, meeting tables unchanged (tasks only), colour tokens in
  index.css, `/tasks/:id` redirect.
- Tests: PriorityBadge, TaskCard edge, priority picker lock, sort first.

## Task 13 — FE SMS pages
- `api/sms.ts`; `pages/SmsSettingsPage.tsx` (+ card on System Settings); `pages/SmsLogPage.tsx`;
  `components/settings/SmsSettings.tsx` (Settings → Notifications); Edit user SMS fields.
- Tests: settings page (Saved/Replace, enable disabled until tested, test send, register), preference form
  validation, log filters/paging, edit user number.

## Task 14 — End-to-end with a fake gateway
- `Web Portal/backend/e2e/sms-gateway-e2e.mjs`: a tiny local HTTP gateway; configure → test → Super Urgent task →
  received → webhook Delivered → log Delivered; complete → waiting reminders cancelled.

## Task 15 — Docs and checks
- CHANGELOG `[Unreleased]`; setup guide `docs/superpowers/specs/2026-12-11-sms-gateway-setup.md`.
- BE/FE vitest, FE `tsc -b`, BE `tsc -p tsconfig.json --noEmit`, eslint on changed files, DB suite on 3316 and 3317.
