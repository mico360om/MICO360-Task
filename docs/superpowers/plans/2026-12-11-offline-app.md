# Offline Installed App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The installed MICO360 Tasks app opens and shows everything the person can see with no connection, saves task / meeting-note / photo changes on the device, sends them once when back online, and flags clashes for the person to resolve.

**Architecture:** Approach A. The server gains: idempotency on every write method with long retention for offline changes, `clientId` columns for offline-created rows, field-level clash checks (`base` → 409 `EDIT_CONFLICT`), a `madeAt` time accepted against a signed sync token, a paged snapshot endpoint built on the existing visibility helpers, and two admin settings. The page gains an IndexedDB store per person, React Query persistence (dehydrate/hydrate from `@tanstack/query-core`, no new package), a snapshot sync engine that fills the existing query keys, an outbox v2, an offline chip + Sync panel + "Needs internet" marking, and a service-worker app shell. Only the installed app (display-mode standalone) stores anything.

**Tech Stack:** Fastify 5, Prisma 5.22 (MySQL 8 + MariaDB 11.8), React 18, @tanstack/react-query 5, Vite 7, vitest, raw-CDP browser harness (`tools/extension-e2e/lib.mjs`), Android emulator (AVD recipe in memory `project-wide-testing`).

**Spec:** `docs/superpowers/specs/2026-12-11-offline-app-design.md` (owner answers 1–10 in its table are binding).

## Global Constraints

- Paths: BE = `Web Portal/backend`, FE = `Web Portal/frontend`. Files are CRLF: keep line endings.
- No new npm packages. IndexedDB wrapper and persister are written here; tests use an injected in-memory store (the existing `QueueStore` pattern), not fake-indexeddb.
- Worktree setup (once, before Task 1): `npm ci` at the worktree root (fresh, its own node_modules — do NOT junction to another worktree, because this branch changes the Prisma schema); then `npx prisma generate` in BE.
- Migrations must apply on MySQL 3306 and MariaDB 3307 (user mico/mico); DB suites run on both.
- Offline storage only when `displayModeStandalone()` (FE `lib/install-app.ts:177`) is true. A normal tab behaves exactly as today online.
- Online requests from existing pages send no `base`/`madeAt`/`X-Offline-Change` → server behaviour unchanged for them.
- Settings: `offline.enabled` (boolean, default `true`), `offline.maxDays` (`1|7|14|30|0`, 0 = no limit, default `7`).
- Idempotency retention for `X-Offline-Change: 1` requests: `max(35 days, maxDays + 5 days)`; maxDays 0 → 90 days. Others keep 24 h.
- `madeAt` accepted only when `syncTokenAt ≤ madeAt ≤ now + 2 min`; otherwise arrival time is used.
- Periodic sync every 10 minutes while visible; snapshot page size 500; meetings window = past 90 days + upcoming.
- Plain-English UI copy (exact strings below). No real client names in fixtures (Contoso / Fabrikam / Northwind; Acme in code).
- Web-only minor release at the end; push only with the owner's OK and after the six-trace malware check.

## Review Focus

1. Phone clock wrong (hours ahead/behind) → `madeAt` falls back to arrival time; never a future "completed" date. (Task 3 test `madeAt in the future uses arrival time`.)
2. App killed mid-send after the server applied a change → resend returns the stored answer, no duplicate comment/task (Task 1 test `PUT replay returns stored answer`, Task 2 test `same clientId returns existing row`, Task 9 test `crash between send and ack resends same key`).
3. Person loses access to a project while offline → its rows vanish at next sync and queued changes to it fail with "you no longer have access" (Task 6 test `removed ids drop rows`, Task 9 test `403 marks failed with access words`).
4. Two people sign in on one installed app in turn → second sees none of the first's data or outbox (Task 13 test `second user opens empty database`).
5. Storage full / IndexedDB unavailable (iOS private mode, quota) → app still works online, chip says "Can't save offline on this device" (Task 7 test `open failure falls back to online-only`).

---

### Task 1: Idempotency for every write, long retention for offline changes

