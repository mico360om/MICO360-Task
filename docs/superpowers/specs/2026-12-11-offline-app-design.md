# Offline app (installed PWA) — design

Date: 11 Dec 2026 · Owner request after v1.35.0 · Approach A chosen by the owner ("Go with A").

## Why

The website already installs on iOS and Android (since 1.23.30), but it shows only "You're offline"
without a connection. Three groups need it to keep working with poor or no signal:

- staff on a project site, checking and updating their tasks;
- managers in meetings, writing notes and action items;
- people travelling, reading and catching up on their work.

Success: after one sign-in and sync while online, someone with no signal can open the installed app,
read their work, and make their usual changes. Those changes reach the server once by itself when
the connection returns, and the person can always see what is waiting, what failed and what clashed.

## Owner decisions (11 Dec 2026)

| # | Question | Answer |
|---|----------|--------|
| 1 | Who works offline | Staff on site, managers in meetings, people travelling |
| 2 | Changes that work offline | Task updates; meeting notes; photos and files. Everything else stays online-only and is clearly marked |
| 3 | Clash (someone changed the same thing online) | Ask the person: their change is held and shown side by side; they choose "Keep mine" or "Keep theirs". Changes to different fields go through without asking |
| 4 | Data kept on the device | Everything the person can see, in all their companies |
| 5 | How long offline before locking | An admin sets it (System Settings). My call: choices 1 / 7 / 14 / 30 days / No limit; default 7 days |
| 6 | Which devices | Only the installed app (display-mode standalone). A normal browser tab keeps nothing offline, as today |
| 7 | Release | All at once, one minor release (web-only), after the full test pass |
| 8 | Time recorded for an offline change | When it was done on the phone (completedAt, history, KPIs, overdue). The server accepts the phone time only if it is not in the future and not before the person's last successful sync; otherwise it uses arrival time. History shows "made offline, sent <time>" |
| 9 | Installed app sign-in | Always stays signed in ("Keep me signed in" hidden in the installed app only; tabs keep the choice). Protected by the phone lock + admin time limit |
| 10 | Same meeting note edited offline and online | Show both: Keep mine / Keep theirs / Keep both (mine added as a new note just below theirs) |

## Goals

1. **The app opens offline.** An installed app that has synced once opens to the last screen and
   menu with no connection. Pages show the last synced data.
2. **Offline reading of everything the person can see.** Tasks (lists, My Tasks, boards, task
   details with checklists, comments, files list, history), projects and their pages, meetings
   (list, details, notes, action items, agenda), calendar, notifications, dashboard, chat
   (already has its own outbox), people/company lists the pages need.
3. **Offline changes, sent later, never twice:**
   - Tasks: create (exists), move (exists), status, title, description, dates, priority, assignees,
     tags/category, checklist add/tick/edit/delete, comments (add/edit), reply.
   - Meetings: Live notes add/edit, action items add/edit/tick, attendance (present/absent).
   - Photos and files: attach to a task or comment offline; uploaded when back online.
4. **Clashes flagged for review** with "Keep mine" / "Keep theirs" (field by field).
5. **Always visible state:** an offline indicator, "Last synced <time>", and a Sync panel listing
   pending, failed and clashing changes, with Retry / Discard / Resolve.
6. **Online-only features clearly marked** while offline: buttons disabled with "Needs internet",
   and pages that can't work offline show a short notice instead of an error.
7. **Isolation and wipe:** offline data is stored per person + company; another person signing in
   on the same device never sees it; sign-out wipes it; the admin time limit locks it.

## Non-goals

- Admin pages offline (Users, Companies, System Settings, AI, Error Log, Audit, Backups, Imports,
  Clients, Rooms admin, Reports, Learning Hub management): online-only, marked.
- MICO AI, AI drafting, search across the server, PDF/Excel exports, emails, room booking,
  approvals, merge, recycle bin, appreciations sending: online-only, marked. (Offline search
  only filters what is on the device: my call, cheap and useful.)
