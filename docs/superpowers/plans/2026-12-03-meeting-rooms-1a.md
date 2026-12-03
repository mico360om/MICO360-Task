# Meeting Rooms Stage 1a Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rooms and room bookings in MICO360 Tasks: admins set up buildings and rooms, organizers pick a room in the meeting form (single and repeating), staff find and book rooms on a Rooms page, and two people can never hold the same room at the same time.

**Architecture:** A new backend module `modules/rooms` (Prisma service like `modules/bookmarks`, route file, pure rules file) owns buildings, rooms and bookings. Meetings get an optional `roomId`; after every meeting write (and in the daily series job) the meeting routes call `rooms.reconcile(meetingIds)`, which brings each meeting's booking in line under a row lock on the room. The website adds Admin › Rooms, a Rooms page and a Room picker in `MeetingFormModal`.

**Tech Stack:** Fastify 5, Prisma (MySQL + MariaDB 11.8), zod, vitest; React 18, React Query, React Router 7, Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-03-meeting-rooms-design.md` (v2) — stage 1a and "Booking rules" 1–11 (rules 3's draft reminder and 9's check-in belong to 1b/2 and are not built here).

Not in 1a (ruling, reported to the owner): the room photo moves to 1b with the other room settings.

Work copy: `D:/mico-release/wt-rooms`, branch `feat/meeting-rooms` (from v1.27.1). Paths below are under `Web Portal/`.

## Global Constraints
- Staff only: client accounts never see or book rooms; every new route is listed in `backend/src/modules/companies/route-classes.ts` as staff-only.
- Buildings, rooms: managed by **administrators only** (`roles` includes `ADMIN`).
- A booking always has an end. Default length when none is given: the room's `defaultLength` (60 minutes unless set).
- Holding statuses: `PENDING`, `CONFIRMED`, `CHECKED_IN`. Not holding: `RELEASED`, `ENDED_EARLY`, `CANCELLED`, `DECLINED`, `CLASH`.
- Buffer (`bufferMinutes`, default 0 in 1a; editable in 1b) applies before and after each holding booking when checking availability.
- Times are stored UTC; a building's `timeZone` defaults to the server's `COMPANY_TIMEZONE`; UI shows 12-hour time.
- Picking a room sets the meeting's `location` to `"<room name> · <building name>"` (so emails, reminders, the meeting page and minutes PDF show it with no extra work); removing the room leaves `location` as it was.
- Plain-English UI copy; no real client names (demo: Contoso/Fabrikam/Northwind).
- Every DB test runs on MySQL (3306) and MariaDB (3307).
- CHANGELOG: entries under `[Unreleased]` → New features, in plain words.

## Review Focus
1. Two saves for the same room and time at the same moment → exactly one holds it, the other gets 409 `ROOM_TAKEN` (Task 3 parallel test).
2. An invited editor (not an organizer) moves a meeting with a room to a time the room is taken → save refused with 409 and nothing changes; the room is never dropped silently (Task 5 route test).
3. Daily series top-up creates a date whose room is taken → that meeting is created, its booking is `CLASH`, and the organizer gets one bell listing all clashing dates (Task 4 DB test).
4. A meeting with a room and no end time → server fills `endAt = startAt + defaultLength`; a meeting without a room keeps a null end (Task 5 route test).
5. A room shared with "all" vs a list of companies vs not shared → only staff of those companies can see/book it; a not-bookable room never appears in the picker (Task 2 rules test).

---

### Task 1: Database — buildings, rooms, bookings, meeting room link

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261203010000_meeting_rooms/migration.sql`

**Interfaces:**
- Produces Prisma models `Building`, `Room`, `RoomBooking`, enum `RoomBookingStatus`, and `Meeting.roomId` / `Meeting.room` / `Meeting.roomBooking`.