**Files:**
- Modify: `BE/src/lib/idempotency.ts`
- Test: `BE/src/lib/idempotency.test.ts`

**Interfaces:**
- Produces: header `X-Offline-Change: 1` honoured; `retentionFor(req, maxDays: number): number`; `registerIdempotency` options gain `offlineMaxDays: () => Promise<number>`.

- [ ] Step 1: tests — `PUT replay returns stored answer` (same key+user on `PUT /x` twice → handler runs once, second answer identical, header `Idempotent-Replay: true` as for POST); same for `PATCH` and `DELETE`; `GET ignores key`; `retentionFor` → 24 h without header, 35 d with header and maxDays 7, 35 d for 30 (30+5=35), 90 d for 0.
- [ ] Step 2: run `npx vitest run src/lib/idempotency.test.ts` → new tests FAIL.
- [ ] Step 3: remove the POST-only return (handle POST/PUT/PATCH/DELETE); store `expiresAt` from `retentionFor`; the existing cleanup uses `expiresAt` (add column if the model only has createdAt — migration folds into Task 2).
- [ ] Step 4: tests PASS; whole BE unit suite green.
- [ ] Step 5: commit `Offline: idempotency on every write; offline changes kept 35+ days`.

### Task 2: Migration — clientIds, versions, offline history fields

**Files:**
- Modify: `BE/prisma/schema.prisma`; Create: `BE/prisma/migrations/20261211000000_offline_app/migration.sql`
- Test: `BE/tests/integration/offline-client-ids.test.ts`

**Interfaces:**
- Produces columns: `Task.clientId`, `Comment.clientId`, `ChecklistItem.clientId`, `MeetingNote.clientId`, `ActionItem.clientId` (`String? @db.VarChar(40)`, `@@unique([createdById|authorId, clientId])` using each model's creator field); `MeetingNote.version Int @default(0)`, `MeetingNote.updatedAt DateTime @updatedAt` (backfill = createdAt); `ActionItem.version Int @default(0)`; `Activity.sentAt DateTime?` (set when an offline change's madeAt ≠ arrival); `IdempotencyKey.expiresAt DateTime?` (if missing).

- [ ] Step 1: integration test `same clientId returns existing row` (insert two comments same author+clientId → unique violation) and `different authors may share a clientId`.
- [ ] Step 2: run `TEST_DATABASE_URL=… npx vitest run --config vitest.integration.config.ts tests/integration/offline-client-ids.test.ts` → FAIL.
- [ ] Step 3: schema + migration SQL (MySQL/MariaDB compatible, no `IF NOT EXISTS` on indexes); `npx prisma generate`.
- [ ] Step 4: migrate fresh DBs on 3306 and 3307, test PASS on both.
- [ ] Step 5: commit `Offline: client ids, note/action-item versions, offline history fields (migration)`.

### Task 3: Offline change context — madeAt, sync token, clientId reuse

**Files:**
- Create: `BE/src/modules/offline/offline-context.ts`, `BE/src/modules/offline/sync-token.ts`
- Test: `…/offline-context.test.ts`, `…/sync-token.test.ts`

**Interfaces:**
- Produces:
  - `signSyncToken(userId: string, at: Date, secret: string): string` / `readSyncToken(token, userId, secret): Date | null` (HMAC-SHA256, base64url `at.sig`; secret = existing JWT access secret from config).
  - `offlineContextOf(req): { offline: boolean; madeAt: Date; sentAt: Date | null; clientId?: string }` — reads headers `X-Offline-Change`, `X-Made-At` (ISO), `X-Sync-Token`, `X-Client-Id`.
- Rule: offline && token valid && `tokenAt ≤ madeAt ≤ now+2min` → `madeAt`, `sentAt = now`; else `madeAt = now`, `sentAt = null`.
- [ ] Step 1: tests `madeAt in the future uses arrival time`, `madeAt before token time uses arrival time`, `token of another user rejected`, `valid madeAt kept and sentAt set`, `online request → now, null`.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: PASS.
- [ ] Step 5: thread `madeAt`/`sentAt` into: `task-status.ts` `completionAt`/`columnEntryChange` `opts.at`; `onTaskMoved`/`onTaskUpdated` activity `record({ createdAt: madeAt, sentAt })`; comment/note/action-item create `createdAt`. Test `offline Done on Monday records Monday completedAt and history sentAt` (route test via `app.inject` on `PATCH /tasks/:id/move`).
- [ ] Step 6: commit `Offline: changes made offline keep the time they were made (checked against the last sync)`.

