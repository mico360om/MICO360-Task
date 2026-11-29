# Bookmarks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each staff account can bookmark tasks and single comments (with an optional private note) and find them again on a `/bookmarks` page with search, filters and sort.

**Architecture:** A `bookmarks` table + a `createBookmarks` service (modules/bookmarks) behind five `/api/v1/bookmarks` routes, mirroring saved searches (personal rows, `accessibleProjectIds` + pick for scope, `canViewTask` for single checks). The website adds a bookmark button to the task panel header, a toggle on each comment, a `?comment=` deep link, and a Bookmarks page in the Workspace menu.

**Tech Stack:** Fastify 5, Prisma (MySQL 8 + MariaDB 11.8), zod, vitest; React 18, React Router 7, TanStack Query, Tailwind.

**Spec:** `docs/superpowers/specs/2026-11-29-bookmarks-design.md` (read it; its "Settled after the builder check" section is binding).

Paths below: BE = `Web Portal/backend`, FE = `Web Portal/frontend`. Worktree `D:/mico-release/wt-bookmarks`, branch `feat/bookmarks`.

## Global Constraints

- Staff accounts only: every `/bookmarks` route is `'staff'` in `CLIENT_ROUTE_CLASSES` (BE/src/modules/clients/client-route-table.ts); a client account gets 403 `CLIENT_NOT_ALLOWED`.
- Private: every query is `where userId = req.user.id`; another person's bookmark id → 404, never 403.
- Something the person can't see (no project access, other company outside the pick for listing, `Task.deletedAt` set — Recycle Bin or merged, `Comment.deletedAt` set) is hidden, not deleted; create on it → 404 "That task is not available." / "That comment is not available."
- Note: trimmed, empty → null, max **300** characters (400 VALIDATION over it). Per-person limit **1,000** stored bookmarks (the 1,001st → 409 `BOOKMARK_LIMIT`, message "You have 1,000 bookmarks, the most you can keep. Remove some to add more.").
- Done = `column.category === 'DONE' || completedAt !== null` (same as task-search-engine.ts:212); Open = everything else.
- Search folds case and Arabic like the rest of search: `normalizeForSearch` / `matchesNormalized` (BE/src/modules/search/text-normalize.ts).
- Website-only release 1.25.0 (`tools/release/release.mjs minor --web-only`), one migration; MySQL and MariaDB integration tests both pass.
- No real client names in tests/seed (Contoso, Fabrikam, Northwind; Acme in code examples).
- Commit identity: `git -c user.name=mico360om -c user.email=mico360om@gmail.com commit`, message ends `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Double-tap on the bookmark button (two POSTs racing) → one bookmark, both answers 200/201 with the same id, never a 500 from the unique index.
2. A person removed from a project → that project's bookmarks vanish from the list and `/ids`; re-added → they are back with their notes.
3. A task moved to the Recycle Bin → its task and comment bookmarks hidden; restored → shown again.
4. Arabic text with diacritics/alef variants in a comment or note → found by a plain search for the same word.
5. A comment bookmark whose comment was deleted → hidden in the list; opening an old `?comment=` link → panel opens with "That comment is no longer available."

---

### Task 1: Table, service and its database tests

**Files:**
- Modify: `BE/prisma/schema.prisma` (new `model Bookmark`, back-relations on `User`, `Task`, `Comment`)
- Create: `BE/prisma/migrations/20261129010000_bookmarks/migration.sql`
- Create: `BE/src/modules/bookmarks/bookmarks.ts`
- Test: `BE/tests/integration/bookmarks.test.ts` (uses `testPrisma()`, `batch4aWorld(prisma, prefix)` from `tests/integration/batch4a-helpers.ts`)

**Interfaces:**
- Produces:
  - `model Bookmark { id String @id @default(cuid()); userId String; taskId String; commentId String?; target String @db.VarChar(64); note String? @db.VarChar(300); createdAt DateTime @default(now()); updatedAt DateTime @updatedAt; … @@unique([userId, target]); @@index([userId, createdAt]); @@index([taskId]); @@index([commentId]); @@map("bookmarks") }` — FKs cascade on delete; `target` = `commentId` for a comment bookmark, `"task:" + taskId` for a task bookmark.
  - `export interface BookmarkViewer { id: string; roles: string[] }`
  - `export interface BookmarkRow { id: string; kind: 'task' | 'comment'; note: string | null; createdAt: string; task: { id: string; key: string; title: string; dueDate: string | null; done: boolean; project: { id: string; name: string; code: string; icon: string | null } }; comment?: { id: string; snippet: string; authorName: string; createdAt: string } }`
  - `export interface BookmarkListQuery { q?: string; type?: 'task' | 'comment'; projectId?: string; status?: 'open' | 'done'; sort?: 'newest' | 'due'; cursor?: string; pick?: string | null }`
  - `export interface BookmarkPage { items: BookmarkRow[]; nextCursor: string | null; otherCompanies: number }`
  - `export function createBookmarks(deps: { prisma: PrismaClient; accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null>; canViewTask(userId: string, roles: string[], taskId: string): Promise<boolean> })` returning
    `{ list(v: BookmarkViewer, q: BookmarkListQuery): Promise<BookmarkPage>; idsForTask(v: BookmarkViewer, taskId: string): Promise<{ task: string | null; comments: Record<string, string> }>; create(v: BookmarkViewer, input: { taskId: string; note?: string | null } | { commentId: string; note?: string | null }): Promise<{ row: BookmarkRow; created: boolean }>; setNote(v: BookmarkViewer, id: string, note: string | null): Promise<BookmarkRow>; remove(v: BookmarkViewer, id: string): Promise<void> }`
  - `export type Bookmarks = ReturnType<typeof createBookmarks>`

- [ ] **Step 1: Write the failing integration tests** in `bookmarks.test.ts` (two staff users A and B, an admin, projects P1/P2 in company Contoso and P3 in company Fabrikam; A on P1 and P3):
  - `creates a task bookmark once` — `create(A,{taskId:t1})` twice → second `created === false`, same `row.id`; `Promise.all` of two creates → one row in the table.
  - `bookmarks a comment and carries its snippet and author` — snippet ≤ 160 chars, `kind === 'comment'`, `task.key` of the comment's task.
  - `note is trimmed, blank becomes null, 301 characters is refused` — `'  ask Bilal  '` → `'ask Bilal'`; `'   '` → `null`; 301 × `'a'` → `ValidationError`.
  - `refuses the 1,001st bookmark` — seed 1,000 rows for A directly, then `create` → `ConflictError` with code `BOOKMARK_LIMIT`.
  - `another person's bookmark is not found` — `setNote(B, aId, 'x')` and `remove(B, aId)` → `NotFoundError`.
  - `hidden while the task is in the Recycle Bin, back when restored` — set `t1.deletedAt` → `list(A)` lacks it, `idsForTask(A,t1).task === null`; clear → present with its note.
  - `hidden while the person lost project access` — remove A from P1 → hidden; re-add → back.
  - `a deleted comment's bookmark is hidden` — set `comment.deletedAt`.
  - `create on a task the person can't see is not found` — A on P2 task → `NotFoundError`.
  - `follows the picked company and counts the others` — `list(A,{pick:contosoId})` has only P1 rows and `otherCompanies === 1` (the P3 one).
  - `search folds case and Arabic` — comment body `'الإجتماع غداً'`, `list(A,{q:'الاجتماع'})` finds it; `q:'ASK BILAL'` finds the note; `q:'NET-1'` finds by key.
  - `filters combine` — `type:'comment'`, `projectId`, `status:'done'` (task in a DONE column) each narrow; combined AND.
  - `sort by due puts no due date last, comment rows use their task's due date, ties newest first`.
  - `pages of 50 with a cursor` — 60 rows → 50 + `nextCursor`, second page 10 + `null`.
  - `deleting the task for good removes its bookmarks` (cascade).