- [ ] **Step 1: Add the models**
  - `Building` (`buildings`): `id` cuid, `companyId` (→ Company, Cascade), `name` VarChar(120), `timeZone` VarChar(64)?, `createdAt`, `updatedAt`; `@@unique([companyId, name])`.
  - `Room` (`rooms`): `id`, `companyId` (→ Company, Cascade), `buildingId` (→ Building, Restrict), `name` VarChar(120), `floor` VarChar(60)?, `capacity` Int?, `equipment` Json (string array, default `[]`), `colour` VarChar(9)?, `bookable` Boolean default true, `defaultLength` Int default 60, `bufferMinutes` Int default 0, `sharedWith` Json? (null = own company only, `"all"`, or company id array), `archivedAt` DateTime?, `createdAt`, `updatedAt`; `@@unique([buildingId, name])`, `@@index([companyId])`.
  - `RoomBooking` (`room_bookings`): `id`, `roomId` (→ Room, Cascade), `meetingId` String? `@unique` (→ Meeting, **Cascade**), `title` VarChar(200)?, `organizerId` (→ User), `createdById` (→ User), `startAt`, `endAt`, `status RoomBookingStatus` default CONFIRMED, `clashNote` VarChar(300)?, `createdAt`, `updatedAt`; `@@index([roomId, startAt, endAt])`, `@@index([organizerId, startAt])`.
  - `Meeting`: `roomId String?` (→ Room, SetNull), `@@index([roomId])`.
- [ ] **Step 2:** Write the migration SQL by hand in the repo's style (see `20261202010000_meeting_coedit`), then `npx prisma migrate deploy` against `mico360_t_rooms` (copy of `mico360_audit`) on 3306 and `npx prisma generate`. Expected: "All migrations have been successfully applied".
- [ ] **Step 3:** `npx tsc --noEmit -p tsconfig.json` → exit 0. Commit: `Rooms: buildings, rooms, bookings and the meeting room link (schema)`.

### Task 2: Booking rules (pure) — availability, who may book, defaults

**Files:**
- Create: `backend/src/modules/rooms/room-rules.ts`, `backend/src/modules/rooms/room-rules.test.ts`

**Interfaces:**
- Produces:
  - `HOLDING: ReadonlySet<RoomBookingStatus>`
  - `overlaps(a: {startAt: Date; endAt: Date}, b: {startAt: Date; endAt: Date}, bufferMinutes: number): boolean` — touching ends (10:00–11:00 vs 11:00–12:00) do not overlap with buffer 0; with buffer 15 they do.
  - `canBookRoom(room: {companyId: string; sharedWith: unknown; bookable: boolean; archivedAt: Date | null}, viewer: {roles: string[]; companyIds: string[] | null}): boolean` — admin always (unless archived); `companyIds === null` means all.
  - `bookingEnd(startAt: Date, endAt: Date | null, defaultLength: number): Date`
  - `roomLabel(room: {name: string}, building: {name: string}): string` → `"Room 3 · HQ"`.
  - `validateSlot(startAt: Date, endAt: Date): string | null` — end after start; at most 24 h → message or null.