### Task 4: Clash checks — task fields, checklist, comments

**Files:**
- Create: `BE/src/modules/offline/clash.ts`
- Modify: `BE/src/modules/tasks/task-routes.ts` (`updateSchema` l.140 gains `base?: Record<string, unknown>`), `task-service.ts` `updateTask`, `checklist-routes.ts` `updateSchema`, `comment-routes.ts` `bodySchema`; create routes accept `clientId` (from header) and return the existing row on a repeat.
- Test: `BE/src/modules/offline/clash.test.ts`, route tests beside each routes file.

**Interfaces:**
- Produces: `splitClashes(current: Record<string, unknown>, base: Record<string, unknown>, patch: Record<string, unknown>): { apply: Record<string, unknown>; clashes: Clash[] }`; `type Clash = { field: string; mine: unknown; theirs: unknown; changedBy: { id: string; name: string } | null; changedAt: string | null }`; error `409 { error: { code: 'EDIT_CONFLICT', clashes: Clash[], applied: string[] } }`. Dates compared as ISO day/minute strings as stored; description compared as cleaned HTML.
- `changedBy/changedAt` from the newest Activity row touching that field (fallback task.updatedAt / null).
- [ ] Step 1: tests — `different fields both apply`, `same field changed → clash, other fields applied`, `same field changed to the same value → no clash`, `no base → old behaviour` (existing tests untouched), `checklist tick clashes only if that item changed`, `comment edit clashes when edited since`, `repeat create with same clientId returns first row (201 → 200, same id)`.
- [ ] Step 2: FAIL. Step 3: implement (apply the non-clashing fields in the same transaction, version increment as today). Step 4: PASS + BE suite.
- [ ] Step 5: commit `Offline: field-by-field clash check for task, checklist and comment edits`.

### Task 5: Clash checks — meeting notes, action items, attendance

**Files:** Modify `BE/src/modules/meetings/note-routes.ts` (`patchSchema` + `baseVersion?: number`, `base?`), note service `updateNote`, `action-item-routes.ts` `patchSchema`, `attendee-routes.ts` `patchSchema` (`base?: { attendance }`). Tests beside them.

**Interfaces:** Note/action-item PATCH with `baseVersion` ≠ current → 409 `EDIT_CONFLICT` with `clashes` (field `body`/`title`/`status`…), `theirs` includes `editedBy`/`editedAt`. Version increments on every update (online too). Uses `splitClashes` from Task 4.
- [ ] Step 1: tests `note edited since → clash with theirs body`, `note unchanged since → applied, version+1`, `new note with clientId repeated → same note`, `attendance clash only if changed by someone else`, `action item tick clash`.
- [ ] Steps 2–4: FAIL → implement → PASS.
- [ ] Step 5: commit `Offline: clash check for meeting notes, action items and attendance`.

### Task 6: Assignee and tag merges

**Files:** Modify `BE/src/modules/tasks/assignee-routes.ts`, `assignee-service.ts`, `tag-routes.ts`, tag service. Add `POST /tasks/:id/assignees/merge` and `POST /tasks/:id/tags/merge` body `{ add: string[]; remove: string[]; base: string[] }`.

**Interfaces:** `mergeSet(current: string[], base: string[], add: string[], remove: string[]): { next: string[]; clashes: { id: string; mine: 'add'|'remove'; theirs: 'add'|'remove' }[] }`. Clash iff (`id ∈ add` and `id ∈ base` and `id ∉ current`) or (`id ∈ remove` and `id ∉ base` and `id ∈ current`). Non-clashing parts apply; access rules (assignable people, Manager scope) as the existing add/remove.
- [ ] Step 1: tests `I add Omar, they remove Sara → both`, `I add Omar, they removed Omar → clash`, `I remove Sara, they re-added Sara → clash`, `unassignable person → 403 as today`.
- [ ] Steps 2–4. Step 5: commit `Offline: assignee and tag changes merge person by person`.

