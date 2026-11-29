# Bookmarks — design (approved 29 Nov 2026)

## Intent

Each person keeps a private list of tasks and comments they want to come back to, and finds them again fast
from one Bookmarks page — on a computer and on a phone (the installed website), the same list.

## Owner decisions (question box, 29 Nov)

- **Mobile = the installed website** (PWA from 1.23.30). Bookmarks live on the server, so every device using
  the website sees the same list. **No Android app or Chrome extension work** (the 31 Oct "website first" rule).
- **A bookmark = the link + an optional private note.** No reminder date, no folders.
- **The design below approved as shown** ("Approve, write it up"); website-only release.

## Goals

- Bookmark / remove the bookmark on a **task** (task panel header) and on a single **comment** (that comment's actions).
- An optional private **note** per bookmark (add, edit, clear), up to 300 characters.
- A **Bookmarks** page in the side menu under Workspace: search, filters, sort, open, edit note, remove.
- Private to the person: nobody else sees anyone's bookmarks — admins included, no admin list, no report.

## Non-goals

- No notifications, reminder dates, sharing, folders/tags, bulk actions, export/PDF.
- No Android app, Chrome extension or Client portal changes. Client accounts cannot bookmark (the routes refuse them).
- Not a replacement for **Watch this task** (notifications) or chat favourites; both stay as they are.

## Anti-goals (a failure even if it "works")

- A bookmark that reveals a task or comment the person can no longer see (lost project access, other company,
  team-only comment for a client, deleted comment).
- A bookmark button that makes the task panel or a comment slower to open (no per-comment request).

## Data

New table `bookmarks` (Prisma model `Bookmark`), one migration, MySQL 8 and MariaDB 11.8 alike:

| column | notes |
|---|---|
| `id` | cuid |
| `userId` | → users, cascade on delete |
| `taskId` | → tasks, cascade (every bookmark has its task; a comment bookmark stores its task too, for filters and access) |
| `commentId` | nullable → task_comments, cascade; null = a task bookmark |
| `note` | VARCHAR(300) nullable |
| `createdAt`, `updatedAt` | |

Unique: one bookmark per (user, task) for tasks and per (user, comment) for comments. MySQL treats NULLs as
distinct in a unique index, so use a generated/explicit `target` key: `target = commentId ?? 'task:' + taskId`
with `@@unique([userId, target])` (builder may choose an equivalent that works on both databases).
Indexes: `(userId, createdAt)`, `(taskId)`, `(commentId)`.

Limits: 1,000 bookmarks per user (the 1,001st is refused with a plain message); note ≤ 300 characters, trimmed,
empty = null.

## Server (new module `bookmarks`, staff accounts only)

- `GET /api/v1/bookmarks?q=&type=task|comment&projectId=&status=open|done&sort=newest|due&cursor=` — the
  person's own bookmarks they may still see, newest first by default, paged (50). Each row carries what the
  page shows: type, task key/title/project (id, name, icon)/status category/due date/deleted?; for a comment:
  author name, a plain-text snippet (≈160 chars), createdAt; the note; createdAt.
- `GET /api/v1/bookmarks/ids?taskId=` — which of that task's targets (the task, its comments) the person has
  bookmarked, so the panel lights its buttons with **one** request.
- `POST /api/v1/bookmarks` `{ taskId }` or `{ commentId }` (+ optional `note`) — idempotent: bookmarking twice
  returns the existing one (200), first time 201.
- `PATCH /api/v1/bookmarks/:id` `{ note }` — own bookmark only (else 404).
- `DELETE /api/v1/bookmarks/:id` — own only (404 otherwise; 204).

Visibility (list and create): reuse the same rules the task panel and search use — project access /
`accessibleProjectIds`, the picked company, archived projects as they are elsewhere. Hidden (not deleted)
while the person can't see it: no project access, task in the Recycle Bin (`deletedAt`), merged-away task,
comment soft-deleted. Hard delete of the task/comment removes the bookmark (cascade). Creating a bookmark on
something the person can't see is 404 (not 403 — don't confirm it exists).