- [ ] **Step 1: Write the failing tests** — `overlaps` (touching, buffer, contained, disjoint), `canBookRoom` (own company, `"all"`, list, not listed, not bookable, archived, admin), `bookingEnd` (null end → +60; given end kept), `roomLabel`, `validateSlot` (end = start → "The end time must be after the start time.", 25 h → "A room can be booked for up to 24 hours.").
- [ ] **Step 2:** `npx vitest run src/modules/rooms/room-rules.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement in `room-rules.ts`.
- [ ] **Step 4:** Same command → PASS. Commit: `Rooms: booking rules`.

### Task 3: Rooms service — admin set-up, availability, safe booking write

**Files:**
- Create: `backend/src/modules/rooms/rooms.ts`, `backend/tests/integration/rooms.test.ts`

**Interfaces:**
- Consumes: Task 1 models; Task 2 functions.
- Produces `createRooms(deps: RoomDeps): Rooms` with
  - `RoomDeps = { prisma: PrismaClient; companyIdsOf(userId: string, roles: string[]): Promise<string[] | null>; timeZone: string; notify?(userId: string, n: {title: string; body: string; link: string}): Promise<void>; now?(): Date }`
  - `RoomViewer = { id: string; roles: string[] }`
  - Admin: `listBuildings(v)`, `saveBuilding(v, input: {id?; companyId; name; timeZone?})`, `deleteBuilding(v, id)` (refused with ConflictError "Move or remove this building's rooms first." while it has rooms), `listRooms(v, {includeArchived?})`, `saveRoom(v, input: RoomInput)`, `archiveRoom(v, id, archived: boolean)`. Non-admin → ForbiddenError.
  - `RoomInput = { id?; companyId; buildingId; name; floor?; capacity?; equipment?: string[]; colour?; bookable?; defaultLength?; bufferMinutes?; sharedWith?: null | 'all' | string[] }`
  - Staff: `bookableRooms(v): Promise<RoomOption[]>`, `availability(v, {startAt; endAt; excludeMeetingId?; excludeBookingId?}): Promise<Array<RoomOption & {free: boolean; busyWith: string | null}>>` (`busyWith` = "Booked 10:00–11:00", never another person's title), `day(v, {date: 'YYYY-MM-DD'; buildingId?}): Promise<{rooms: RoomOption[]; bookings: DayBooking[]}>` (titles shown only for meetings/bookings the viewer may see; else "Booked"), `mine(v): Promise<DayBooking[]>` (upcoming, holding).
  - `book(v, {roomId; startAt; endAt; title}): Promise<DayBooking>` — room-only booking.
  - `cancelBooking(v, id)` — the booker, organizer or admin; others ForbiddenError.
  - `RoomOption = { id; name; label; buildingId; buildingName; floor; capacity; equipment: string[]; colour; defaultLength; timeZone }`
  - Internal `holdSlot(tx, roomId, slot, ignore: {meetingId?; bookingId?})` — inside `prisma.$transaction`: `SELECT id FROM rooms WHERE id = ? FOR UPDATE` (`tx.$queryRaw`), then reads holding bookings of that room that overlap (with buffer) and throws `RoomTakenError` (409, code `ROOM_TAKEN`, message `"<room label> was just booked by someone else — pick another time or room."`) when any.

- [ ] **Step 1: Write the failing DB tests** (`rooms.test.ts`, world helpers like `batch4aWorld`, users `@rooms.test`, cleanup in afterAll):
  - admin creates a building + room; employee gets ForbiddenError on `saveRoom`; building with rooms can't be deleted.
  - `bookableRooms`: employee of company A sees A's rooms and a B room shared `"all"`; not B's unshared room; not a `bookable:false` room.
  - `book` then `availability` at an overlapping time → that room `free:false`, `busyWith` "Booked 10:00–11:00" (building time zone `Asia/Muscat`).
  - **Parallel:** `Promise.allSettled` of two `book` calls, same room, overlapping slots → one fulfilled, one rejected with `ROOM_TAKEN`; the table holds exactly one holding booking.
  - buffer 15: a booking 11:00–12:00 after one ending 10:50 → `ROOM_TAKEN`.
  - `cancelBooking` by another employee → ForbiddenError; by the booker → status CANCELLED and the slot is free again.
- [ ] **Step 2:** `npm run test:db -- tests/integration/rooms.test.ts` (TEST_DATABASE_URL → 3306) → FAIL.
- [ ] **Step 3:** Implement `rooms.ts` (`RoomTakenError` exported; add to `lib/http-errors` mapping if a 409 class with a custom code isn't already supported — reuse `ConflictError` with `code: 'ROOM_TAKEN'` if it accepts one).
- [ ] **Step 4:** Run on 3306 and on 3307 → PASS both. Commit: `Rooms: set-up, availability and a booking write that can't double-book`.

### Task 4: Meetings follow their room — reconcile + series