### Task 7 (FE): Offline store foundation

**Files:**
- Create: `FE/src/lib/offline/db.ts`, `FE/src/lib/offline/mode.ts`
- Test: `FE/src/lib/offline/db.test.ts`, `mode.test.ts`

**Interfaces:**
- `interface OfflineStore { get<T>(store: StoreName, key: string): Promise<T|undefined>; put(store, key, value): Promise<void>; del(store, key): Promise<void>; all<T>(store): Promise<T[]>; clear(store): Promise<void>; drop(): Promise<void> }`; `type StoreName = 'queries'|'outbox'|'blobs'|'meta'`.
- `openOfflineStore(userId: string, idb?: IDBFactory): Promise<OfflineStore | null>` — db name `mico360-offline:<userId>`, version 1; returns null on any failure. `memoryOfflineStore(): OfflineStore` for tests. `listOfflineUsers(): Promise<string[]>` / `dropOfflineUser(userId)` via index db `mico360-offline-index`.
- `offlineMode(): 'installed' | 'tab'` (wraps `displayModeStandalone()`), `useOfflineMode()`.
- [ ] Step 1: tests (memory store contract run against both memory and a minimal IDB shim where available): put/get/all/clear/drop; `open failure falls back to online-only` (factory throwing → null).
- [ ] Steps 2–4. Step 5: commit.

### Task 8 (FE): Persist and restore query data

**Files:** Create `FE/src/lib/offline/persist.ts`; Modify `FE/src/lib/query-client.ts`, `FE/src/main.tsx` (restore before render). Test `persist.test.ts`.

**Interfaces:**
- `PERSISTED_KEY_ROOTS = ['tasks','my-tasks','board','task','comments','checklist','attachments','meetings','meeting','projects','projects-overview','calendar','notifications','notif-unread','priorities','activity','users-lite','companies-lite','categories','tags','chat']` (adjust literal roots to the real keys: `PROJECTS_OVERVIEW_KEY`, `PRIORITIES_KEY`, `MY_LAYOUT_KEY`).
- `startPersisting(qc: QueryClient, store: OfflineStore, buster: string): () => void` (QueryCache subscribe, throttle 2 s, `dehydrate` filtered by roots, success only) and `restorePersisted(qc, store, buster): Promise<boolean>` (`hydrate`; mismatched buster → clear). `buster = <release version>:1`.
- Persisted roots use `networkMode: 'offlineFirst'` in installed mode (set via `qc.setQueryDefaults` per root).
- [ ] Step 1: tests `allow-listed queries saved, admin ones not`, `restore fills cache`, `new release drops old copy`, `tab mode writes nothing`.
- [ ] Steps 2–4. Step 5: commit.

### Task 9 (FE): Outbox v2

**Files:** Create `FE/src/lib/offline/outbox.ts`, `FE/src/lib/offline/send.ts`. Test `outbox.test.ts`, `send.test.ts`.