- [ ] **Step 2: Run to see them fail**
  Run (MySQL 3306 up): `cd "Web Portal/backend" && npx vitest run -c vitest.integration.config.ts tests/integration/bookmarks.test.ts`
  Expected: FAIL — module `../../src/modules/bookmarks/bookmarks` not found.

- [ ] **Step 3: Add the model + migration, then implement `createBookmarks`**
  Migration SQL written by hand to match the model (portable: no generated columns). Approach for `list`: one Prisma query on `bookmark` with `where: { userId, task: { deletedAt: null, projectId: { in: allowed } } , OR: [{ commentId: null }, { comment: { deletedAt: null } }] }` + filters; `q` filtering in memory over the person's visible rows with `matchesNormalized` (≤ 1,000 rows by the limit, so fine), then sort and slice for the cursor (cursor = offset encoded as a string). `otherCompanies` = visible-with-no-pick count minus visible-with-pick count. `create` uses `upsert` on `userId_target` (no-op update) so racing creates can't hit the unique index; count check first. Visibility for single items via `deps.canViewTask` + `deletedAt` checks.

- [ ] **Step 4: Run the tests on MySQL and MariaDB**
  Run: the Step 2 command, then again with `TEST_DATABASE_URL` pointing at MariaDB 3307 (see `local-mariadb` recipe).
  Expected: all PASS on both.