**Files:**
- Modify: `backend/src/modules/rooms/rooms.ts` (add `reconcile`, `checkMeetingSlot`, `applyRoomToMeeting`)
- Modify: `backend/src/modules/meetings/meeting-series-service.ts` (`DETAIL_FIELDS` + `createAt` copy `roomId`)
- Modify: `backend/src/modules/meetings/meeting-repository.ts`, `prisma-meeting-repository.ts` (`roomId` on record/create/update)
- Test: `backend/tests/integration/rooms-meetings.test.ts`, `backend/src/modules/meetings/meeting-series-service.test.ts` (roomId copied)

**Interfaces:**
- Produces on `Rooms`:
  - `reconcile(meetingIds: string[]): Promise<{ clashes: Array<{meetingId: string; startAt: Date; roomLabel: string}> }>` — for each meeting: no `roomId` / CANCELLED / deleted → its booking (if any) CANCELLED; ended meetings (endAt < now) untouched; otherwise upsert the booking to the meeting's `[startAt, bookingEnd(...)]` with organizerId; if the slot is taken → booking status `CLASH`, `clashNote` "Room 3 · HQ was booked by someone else for this time." Each meeting in its own transaction via `holdSlot`. When any clashes are found it calls `notify` **once per organizer** with title "Some meetings have no room" and a body listing the dates.
  - `checkMeetingSlot(meeting: {id: string; roomId: string | null}, startAt: Date, endAt: Date | null): Promise<void>` — throws `RoomTakenError` when the meeting's room is held by another booking at the new time; no-op without a room.
  - `applyRoomToMeeting(v: RoomViewer, roomId: string | null, startAt: Date, endAt: Date | null): Promise<{ roomId: string | null; location?: string; endAt: Date | null }>` — validates `canBookRoom` (ForbiddenError "You can't book this room."), fills `endAt` with `bookingEnd`, returns `location = roomLabel`.
  - `reconcileUpcomingWithRooms(): Promise<void>` — reconcile every meeting with a room starting from now (for the daily job).

- [ ] **Step 1: Failing tests** (DB): a meeting with a room gets a CONFIRMED booking; moving it moves the booking; removing the room / cancelling the meeting → CANCELLED; deleting the meeting removes the booking; a second meeting at the same time in the same room → its booking `CLASH` and one notify call for its organizer with both clashing dates when two clash; `checkMeetingSlot` throws `ROOM_TAKEN` for a taken slot and passes for the meeting's own current slot. Unit: series `createAt` copies `roomId` from the template.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run on 3306 + 3307 and `npx vitest run src/modules/meetings` → PASS.
- [ ] **Step 5:** Commit: `Rooms: a meeting's booking follows the meeting, repeats included`.

### Task 5: Routes — rooms API and the meeting routes hook

**Files:**
- Create: `backend/src/modules/rooms/room-routes.ts`, `backend/src/modules/rooms/room-routes.test.ts`
- Modify: `backend/src/app.ts` (dep `rooms?: Rooms`, register), `backend/src/server.ts` (wire `createRooms` with `companyAccess.activeCompanyIds`, `companyTz`, the bell notifier; call `rooms.reconcileUpcomingWithRooms()` after the series daily `extendAll`), `backend/src/modules/companies/route-classes.ts`, `backend/src/modules/meetings/meeting-routes.ts`, `backend/src/modules/meetings/meeting-routes.test.ts` (or a new `meeting-rooms-routes.test.ts`)

**Interfaces:**
- Routes (all `guard.authenticate`, staff only):
  - `GET /rooms` → `bookableRooms`; `GET /rooms/availability?startAt&endAt&meetingId?` ; `GET /rooms/day?date&buildingId?`; `GET /room-bookings/mine`; `POST /room-bookings {roomId,startAt,endAt,title}` → 201; `DELETE /room-bookings/:id` → 204.
  - Admin: `GET/POST /admin/buildings`, `PATCH/DELETE /admin/buildings/:id`, `GET/POST /admin/rooms`, `PATCH /admin/rooms/:id` (incl. `archived: boolean`).