**Interfaces:**
- `type OutboxKind = 'task.update'|'task.move'|'task.create'|'checklist.add'|'checklist.update'|'checklist.remove'|'comment.add'|'comment.edit'|'assignees.merge'|'tags.merge'|'note.add'|'note.edit'|'actionItem.add'|'actionItem.update'|'attendance.set'|'file.upload'`.
- `interface OutboxItem { id; kind: OutboxKind; target: { type: 'task'|'meeting'|'note'|'actionItem'|'checklistItem'|'comment'; id: string }; payload: unknown; base?: unknown; madeAt: string; syncToken: string|null; idempotencyKey: string; clientId?: string; blobIds?: string[]; queuedAt: number; attempts: number; state: 'pending'|'sending'|'failed'|'clash'; lastError?: string; clash?: { clashes: Clash[]; applied: string[] }; label: string }` (`Clash` mirrors Task 4).
- `createOutbox(store: OfflineStore, send: Sender)`: `add(item)`, `list()`, `flush(): Promise<FlushResult>`, `retry(id)`, `discard(id)`, `resolve(id, choice: 'mine'|'theirs'|'both')`, `subscribe(fn)`.
- Flush rules: FIFO; items with the same `target.id` wait behind a `failed`/`clash` one; `clientId` mapping (`meta` store `idmap:<clientId>` → real id) rewrites later items' targets/payload ids; pause on no connection/401/429; 403/404/422 → `failed` with words ("You no longer have access to this task", "This task was deleted", "Merged into #N"); 409 `EDIT_CONFLICT` → `clash`; 5 server errors → failed. `resolve('mine')` re-queues with `base = theirs`; `'theirs'` discards; `'both'` (notes only) converts to `note.add` placed after theirs.
- `Sender` sends headers `Idempotency-Key`, `X-Offline-Change: 1`, `X-Made-At`, `X-Sync-Token`, `X-Client-Id`.
- The old localStorage queue (`offline-replay.ts`) stays and is flushed first; new code does not change its kinds.
- [ ] Step 1: tests `crash between send and ack resends same key`, `clientId rewrite before sending child`, `clash holds later changes to same task only`, `403 marks failed with access words`, `resolve mine resends with theirs as base`, `resolve both adds a new note`, `offline pause keeps order`.
- [ ] Steps 2–4. Step 5: commit.

### Task 10 (BE+FE): Snapshot endpoint and sync engine

**Files:**
- BE Create: `BE/src/modules/offline/snapshot-routes.ts`, `snapshot-service.ts`; register in `app.ts` near l.1464 (`registerOfflineRoutes(api, deps)`); settings keys in `settings-service.ts` `SETTING_SCHEMAS`; `/config` (app.ts:772) adds `offline: { enabled, maxDays }`.
- FE Create: `FE/src/lib/offline/sync.ts`, `FE/src/lib/offline/filters.ts`; Modify `FE/src/api/` add `offlineApi.snapshot(since?: string, page?: string)`.
- Tests: `snapshot-service.test.ts`, `tests/integration/offline-snapshot.test.ts`, FE `sync.test.ts`, `filters.test.ts`.

**Interfaces:**
- `GET /api/v1/offline/snapshot?since=<cursor>&page=<pageToken>` → `{ data: { tasks, projects, meetings, calendar, people, companies, categories, tags, removed: { tasks: string[]; projects: string[]; meetings: string[] }, cursor: string, nextPage: string|null, syncToken: string, serverTime: string } }`. Built only from `taskService.listTasksPage` with `listAndOwnScopeOf`, `visibleProjectWhere`, `meetingService.listMeetings` + `createMeetingAccess` — no new filters. Tasks include checklists, assignees, tags, last 20 comments, file metadata. 403 when `offline.enabled` is false. Rate limit 6/min per user.
- FE `runSync(qc, store, api): Promise<{ at: string }>` writes into keys `['task', id]`, `['comments', id]`, `['checklist', id]`, `['attachments', id]`, `['meeting', id]`(+notes/action-items/agenda), `['projects']`, `['meetings', scope]`, `['my-tasks']`, `['board', projectId]`, `['tasks','all']`, `['calendar']`; stores `meta.lastSyncAt`, `meta.syncToken`, `meta.cursor`, `meta.lastServerCheckAt`. Schedule: open, `online` event, every 10 min while visible; outbox flushes before each sync.
- `filters.ts`: `filterTasksOffline(all, params)` for the list query params the pages use (project, status, assignee, due range, search text), used only when offline.
- [ ] Step 1: tests `snapshot returns only visible rows` (employee vs Manager vs admin on DB), `removed ids drop rows` (lost project membership), `since returns changes only`, `disabled setting → 403`, FE `sync fills task and list keys`, `filters match server for common params`.
- [ ] Steps 2–4 on both DBs. Step 5: commit.

### Task 11 (FE): Offline task changes

**Files:** Create `FE/src/lib/offline/task-actions.ts`; Modify the mutation call sites for task update/move/create, checklist add/toggle/rename/remove, comment add/edit, assignees, tags (find via `tasksApi.update|move|create`, `checklistApi.*`, `commentsApi.add|update`, `assigneesApi.*`, the tags call) to call `runOrQueue`.

