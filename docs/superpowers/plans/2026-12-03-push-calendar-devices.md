# Push, calendar feed, Your devices — plan

Design: `docs/superpowers/specs/2026-12-03-push-calendar-devices-design.md`. Test-first throughout: each test
written, seen failing, then made to pass.

## Stage 0 — schema
1. `schema.prisma`: `WebPushSubscription`, `CalendarFeed`, `EndedSession`; `DeviceToken.familyId`.
2. Migration `20261203010000_push_calendar_devices` from `prisma migrate diff --from-url <migrated test db>
   --to-schema-datamodel prisma/schema.prisma --script` (no `prisma format`).

## Stage 1 — Your devices (server)
1. `lib/user-agent.ts` + test: "Chrome on Windows", "Safari on iPhone", "MICO360 app on Android", fallback.
2. `token-service`: `issueTokens(user, { familyId, client })` saves UA/IP, access token carries `sid`;
   `issueAccessToken(user, sid)`; tests.
3. `auth-guard`: `sessionEnded(sid)` option, cached, `forgetSession`; `req.user.sid`; tests.
4. `modules/auth/devices/`: store (Prisma), service (list / signOut / signOutOthers / signOutAll), routes;
   unit tests with an in-memory store; DB test for the Prisma store on MySQL + MariaDB.
5. Realtime: `sid` on sockets, `session:<sid>` room, `disconnectSession`; `checkSession` refuses ended sids.
6. Auth routes pass `{ userAgent, ip }` at every sign-in and renewal.
7. Wiring in `server.ts` / `app.ts`; route classes.

## Stage 2 — Calendar feed (server)
1. `lib/ics.ts`: `buildIcsFeed` (all-day + timed events, PUBLISH, X-WR-CALNAME) + tests.
2. `modules/calendar-feed/`: secret helpers (hash, seal, constant-time), Prisma store (feed row, tasks,
   meetings in the window), service (get / make-or-reset / turn off / render), routes with a per-IP rate limit.
3. `loggedUrl` hides the feed secret; long-request warning uses it.
4. Unit tests + DB test of the store's queries.

## Stage 3 — Web Push (server)
1. `lib/web-push.ts`: VAPID key pair, JWT, `aes128gcm` encrypt, transport (404/410 → gone) + round-trip test.
2. `modules/web-push/`: VAPID store (system setting, sealed), subscription repository, service, routes, push
   sender for the fan-out; tests.
3. `push-fan-out`: FCM (optional) + Web Push behind the existing `PushSender` shape; server wiring.
4. Device sign-out removes the family's subscriptions and phone tokens; device-token register stores `sid`.

## Stage 4 — Website
1. `api/devices.ts`, `api/calendar-feed.ts`, `api/web-push.ts`.
2. `lib/web-push.ts` (browser): supported / state / turn on / turn off / resync, with an injectable world + tests.
3. `components/settings/YourDevices.tsx` (own + admin variant) + tests; in Settings and EditUserModal.
4. `components/settings/CalendarFeedSettings.tsx` + tests, in Calendar & dates.
5. `components/settings/WebPushSetting.tsx` in Notifications + `components/install/WebPushBanner.tsx` in the
   shell + tests.
6. `public/sw.js`: `push` and `notificationclick` + tests in `service-worker-file.test.ts`.
7. Sign out removes this device's subscription first.

## Stage 5 — Gates
- backend `tsc --noEmit -p tsconfig.json`, `vitest run`; frontend `tsc -b`, `vitest run`;
  `npm run build` (Web Portal) + `npm run check:size`;
- DB tests on fresh `mico360_t_pcddb` (MySQL 3306) and the same on MariaDB 3307;
- `D:/mico-release/audit-tools/pcd-e2e.mjs` against a local server on port 4815 (DB `mico360_t_pcd_e2e`, copied
  from `mico360_audit`), including a local push-service stand-in that decrypts what it receives.
- CHANGELOG `[Unreleased]` → New features / Security.