- [ ] **Step 5: Commit** `git add "Web Portal/backend/prisma" "Web Portal/backend/src/modules/bookmarks" "Web Portal/backend/tests/integration/bookmarks.test.ts"` — message "Bookmarks: table and service".

### Task 2: Routes, staff-only, wiring

**Files:**
- Create: `BE/src/modules/bookmarks/bookmark-routes.ts`
- Modify: `BE/src/modules/clients/client-route-table.ts` (5 keys `'staff'`), `BE/src/app.ts` (AppDeps `bookmarks?: import('./modules/bookmarks/bookmarks').Bookmarks;` + registration next to search), `BE/src/server.ts` (construct with `prisma`, `projectAccess.accessibleProjectIds`, `projectAccess.canViewTask`)
- Test: `BE/src/modules/bookmarks/bookmark-routes.test.ts` (style of `search-saved-routes.test.ts`: `buildApp` + hand-faked `Bookmarks`)

**Interfaces:**
- Consumes: `Bookmarks` from Task 1.
- Produces HTTP (all `preHandler: guard.authenticate`, pick from `pickOf(req)`):
  - `GET /bookmarks?q&type&projectId&status&sort&cursor` → `200 { data: BookmarkPage }`
  - `GET /bookmarks/ids?taskId=` → `200 { data: { task: string | null; comments: Record<string,string> } }`
  - `POST /bookmarks` body `{ taskId } | { commentId }` + optional `note` → `201 { data: BookmarkRow }` first time, `200` when it existed
  - `PATCH /bookmarks/:id` `{ note: string | null }` → `200 { data: BookmarkRow }`
  - `DELETE /bookmarks/:id` → `204`
  - `export async function registerBookmarkRoutes(app: FastifyInstance, deps: { bookmarks: Bookmarks; guard: AuthGuard; pickOf: PickOf }): Promise<void>`

- [ ] **Step 1: Failing route tests:** `lists with the parsed query` (`type=comment&status=done&sort=due` reach the fake), `rejects a bad type/status/sort with 400`, `POST needs exactly one of taskId/commentId (400)`, `POST 201 then 200`, `PATCH and DELETE pass the id and viewer`, `a client account is refused 403 CLIENT_NOT_ALLOWED on every bookmarks route`, `signed-out → 401`.
- [ ] **Step 2: Run** `npx vitest run src/modules/bookmarks` → FAIL (no module).
- [ ] **Step 3: Implement** routes with zod schemas; add the route-table keys (check how `staffMayCall` treats keys — every new key listed explicitly as `'staff'`); wire app.ts + server.ts.
- [ ] **Step 4: Run** `npx vitest run src/modules/bookmarks src/modules/clients` and `npx tsc --noEmit -p tsconfig.json` → PASS, 0 errors.
- [ ] **Step 5: Commit** "Bookmarks: API routes (staff only)".