**Interfaces:** `runOrQueue<T>(action: { kind: OutboxKind; target; payload; base?; online: () => Promise<T>; apply: (qc) => void; label: string }): Promise<T | 'queued'>` — installed + offline (or request fails with no connection) → apply optimistic cache change, mark item "Waiting to send", add to outbox; otherwise the online call exactly as today. Creates get `clientId = cuid()` and appear with it until the id map replaces it.
- [ ] Step 1: tests per kind: offline → queued + cache updated; online → old path untouched (spy); tab mode never queues.
- [ ] Steps 2–4. Step 5: commit.

### Task 12 (FE): Offline meeting notes, action items, attendance

**Files:** Modify the notes editor save, action item add/update, attendance controls (call sites of `meetingsApi.addNote|updateNote|addActionItem|updateActionItem|updateAttendee`). Uses `runOrQueue`.
- [ ] Step 1: tests `note typed offline shows Waiting and survives reload (persisted outbox)`, `note edit carries baseVersion`, `attendance offline queued`.
- [ ] Steps 2–4. Step 5: commit.

### Task 13 (FE): Photos and files offline

**Files:** Create `FE/src/lib/offline/blobs.ts`; Modify the task attachment upload call site (`attachmentsApi.upload`).

**Interfaces:** `saveBlob(store, file: File): Promise<string>` (shrinks images with the same canvas limits the online uploader uses — reuse its helper if one exists, else max 2560 px / JPEG 0.85), `file.upload` outbox item with `blobIds`; on success replaced in `['attachments', taskId]`; blob deleted after ack. Offline list shows "Waiting to upload" with a local preview (object URL). Opening a server file offline → "Needs internet to open".
- Comment attachments: not in this plan (no comment-file feature exists online; spec deviation reported to the owner).
- [ ] Step 1: tests `photo offline stored and listed`, `uploaded once after reconnect (same key)`, `blob removed after upload`, `quota error shows words`.
- [ ] Steps 2–4. Step 5: commit.

### Task 14 (FE): Isolation, wipe, time limit, sign-in

**Files:** Modify `FE/src/stores/auth-store.ts` `logout` (l.207), `FE/src/features/auth/LoginForm.tsx` (l.215), `FE/src/components/admin/AccountSettings.tsx` (new "Installed app" block), Create `FE/src/lib/offline/lock.ts`.

**Interfaces:**
- `logout('user')` → if outbox has items: confirm "N changes haven't been sent. Sign out anyway?" (the button handler asks; store gets `force`) → `dropOfflineUser(user.id)`. `expired`/`remote` keep the database but set `meta.locked = true`.
- Account disabled/removed (refresh answer code from the existing auth error) → drop that user's database.
- `isLocked(meta, maxDays, now): boolean` — `maxDays > 0 && now - lastServerCheckAt > maxDays days`. Locked screen copy: "Your offline copy is locked — connect to the internet to keep working." Unsent changes kept.
- Installed app: "Keep me signed in" hidden, `remember = true`.
- Admin block: switch "Allow offline use in the installed app" + select "Offline copy may be used for" 1 day / 7 days / 14 days / 30 days / No limit; off → databases dropped at next online open.
- [ ] Step 1: tests `second user opens empty database`, `sign-out drops database and asks when unsent`, `locked after maxDays`, `no limit never locks`, `checkbox hidden only in installed mode`, `setting off drops copy`.
- [ ] Steps 2–4. Step 5: commit.

### Task 15 (FE): Offline chip, Sync panel, clash review, "Needs internet"

**Files:** Create `FE/src/components/offline/OfflineChip.tsx`, `SyncPanel.tsx`, `ClashReview.tsx`, `NeedsInternet.tsx`, `FE/src/lib/offline/online-only.ts`; Modify `FE/src/components/AppShell.tsx` (header l.233, beside `<SyncStatus/>` l.260 — the chip replaces SyncStatus in installed mode and reads the old queue too), `ProfileMenu.tsx` (Sync item).

