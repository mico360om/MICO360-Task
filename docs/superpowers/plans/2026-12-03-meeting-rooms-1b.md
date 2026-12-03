# Meeting Rooms Stage 1b Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Per-room booking rules, administrator approvals, door settings, personal room PINs, door tablets (server side) with a web door screen, and the four room reports — on top of stage 1a (`feat/meeting-rooms`, 423dc5c4).

**Architecture:** Rules are pure functions in `modules/rooms/room-rules.ts` (hours/days, length, book-ahead, who may book) applied by `rooms.ts` wherever a booking is written (`book`, `holdForMeeting`, `reconcile`). Approvals, the sweep (auto-decline, auto-release, draft reminder, tablet offline), PINs, tablets and the door actions live in a new `modules/rooms/room-door.ts` (+ `room-approvals.ts`, `room-reports.ts`), sharing the room lock (`holdSlot`). Door routes are authenticated by a tablet's own device token (`X-Door-Token`, stored hashed) and get a new route class `device`. Live updates: socket.io handshake `auth.doorToken` joins `door:<roomId>`; every booking change of a room emits `door:changed`.

**Tech Stack:** Fastify 5, Prisma 5.22 (MySQL 8 + MariaDB 11.8), zod, vitest; React 18, React Query, React Router 7, Tailwind, socket.io-client, qrcode-generator.

**Spec:** `docs/superpowers/specs/2026-12-03-meeting-rooms-design.md` (v2) — Stage 1b, booking rules 3 (draft reminder), 6 (book-ahead), 8 (end early / extend), 9 (check-in / release).

Work copy: `D:/mico-release/wt-rooms`, branch `feat/meeting-rooms`. Paths below are under `Web Portal/`.

## Global Constraints
- Staff only; clients never see rooms. Every new staff route in `route-classes.ts`; door routes are class `device` (a paired tablet, no person's sign-in; `client-route-table` treats it like `public`: the session is never looked at).
- Rooms, tablets, approvals, reports: administrators only.
- Times shown in the building's time zone, 12-hour clock; plain English; demo names Contoso / Fabrikam / Northwind.
- Holding statuses stay `PENDING`, `CONFIRMED`, `CHECKED_IN`.
- Migration: new tables and columns only (`20261204010000_meeting_rooms_1b`).
- Every DB test on MySQL 3306 and MariaDB 3307 (`mico360_t_rooms1b`).

## Rulings (decided here, reported to the owner)
1. A room PIN is **made by the server** (6 digits, shown once, "Make a new PIN") and kept as a keyed hash (HMAC-SHA256 with a key derived from the server secret), unique — so the door can tell whose PIN it is in one look-up and nobody can probe others' PINs by choosing one. Rotating `JWT_ACCESS_SECRET` without `SECRETS_ENCRYPTION_KEY` makes people make a new PIN.
2. Administrators skip "who may book" and approval (their bookings are confirmed); hours, days, length and book-ahead apply to everyone.
3. A repeat date that breaks the room's hours/days/length is handled like a taken date ("No room", listed to the organizer); a date beyond the book-ahead limit gets no booking yet and is booked by the daily job when it comes within the limit.
4. A booking moved to another time in an approval room needs approval again (unless an administrator organizes it).
5. Declined (or auto-declined) meeting bookings: the meeting gets "No room booked" like a clash; the notice shows the reason.
6. Door defaults for a room: Display only, identification PIN, grace 10 minutes, Private allowed.
7. Book now is not offered in a room that needs approval.
8. "Anyone at the door": a Book now is booked in the name of the administrator who added the tablet, titled "Booked at the door"; History records "at the door" with no person.
9. Check in, End early and Extend: only the meeting's organizers and invited staff (or the booker) by PIN/QR; Book now: anyone who may book the room.
10. Auto-release only in rooms with check-in turned on **and** a paired screen (else nobody could check in).
11. "Starting soon" = the next booking starts within 15 minutes.
12. Extend keeps to the room's hours; Book now keeps to hours/days but ignores minimum length and book-ahead.
13. One notification type (`MEETING_ROOM`) for every room notice (approvals, decisions, releases, tablets).
14. Door screen preview in Admin › Manage rooms shows the live screen read-only; actions are tried on a paired screen (`/door`), which works on any browser.
15. Who may book "by role" uses the account roles (Administrator / Employee).

## Tasks
### Task 1: Schema + migration
Room: `openFrom`, `openUntil` (minutes after midnight), `openDays` (Json weekdays 0–6), `minLength`, `maxLength`, `bookAheadDays`, `whoMayBook` ('everyone'|'people'|'roles'), `bookerIds`, `bookerRoles`, `needsApproval`, `doorBookNow`, `doorCheckIn`, `doorEndEarly`, `doorExtend`, `doorIdentify` ('PIN'|'ANYONE'|'QR'), `checkInGrace`, `privateAllowed`. Meeting: `roomPrivate`. RoomBooking: `private`, `atDoor`, `checkedInAt`, `freedAt`, `decidedById`, `decidedAt`, `declineReason`, `remindedAt`, index (status, startAt). New tables `room_pins`, `room_tablets`, `room_door_requests`. Generate with `prisma migrate diff`.
- [ ] Commit `Rooms 1b: rules, approvals, door and tablet tables (schema)`.

### Task 2: Rules (pure) — `room-rules.ts` + tests
`ruleProblem(rules, slot, {now, timeZone, ignoreAhead?, ignoreMin?})`, `mayBookByRule(room, viewer)` (folded into `canBookRoom`), `beyondBookAhead`, `doorState(bookings, now)`, `checkInOpen(booking, now, grace)`.

### Task 3: Rules + approvals in the service — DB tests
`book` / `holdForMeeting` / `reconcile` apply the rules; approval rooms make `PENDING`; admins told once. `approvals.list/decide` (approve, decline + reason → organizer bell + email, meeting "No room booked"). Deferred minors: clash bell in the building's zone, no bell for the organizer's own save, sharedWith ids checked, day view's visibility check batched.

### Task 4: PINs, tablets, door actions, sweep — DB tests
`room-door.ts`: `makePin`, tablets (create, pairing code 15 min, pair → token, revoke, heartbeat), `status(tablet)`, `act(tablet, {action, minutes, pin})` with PIN lock (5 wrong → 5 min per tablet), QR requests (`requestQr`, `describeQr`, `confirmQr`), `sweep()` (auto-decline at start, auto-release after grace, draft reminder, tablet offline → admin bell).

### Task 5: Routes, realtime, wiring
`room-routes.ts` additions (staff, admin, `/door/*`), realtime `doorToken` handshake + `broadcastToDoor`, server wiring (sweep every minute under the job lock), route classes (`device`), notification links.

### Task 6: Reports
`room-reports.ts`: usage, no-shows & releases, bookings list, tablet health; JSON + PDF + Excel under `/reports/rooms/*`.

### Task 7: Website
Room dialog rules + door settings; tablets dialog + door preview; Room approvals page; Profile room PIN; `/door` (pair + full-screen door screen with PIN pad / QR, "Reconnecting"); `/door/confirm/:token`; Private tick in the meeting form and booking dialog; Pending approval / declined notice; Reports › Rooms section; picker minors (current room kept, >24 h message).

### Task 8: Gates, e2e (`audit-tools/rooms-1b-e2e.mjs`), CHANGELOG.
