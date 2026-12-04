# Door screen templates — implementation plan (4 Dec 2026)

Spec: `docs/superpowers/specs/2026-12-04-door-templates-design.md` (binding). Branch `feat/door-templates`.
Each task test-first (write the failing test, see it fail, make it pass, commit).

## Task 1 — Backend: data + template rules
- Migration `20261208020000_door_templates`: `rooms.doorTemplate VARCHAR(16) NULL` (null = follow the default).
- Site default in `system_settings` key `rooms.doorTemplateDefault` (absent = `classic`), like the other site settings
  (not in the generic settings API's allow-list: it has its own admin routes, audit and door ping).
- `modules/rooms/door-templates.ts`: `DOOR_TEMPLATES` (11 names), `normalizeTemplate` (unknown → classic),
  `effectiveTemplate(room, default)`, `readDefaultTemplate(prisma)`, and `createDoorTemplates({ prisma, audit, onRoomChanged })`:
  `overview(v)`, `setDefault(v, name)`, `setRoom(v, roomId, name|null)` — admins only, audited (module rooms), pings
  the door channel of every room (default) or the one room.
- Unit tests: `door-templates.test.ts` (normalise/effective, admin-only, audit, ping, unknown names refused).

## Task 2 — Backend: door data + routes
- `DoorStatus.template` (effective name), `room.equipment`, `room.floor`, `room.coverUrl`, `room.floorPlanUrl`.
- Routes (zod `.strict()`): `GET /admin/door-templates`, `PUT /admin/door-templates/default` `{ template }`,
  `PUT /admin/door-templates/rooms/:id` `{ template: name | null }`; `roomBody.doorTemplate` (Room Edit dialog), audited +
  pinged in `saveRoom` when it changes; `adminRow.doorTemplate`.
- Route tests + integration test `tests/integration/door-templates.int.test.ts` (both MySQL and MariaDB).

## Task 3 — Frontend: split DoorScreen into one controller + 11 layouts
- `components/rooms/door/`: `useDoorController` (clock, plan, buttons, start/run, PIN/QR/staff state — moved from
  DoorScreen unchanged), `DoorDialog` (PIN / Who are you? / QR modal), `door-parts` (logo, company badge, action bar,
  day bar, room drawing, equipment icons, offline badge), `door-kit.ts` (web-only helpers: state words, equipment
  icons, ring fraction) — `door-layout.ts` stays byte-identical to the app copy.
- `templates/*.tsx`: classic (today's look, orientation from the measured size), split, fullcolour, timeline, agenda,
  executive, clock, cards, photo, infoboard, ribbon. Root measures itself (ResizeObserver) → `orientation` and a
  `--u` unit (1% of the short side) so type and blocks scale 7"–13"; no whole-screen scroll; long titles truncate.
- `DoorScreen` = wrapper choosing the template (`template` prop, else `status.template`, unknown → classic); loaded
  lazily (`LazyDoorScreen`) by door page, preview and settings only.
- Tests: every template × landscape/portrait shows name, building, seats, clock/date, state word, meeting/Booked,
  organizer, time range, time left, upcoming times, actions; private titles never shown; old DoorScreen tests pass.

## Task 4 — Frontend: choosing
- System Settings card → `/admin/settings/door-screens` (`DoorScreensSettingsPage`, admin): gallery of 11 live
  previews (sample data or a chosen room's real data), landscape/portrait toggle, "Use for all rooms"; rooms table with
  per-room select ("Default (X)" or a template). Room Edit dialog → Door screen tab: the same select. Manage rooms
  Preview shows the effective template (status.template).

## Task 5 — Gates + visual check
- Backend tsc + vitest; integration on fresh MySQL 3306 + MariaDB 3307 DBs; frontend tsc -b, vitest, vite build,
  check:size (≤450 KB).
- Playwright shots: 11 × landscape 1280×800 / portrait 800×1280 × Free / In use / Private →
  `D:/mico-release/door-tpl-shots/`, plus a contact sheet of the 11 landscape Free + In use. Fix clipping.