**Copy (exact):** chip "Offline · last synced {time}", "{n} waiting to send", "{n} need your review", "Can't save offline on this device"; panel title "Sync", button "Sync now", groups "Waiting to send", "Needs your review", "Couldn't send", "Sent recently"; buttons "Retry", "Discard", "Keep mine", "Keep theirs", "Keep both"; clash line "Changed by {name} at {time}"; disabled tooltip "Needs internet"; page card "This page needs internet. You're offline — it opens when you're back online."

**Interfaces:** `useNeedsInternet(): boolean` (installed && offline); `ONLINE_ONLY_ROUTES` = admin pages, `/reports*`, `/mico-ai`, `/search` (server search), `/rooms*`, `/learning/manage*`, `/recycle-bin`, `/imports*`; online-only buttons wrapped with `<NeedsInternet>`: AI draft/describe, export PDF/Excel, send email/MOM, merge, approve, book room, invite.
- [ ] Step 1: component tests for each state, clash review buttons call `outbox.resolve`, online-only route shows the card offline only.
- [ ] Steps 2–4. Step 5: commit.

### Task 16: Service worker app shell

**Files:** Modify `FE/public/sw.js` (VERSION `'v3'`, navigate branch l.347-349 / `pageLoad` l.220), `FE/vite.config.ts` (emit `manifest: true`), build step writing `/sw-precache.json` (list of hashed chunks) — `FE/scripts/write-precache.mjs` run in `postbuild`. Tests `FE/src/lib/service-worker-file.test.ts`.

**Interfaces:** On install/activate and on update: cache `/index.html` + every file in `/sw-precache.json`. Navigation: network-first; on network failure → cached `/index.html`, else `/offline.html`. NEVER list, KILL_SWITCH, `?nosw` unchanged. In a tab the app, finding itself offline with no store, shows `<NeedsInternet>`'s full-page card.
- [ ] Step 1: tests `offline navigation gets app shell`, `api never cached`, `precache list loaded`, `kill switch still unregisters`.
- [ ] Steps 2–4. Step 5: commit.

### Task 17: Browser e2e (CDP harness)

**Files:** Create `tools/extension-e2e/offline.mjs` (style of `board.mjs`), seed in a fresh DB.

Scenarios (each a numbered check): install-mode emulation (`Emulation.setEmulatedMedia` display-mode standalone) + sign in → sync → `Network.emulateNetworkConditions offline` → reload → My Tasks / task / meeting / board show data; offline edits of each kind + photo; close tab, reopen offline → still waiting; online → server has each change exactly once (DB query); clash: change same field via API as another user → Keep mine/theirs/both; flaky network (toggle offline during flush) → no duplicates; sign-out wipe; second user empty; maxDays lock (clock override); normal tab offline → card, nothing stored; online regression: existing `board.mjs`, `drawer.mjs`, `files.mjs`, `chat.mjs` still pass.
- [ ] Run, fix, commit. Expected: all checks PASS.

### Task 18: Android emulator and iPhone checklist

- Android: build, serve on LAN-reachable local server, install from emulator Chrome ("Install app"), airplane mode on/off, force-stop + reopen, toggle network mid-send; check server rows. Record results in `docs/superpowers/specs/2026-12-11-offline-app-test-notes.md`.
- iPhone: write the owner's 10-step checklist in the same file (Share → Add to Home Screen, sign in, wait "last synced", airplane mode, open tasks/meeting, tick + comment + note + photo, close app, reopen, airplane off, check on PC; sign out wipes).
- [ ] Commit notes.

### Task 19: Full battery, changelog, release prep

- [ ] BE unit, FE unit, `tsc -b` both, eslint, DB suites on 3306 + 3307, BE e2e, existing browser e2e list.
- [ ] CHANGELOG `[Unreleased]` → New features: "Works offline in the installed app…" (plain words), Security: offline copy per person, wiped on sign-out, admin time limit.
- [ ] Whole-branch review (fresh reviewer, most capable model), one fix pass.
- [ ] Merge to a release branch; owner OK before `release.mjs minor --web-only --commit` and push.