- Meeting routes (`MeetingRouteDeps.rooms?: Pick<Rooms,'reconcile'|'checkMeetingSlot'|'applyRoomToMeeting'>`):
  - create/update bodies accept `roomId: string | null`; `roomId` joins `cannotManageFields` (editors can't change it).
  - On save with a room: `applyRoomToMeeting` → sets `endAt`/`location`; single-meeting PUT and POST call `checkMeetingSlot` before writing (409 `ROOM_TAKEN` reaches the client, nothing saved).
  - After POST, PUT (any scope), cancel, delete, duplicate, series start: `rooms.reconcile(ids)` with the meeting id plus the series' later meeting ids; the response gains `roomClashes: Array<{meetingId; startAt}>` when any.
  - Meeting payloads include `room: { id, label } | null` and `roomBooking: { status, clashNote } | null`.
  - History: a room change is recorded as `room` old label → new label (meeting-history `detailChanges` gets a `room` field).

- [ ] **Step 1: Failing route tests:** signed out → 401 on every rooms route; employee on `/admin/rooms` → 403; client account → refused (route class); `POST /room-bookings` passes the body through; ROOM_TAKEN → 409 `{error:{code:'ROOM_TAKEN'}}`; meeting PUT by an invited editor changing `roomId` → 403; meeting PUT moving time into a taken slot → 409 and the meeting service's update not called; POST meeting with `roomId` and no `endAt` → saved `endAt` = start + 60 min and `location` "Room 3 · HQ"; POST without a room and no end → `endAt` null.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `npx vitest run` (whole backend) + `npx tsc --noEmit -p tsconfig.json` → green.
- [ ] **Step 5:** Commit: `Rooms: API, meeting saves keep their room, daily job books repeats`.

### Task 6: Website — Admin › Rooms

**Files:**
- Create: `frontend/src/api/rooms.ts`, `frontend/src/pages/AdminRoomsPage.tsx`, `frontend/src/pages/AdminRoomsPage.test.tsx`, `frontend/src/components/rooms/RoomEditDialog.tsx`, `frontend/src/components/rooms/BuildingEditDialog.tsx`
- Modify: `frontend/src/App.tsx` (`/admin/rooms` inside `AdminSettingsRoute`), `frontend/src/components/Sidebar.tsx` (Admin menu "Rooms", after "Guest contacts"), `frontend/src/lib/page-meta.ts` (`'/admin/rooms': 'Rooms'`)

**Interfaces:**
- Produces `api/rooms.ts`: types `RoomOption`, `DayBooking`, `Building`, `AdminRoom`, `RoomAvailability`; functions `roomsApi.{list, availability, day, mine, book, cancel, admin.{buildings, saveBuilding, deleteBuilding, rooms, saveRoom, archiveRoom}}`.

- [ ] **Step 1: Failing test:** the page lists buildings with their rooms (name, floor, capacity, "Not bookable" badge); "Add room" opens the dialog with Building required, Capacity number, Equipment chips, Shared with (Only this company / All companies / Chosen companies), Default length (minutes, default 60); saving calls `saveRoom` with those fields; deleting a building with rooms shows the server's message.
- [ ] **Step 2–4:** fail → implement (reuse `Dialog`, `FieldLabel`, `fieldClass`, `Toggle`, company list from the companies API) → pass (`npx vitest run src/pages/AdminRoomsPage.test.tsx`).
- [ ] **Step 5:** Commit: `Rooms: Admin › Rooms page`.

### Task 7: Website — Room picker in the meeting form

**Files:**
- Create: `frontend/src/components/meeting/RoomPicker.tsx`, `frontend/src/components/meeting/RoomPicker.test.tsx`
- Modify: `frontend/src/components/MeetingFormModal.tsx`, `frontend/src/api/meetings.ts` (`roomId`, `room`, `roomBooking`, `roomClashes`), `frontend/src/pages/MeetingDetailPage.tsx` (room line + "No room" notice with "Pick another room")
- Test: `frontend/src/components/MeetingFormModal.rooms.test.tsx`

**Interfaces:**
- `RoomPicker({ value, startAt, endAt, meetingId, attendeeCount, disabled, onChange(roomId: string | null, room: RoomOption | null) })` — a select-like list from `roomsApi.availability`, each row: label, capacity ("8 seats", amber "Too small for 10 people" when capacity < attendeeCount), Free / "Booked 10:00–11:00" (busy rows disabled unless it is the meeting's own current room); "No room" option first.

- [ ] **Step 1: Failing tests:** picker shows free/busy and capacity warning; picking a room fills Location with the label and, when Ends is empty, sets Ends to start + defaultLength; with a room chosen an empty Ends shows "A meeting with a room needs an end time."; `limited` (editor) shows the room read-only; a 409 `ROOM_TAKEN` on save shows the server message in the form's error line and keeps the form open; a save response with `roomClashes` shows a "These dates have no room" list (date + "Pick a room" link to that meeting).
- [ ] **Step 2–4:** fail → implement → pass (`npx vitest run src/components/meeting/RoomPicker.test.tsx src/components/MeetingFormModal.rooms.test.tsx`, plus the existing `MeetingFormModal.*.test.tsx`).
- [ ] **Step 5:** Commit: `Rooms: pick a room in the meeting form`.

### Task 8: Website — Rooms page (find, timeline, book, my bookings, make it a meeting)

**Files:**
- Create: `frontend/src/pages/RoomsPage.tsx`, `frontend/src/pages/RoomsPage.test.tsx`
- Modify: `frontend/src/App.tsx` (`/rooms`), `frontend/src/components/Sidebar.tsx` (staff menu "Rooms" under Meetings), `frontend/src/lib/page-meta.ts`, `frontend/src/components/MeetingFormModal.tsx` (`prefill.roomId` + `fromBookingId`)

- [ ] **Step 1: Failing tests:** date picker (today default) + building filter + "Free now" filter; a timeline row per room 7:00 AM–8:00 PM in the building's time zone with bookings as blocks ("Booked" for ones the viewer can't see); clicking a free slot opens "Book Room 3" (title, start, end prefilled 30 min) → `book`; "My bookings" tab lists upcoming with Cancel and "Make it a meeting"; "Make it a meeting" opens `MeetingFormModal` with room/time/title prefilled, and after the meeting saves the room-only booking is cancelled (`cancel(id)`) so the meeting's own booking replaces it.
- [ ] **Step 2–4:** fail → implement → pass. On phone width (375px) the timeline scrolls inside its card; no page-level sideways scroll.
- [ ] **Step 5:** Commit: `Rooms: Rooms page to find and book rooms`.

### Task 9: Release gates, e2e, changelog

**Files:**
- Create: `D:/mico-release/audit-tools/rooms-e2e.mjs`
- Modify: `CHANGELOG.md`

- [ ] **Step 1:** e2e against a local server (`scratchpad/bm/start.mjs` pattern, DB `mico360_t_rooms`): admin adds building + 2 rooms → omar books Room 1 in a new meeting → sara sees it busy in the picker → sara's clashing save gets the message → a weekly series with one taken date shows the "no room" list → Rooms page shows the blocks → make-it-a-meeting → cancel frees the room; screens at 375 / 768 / 1280; no console errors.
- [ ] **Step 2:** Gates: backend `tsc` + `vitest`, frontend `tsc -b` + `vitest` + `check:size`, DB tests on 3306 + 3307, clean-clone production build.
- [ ] **Step 3:** CHANGELOG under `[Unreleased]` → New features: "Meeting rooms: administrators add buildings and rooms (Admin › Rooms); organizers pick a free room in the meeting form, including for repeating meetings (dates whose room is taken are listed to pick another); the new Rooms page shows each room's day and books a room on its own. A room can never be booked twice for the same time."
- [ ] **Step 4:** Commit `Changelog: meeting rooms`. Release as 1.28.0 only after the owner's go-ahead.