Search `q`: task key and title, comment text (plain text of the body), and the note — case- and
Arabic-insensitive like the rest of search (reuse `text-normalize`). Filters combine (AND).

## Website

- **Task panel header:** a bookmark button beside Edit (outline / filled), tooltip "Bookmark this task" /
  "Remove bookmark". After bookmarking, a small popover offers "Add a note" (skippable). Keyboard reachable,
  aria-pressed.
- **Each comment** (and reply): "Bookmark" / "Remove bookmark" in its actions menu; a small filled bookmark
  mark next to a bookmarked comment's time.
- **Bookmarks page** `/bookmarks`, side-menu item "Bookmarks" under Workspace (icon: bookmark), also in the
  tablet icon rail and the phone menu:
  - top: search box (data-page-search so "/" focuses it), type chips All | Tasks | Comments, Project picker,
    status chips Open | Done | All, sort Newest | Due date;
  - rows: task bookmark = icon, key, title, project, due, status; comment bookmark = comment icon, author, task
    key, date, snippet; note line under either (Add note / edit inline / clear); Remove (with Undo toast);
  - click opens the task panel; a comment bookmark scrolls the panel to that comment and highlights it briefly;
  - empty state explains how to bookmark; "no matches" state for search/filters; loading skeleton; errors with
    Retry; works at phone width (installed website) and tablet.
- React Query: bookmarks list + per-task ids; bookmarking updates both at once (optimistic, rolled back on
  error). Other tabs/devices see changes on their next refresh/focus (no live socket needed).

## Constraints

- Website-only release (`release.mjs --web-only`), one migration (deploy runs it), test-first, existing gates
  (tsc -b, all tests, clean Hostinger-style build), ask before push, malware check before push.
- No real client names in tests or seed data (Contoso / Fabrikam / Northwind, Acme in code examples).
- MySQL and MariaDB both pass the repository tests.

## Approaches considered

1. **Server table + website (chosen).** Syncs everywhere the website runs, private by query, survives
   devices.
2. Reuse task watchers — rejected: watching means notifications and can't point at a comment.
3. Browser storage only — rejected: no sync between computer and phone, lost on clearing the browser.

## Settled after the builder check (my calls, 29 Nov — not owner decisions)

1. **Company picker:** the Bookmarks page follows the picked company like every other page (same scope as
   search: `search-scope.ts`). When the person has bookmarks in other companies, a quiet line says
   "N more in other companies" (no titles).
2. **1,000 limit:** counts every bookmark the person has stored (one cheap count), hidden ones included. The
   refusal says so plainly. Bookmarks on projects the person has lost access to for good are rare; not worth a
   full visibility query on every create.
3. **Status filter:** Done = the task's column is in the DONE category; Open = every other category. Tasks in
   archived projects follow the same rule as elsewhere (shown read-only where the site shows them).
4. **Opening a comment bookmark:** add a `comment=<id>` deep-link parameter beside `task=`; the panel opens the
   task, expands the thread or loads more until that comment is shown, scrolls to it and highlights it ~2 s.
   If it can't be found (deleted meanwhile), the panel opens normally with a small "That comment is no longer
   available" note.
5. **Reply under a deleted parent:** follows what the task panel shows — if the panel still shows the reply,
   it stays bookmarkable and listed; if not, it is hidden like a deleted comment.
6. **Comment visibility for staff:** exactly the panel's rules (staff see team and client comments); no extra
   per-role rule.
7. **Sort by due date:** a comment bookmark uses its task's due date; no due date sorts last; ties by newest
   bookmarked. Paging uses a compound cursor (or offset, the builder's choice).
8. **Entry points:** only the task panel header and each comment's actions (no board card, command palette or
   menus elsewhere in this release).

## Left to the builder

Exact component split, the unique-key technique on both databases, snippet extraction from the comment's
stored format, icons from the existing set, test file layout, the e2e script (bookmark a task and a comment,
search, each filter, note, remove/undo, lost access hides it, Recycle Bin hides and restore brings it back,
client account refused).