- Offline in a normal browser tab (owner: installed app only).
- The Android APK app and the Chrome extension (not changed).
- Encrypting the device copy with a password (no secret is available offline that an attacker
  holding the unlocked phone wouldn't also have; protection = device lock + time limit + wipe).

## Anti-goals (a failure even if it "works")

- A change made offline is lost, or sent twice, or silently overwrites a colleague's work.
- One person's or one company's data is shown to another person on the same device.
- An existing online feature behaves differently in a normal browser tab.
- The first sync makes the site slow for everyone (server load) or the phone unusable.

## Approaches considered

- **A. Extend what exists (chosen).** The installed app keeps its screens (service worker app
  shell); the React Query answers pages already use are saved to the device per person
  and restored on open; a background sync fetches everything the person can see; the existing
  offline queue (Idempotency-Key, per-owner, failed items kept) grows to the new changes; the
  server checks each change against the version the person saw. Pages are mostly unchanged.
- **B. Full local database + sync service.** Every page rewritten to read a device database kept in
  step by a sync protocol. Strongest offline model, but rewrites nearly every page, high risk to
  existing features, several times longer. Rejected.
- (Only-what-I-opened caching was ruled out by answer 4.)

## Design

### 1. Where the device copy lives

- **IndexedDB**, one database per person: `mico360-offline:<userId>`, holding everything in all of
  their companies (answer 4); the company picker filters on the device. (My call, from the builder
  check: one copy per person avoids the same task in two databases with two outboxes.) Company
  isolation: rows of a company the person loses are removed at the next sync. A small index record
  (`mico360-offline-index`) lists the databases on the device, for the wipe.
- Stores: `queries` (React Query cache entries: key → data, updatedAt), `outbox` (queued changes),
  `blobs` (photos/files waiting to upload), `meta` (lastSyncAt, lastOnlineCheckAt, schema version,
  app version).
- Only in the installed app: `matchMedia('(display-mode: standalone)')` (and iOS
  `navigator.standalone`). In a tab, nothing new is written; behaviour is exactly as today.
- `navigator.storage.persist()` is requested on first sync (helps Android/Chrome keep the data; iOS
  may still evict after ~7 days unused — the app then needs one online open to sync again; the
  owner has been told).
- The existing localStorage queues (`mico360.syncQueue`, chat outbox, inspection outbox) stay where
  they are (they already work and are tested); the new outbox uses IndexedDB because blobs and many
  items don't fit localStorage. The Sync panel reads all of them.

### 2. Opening offline (app shell)

- `public/sw.js` (v3): when a page can't be fetched, the worker answers with the cached app shell
  (`/index.html` + its hashed assets, kept at install/activate and after each update) instead of
  `/offline.html`. (Builder check: the worker can't tell a tab from the installed app on a
  navigation, so this applies to both. My call: in a tab the app then shows a full-page "You're
  offline — this page opens when you're back online" card and stores nothing; online, tabs behave
  exactly as today.) Online navigations stay network-first. The NEVER list
  is unchanged: the worker still never caches `/api/`, `/uploads/`, `/client/` (the device copy
  lives in IndexedDB, written by the page, not by the worker). KILL_SWITCH and `?nosw` stay.
- Lazy-loaded page chunks are pre-cached for the installed app (list taken from the build manifest)
  so every offline page can load.
- Sign-in state offline: the installed app always keeps the session (answer 9: remember=true,
  the box hidden there only); an expired access token while offline does not sign out — requests just
  wait (existing "pause" rule). Signing in for the first time needs a connection.

### 3. Saving and restoring data

- React Query persistence (`@tanstack/query-persist-client-core` with an IndexedDB persister,
  throttled ~2 s) for queries whose key is on an **allow list** (tasks, projects, meetings, calendar,
  notifications, dashboard, users-lite, companies-lite, categories, tags, chat). Admin/report/AI
  queries are never persisted. `buster` = app version + schema version (a new release with a changed
  shape drops the copy and re-syncs).
- On open: restore from the person+company database before the first render of data; pages render
  the restored data; when online they refetch as today.
- While offline, queries don't error: React Query `networkMode` for persisted keys becomes
  `offlineFirst`; a failed fetch with no connection keeps the cached data and shows the indicator.

### 4. Background sync of "everything I can see"

- New server endpoint `GET /api/v1/offline/snapshot?since=<cursor>` (auth required, same access
  rules as the normal list endpoints — it reuses the existing services, never its own filters):
  returns, for the person's visible scope, tasks (with checklists, assignees, tags, last N comments
  per task, file metadata — not file bytes), projects, meetings (past 90 days + upcoming, with notes,
  action items, attendees), calendar items, people lite list, and a `cursor`. With `since`, returns
  only rows changed since then plus ids removed/no longer visible (so lost access removes data from
  the device).