### Task 3: Website — bookmark from the task panel and from a comment, `?comment=` link

**Files:**
- Create: `FE/src/api/bookmarks.ts` (`BOOKMARKS_KEY = ['bookmarks'] as const`, `bookmarkIdsKey = (taskId) => ['bookmarks','ids',taskId] as const`, `bookmarksApi(client)` with `list(q)`, `ids(taskId)`, `create(body)`, `setNote(id, note)`, `remove(id)`; types mirror Task 2)
- Create: `FE/src/components/bookmarks/BookmarkButton.tsx` (header button + "Add a note" popover), `FE/src/components/bookmarks/useBookmarks.ts` (`useTaskBookmarks(taskId)` → `{ taskBookmarkId, commentBookmarkId(commentId), toggleTask(), toggleComment(commentId), setNote(id, note) }`, optimistic on both keys, rollback + toast on error), `FE/src/components/bookmarks/BookmarkIcon.tsx` (outline / filled)
- Modify: `FE/src/components/TaskDrawer.tsx` (button beside `WatchButton`, l.~639), `FE/src/components/TaskDrawerContainer.tsx` (pass task id / hook), `FE/src/components/task-drawer/comments.tsx` (`id="comment-<id>"` on the comment's outer div l.~236; a Bookmark toggle beside Reply l.~339 with `aria-pressed`, small filled mark by the time when bookmarked; `focusCommentId` prop: expand its thread / load until shown, then `markFound(el)` from `FE/src/lib/useFoundAnchor.ts`; if absent after loading → note "That comment is no longer available."), `FE/src/components/AppShell.tsx` (pass `focusCommentId={searchParams.get('comment')}`; `closeTask` also deletes `comment`)
- Test: `FE/src/components/bookmarks/BookmarkButton.test.tsx`, `FE/src/components/task-drawer/comments.bookmark.test.tsx`, `FE/src/components/AppShell.comment.test.tsx` (pattern of `AppShell.item.test.tsx`)

**Interfaces:**
- Consumes: HTTP from Task 2.
- Produces: `bookmarksApi`, `BOOKMARKS_KEY`, `BookmarkIcon`, the `?comment=` contract used by Task 4.

- [ ] **Step 1: Failing tests:**
  - `header button says "Bookmark this task", aria-pressed false; click → POST {taskId}, pressed true, then "Add a note" popover; saving the note → PATCH`
  - `pressed button says "Remove bookmark"; click → DELETE; failure rolls back and shows the error toast`
  - `one GET /bookmarks/ids?taskId= per opened task (not per comment)`
  - `comment toggle → POST {commentId}; a bookmarked comment shows the mark`
  - `?task=t1&comment=c9 opens the panel, expands the reply's thread and marks comment-c9 found`; `unknown comment id → "That comment is no longer available."`; `closing the panel removes both params`
- [ ] **Step 2: Run** `cd "Web Portal/frontend" && npx vitest run src/components/bookmarks src/components/task-drawer/comments.bookmark.test.tsx src/components/AppShell.comment.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the files above (header button uses `headerButtonClass` from `task-drawer/menus.tsx`; ≥ 44 px on coarse pointers like the other header buttons).
- [ ] **Step 4: Run** the Step 2 command + `npx vitest run src/components/TaskDrawer src/components/task-drawer` + `npx tsc -b` → PASS, 0 errors.
- [ ] **Step 5: Commit** "Bookmarks: bookmark tasks and comments from the task panel".

### Task 4: Website — the Bookmarks page and menu item

**Files:**
- Create: `FE/src/pages/BookmarksPage.tsx`, `FE/src/components/bookmarks/BookmarkRowItem.tsx`
- Modify: `FE/src/App.tsx` (lazy `BookmarksPage`, `<Route path="/bookmarks" …>`), `FE/src/components/Sidebar.tsx` (`WORKSPACE` item `{ label: 'Bookmarks', to: '/bookmarks', icon: BOOKMARK_ICON }` after My Tasks; `BOOKMARK_ICON` standalone constant like `GUEST_CONTACTS_ICON`), plus the phone menu / tablet rail if they read `WORKSPACE` separately
- Test: `FE/src/pages/BookmarksPage.test.tsx` (pattern of `ActivityPage.test.tsx`), `FE/src/components/Sidebar.test.tsx` (one case)

**Interfaces:**
- Consumes: `bookmarksApi`, `BOOKMARKS_KEY`, `BookmarkIcon` (Task 3); `?task=&comment=` deep link (Task 3).

- [ ] **Step 1: Failing tests:**
  - `PageHeader eyebrow "Workspace" title "Bookmarks"`; search input has `data-page-search`; typing (debounced 250 ms) sends `q`.
  - `type chips All | Tasks | Comments, status chips Open | Done | All (default All), Project picker, sort Newest | Due date` each change the request query.
  - `task row shows key, title, project, due, status; comment row shows author, task key, date, snippet`.
  - `clicking a task row opens ?task=<id>; a comment row opens ?task=<id>&comment=<id>`.
  - `note: Add note → inline field (maxLength 300) → PATCH; clearing → PATCH null`.
  - `Remove → DELETE, row leaves, Undo toast re-creates it with the same note`.
  - `empty state ("No bookmarks yet" + how to bookmark), no-matches state, loading skeleton, error with Retry`.
  - `otherCompanies 2 → "2 more in other companies"`.
  - `"Load more" fetches nextCursor`.
  - Sidebar: `Workspace shows Bookmarks linking to /bookmarks; hidden for a client account` (clients use the client portal; assert the item is absent there).
- [ ] **Step 2: Run** `npx vitest run src/pages/BookmarksPage.test.tsx src/components/Sidebar.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with `useInfiniteQuery` on `[...BOOKMARKS_KEY, query]`; layout works at 360 px (one column, chips scroll horizontally), tablet and desktop; reuse `FilterBar`/chip components where they exist.
- [ ] **Step 4: Run** Step 2 command + full `npx vitest run` + `npx tsc -b` → all PASS.
- [ ] **Step 5: Commit** "Bookmarks: the Bookmarks page".

### Task 5: End-to-end check, changelog, local release

**Files:**
- Create: `D:/mico-release/audit-tools/bookmarks-e2e.mjs` (Playwright against a local server on port 4950 + DB `mico360_t_bm`, sample data Contoso/Fabrikam)
- Modify: `CHANGELOG.md` (`## [Unreleased]` → `### New`)

- [ ] **Step 1: Write the e2e** (desktop 1440 and phone 400 × 866): bookmark a task from the panel + add a note; bookmark a reply; Bookmarks page lists both; search by note, by Arabic word, by key; each filter; open the comment row → panel scrolled to the reply; remove + Undo; remove A from the project → gone, re-add → back; task to Recycle Bin → gone, restore → back; a client account gets 403 on `GET /api/v1/bookmarks` and has no menu item; axe has no new violations on `/bookmarks`.
- [ ] **Step 2: Run** `node D:/mico-release/audit-tools/bookmarks-e2e.mjs` → every check PASS (fix and re-run until it does).
- [ ] **Step 3: Gates** — backend `npx tsc --noEmit -p tsconfig.json`, `npx vitest run`, `npm run test:db` (MySQL and MariaDB); frontend `npx tsc -b`, `npx vitest run`; clean clone `NODE_ENV=production npx -y -p node@22 -- npm ci && npm run build` → all green.
- [ ] **Step 4: CHANGELOG + release** — entry: "Bookmarks: bookmark any task or comment (and add a private note) from the task panel, then find them on the new Bookmarks page — search, filter by type, project and status, sort by newest or due date. Bookmarks are personal and the same on every device." Then `node tools/release/release.mjs minor --web-only --commit` with the identity env vars → v1.25.0 tagged locally. **Do not push** — ask the owner (malware check + tamper check first).