- Paged (e.g. 500 rows a page) and rate-limited per person; runs at open, on reconnect, and every
  10 minutes while the app is visible. Never on a normal tab.
- The client writes snapshot rows into the same React Query keys the pages use (by id and the list
  keys), so pages need no change. Where a page uses a list query with server-side filters, the
  offline copy answers it by filtering on the device (helper per list), used only when offline.
- File bytes are not pre-downloaded (storage). Files the person opened are kept (existing browser
  cache rules for `/uploads/` stay network-only → my call: offline shows the file name and "Needs
  internet to open", except photos the person attached offline, which are on the device).

### 5. Offline changes (outbox)

- One outbox per person (IndexedDB), FIFO per item, each entry:
  `{ id, kind, target (taskId/meetingId), payload, baseVersion | baseValues, idempotencyKey,
  queuedAt, attempts, state: pending|sending|failed|clash, lastError, blobIds[] }`.
- The page applies the change to its cached data at once (optimistic), marked "Waiting to send".
- Sending: on reconnect, on open, and when the page is visible; one at a time per target, in order;
  every request carries `Idempotency-Key`. Server change (builder check): `lib/idempotency.ts`
  today handles POST only and keeps answers 24 h; it is extended to PUT/PATCH/DELETE, and a
  request marked `X-Offline-Change: 1` keeps its answer for 35 days (or the admin limit + 5 days
  when longer; "No limit" = 90 days, and creates also carry a clientId unique key, so even an
  expired key can't duplicate a create). Each queued change also sends 'madeAt' (answer 8). A crash or a
  closed app mid-send just resends with the same key → no duplicates.
- Uploads: a queued photo/file is a blob in IndexedDB; it is uploaded first (idempotent upload
  route with the key), then the change that references it. Photos are shrunk on the device before
  saving (same limits as online; existing server shrink stays).
- Ids for things created offline (task, comment, checklist item, note, action item) are client ids
  (cuid) sent as `clientId`; new nullable `clientId` columns with a unique index per creator
  (migration; only chat has one today) let the server return the existing row on a resend, and the
  server returns the real id and returns the real id; later queued changes that point
  at the client id are rewritten before sending.
- Errors: no connection / 401 / 429 → pause, keep everything (existing rules). 403/404/422 → failed
  (kept for review, with plain words why). 409 version clash → clash (see 6).

### 6. Clashes

- Every offline edit records the **base values** of the fields it changes (what the person saw) and
  the task/meeting-note `version` (tasks already have `version`; meeting notes and action items get
  one — migration).
- Server, for these update routes: optional `base: { field: value }` in the body. For each changed
  field, if the current value ≠ the base value, the field is a clash; fields that match are applied.
  Answer 409 `EDIT_CONFLICT` with `{ clashes: [{ field, mine, theirs, changedBy, changedAt }],
  applied: [...] }`. With no `base` (online pages today), behaviour is unchanged.
- Assignees and tags have their own routes (add/remove/swap/replace). My call: they merge as adds
  and removes per person/tag (I add Omar, someone removes Sara → both happen); a clash only when
  the same person/tag was added on one side and removed on the other. The replace routes send
  `base` lists for that check.
- Meeting notes: notes and action items get `version` + `updatedAt` (migration). A note clash shows
  both versions with **Keep mine / Keep theirs / Keep both** (answer 10; both = mine added as a new
  note just below theirs).
- Status changes the server refuses or turns into something else are sent as normal: "needs
  approval" shows as waiting for approval, as online; a merged task → failed with "merged into #N";
  the next copy of a repeating task is made by the server when the change arrives (my call).
- Appending things never clash: new comments, new notes, new checklist items, new action items,
  new files. Ticking a checklist item clashes only if someone else changed that same item.
- Deleted/merged/no-longer-visible target → failed with "This task was deleted / merged into #N /
  you no longer have access", and Discard.
- In the Sync panel a clash shows the field, "Yours" and "Theirs (by Omar, 10:42)" side by side with
  **Keep mine** (resend with the new base = theirs) and **Keep theirs** (drop mine). Until resolved,
  the task shows a "Needs your review" badge; later queued changes to the same task wait behind it.

### 7. What people see

- **Top bar indicator** (installed app only, plus the existing online/offline notice in tabs):
  - Online and synced: nothing extra, or a small cloud tick; tap → Sync panel.
  - Offline: "Offline · last synced 10:42" chip.
  - Waiting: "3 waiting to send"; Failed/Clash: red/amber chip "1 needs review".
- **Sync panel** (from the chip and the account menu): Last synced time + Sync now; groups Waiting,
  Needs review (clashes), Failed (Retry / Discard), Sent recently (last 20, then cleared); each row
  says what and where ("Comment on #482 Pump check").
- **Online-only features**: disabled buttons with tooltip/line "Needs internet"; online-only pages
  show a card "This page needs internet. You're offline — it opens when you're back online."
- **Locked**: after the admin time limit without reaching the server: "Your offline copy is locked
  — connect to the internet to keep working." Data stays on the device, unsent changes kept and
  sent after the next sign-in; reading is blocked until a successful server check.

### 8. Isolation, wipe, limit

- Data read/written only in the signed-in person's own database; the company picker filters on the device.
- **Sign out (user)**: delete every offline database of that person, their blobs, persisted cache,
  and (as today) their queued changes — with a warning first if anything is unsent ("3 changes
  haven't been sent. Sign out anyway?"). Expired/remote sign-out keeps the outbox (existing rule)
  but blocks reading.
- **Another person signs in** on the device: they get their own database; the previous person's is
  untouched but unreadable to them.
- **Server says the person is disabled/removed or the session was ended everywhere** → wipe that
  person's databases.
- **Admin setting** `offline.maxDays` (System Settings → Security or Installed app): 1 / 7 / 14 /
  30 / No limit, default 7; sent to the app in the existing settings/config read and stored in meta.
  An admin can also switch offline off entirely (my call: an "Allow offline use in the installed app"
  switch, default on) — off wipes device copies at the next online open.

### 9. Testing

- Unit tests for the outbox, clash merge, id rewriting, isolation, wipe, limit, filters; server
  route tests for `base`/409 and snapshot access rules (DB suites on MySQL + MariaDB).
- e2e (Playwright, Chromium "installed" mode via `display-mode` emulation + offline toggling):
  sync, go offline, reload, read, edit, close/reopen, come back online, check the server once,
  clash flow, sign-out wipe, second user on same device, limit lock.
- Android emulator (installed from Chrome): airplane mode, app restart, interrupted connection
  (toggling network mid-send). A real Android phone if the owner connects one.
- **Real iPhone: the owner** (this PC can't run iOS) — a short checklist will be given.
- Full existing battery: unit, DB suites, existing e2e, to show online features are unchanged.

## Constraints

- Plain-English wording; no real client names in samples (Contoso/Fabrikam/Northwind).
- Live DB is MariaDB 11.8.9; migrations must run on MySQL and MariaDB.
- Web-only release (Android app version unchanged); minor version.
- No push without the owner's OK; malware check before push.

## Left to the builder

- Exact page split of the snapshot and the device-side filters per list.
- Which UI library pieces for the chip and panel (reuse existing Sheet/Dialog, StatusChip).
- Throttle/limits numbers (page size, 10-minute interval) may be tuned after measuring.
