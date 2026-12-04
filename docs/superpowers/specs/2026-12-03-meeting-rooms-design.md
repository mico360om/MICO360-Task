# Meeting Room Management — plan v2 (not yet approved for building)

Owner request (3 Dec 2026): Meeting Room Management as a module of MICO360 Tasks — same users, companies,
roles, permissions and sign-in; rooms picked in the Meetings/MOM form; changes and cancellations update the
booking and the door tablet; a tablet app on the same backend showing live availability, meeting details and
booking status; administrators manage rooms, tablets, booking rules and reports inside Tasks.

v2 (3 Dec, after a review against the code): adds the booking rules the first draft left open (meetings
without an end time, drafts, repeats created later by the daily job, two people booking at once, who may
change a room), splits stage 1 into two releases, and makes the tablet realistic (true kiosk lock, no signed
APK yet). Changes from v1 are marked **(v2)**.

## Owner decisions (3 Dec 2026)
| Topic | Decision |
|---|---|
| Door tablet | A **native Android app** |
| Which app | A **separate "MICO360 Room Display" app** (not a mode of the Tasks app): paired to one room with a code from the admin page, no staff sign-in, starts on boot, stays awake, hides system bars |
| Door actions | **All configurable by an admin per room**: Book now · Check in + auto-release · End early / Extend · or Display only |
| Who taps | **Configurable per room**: personal PIN · anyone at the door · QR scanned with the signed-in phone |
| Room ownership | **Each room belongs to one company** (+ building/floor), **can be shared** with chosen companies or all |
| Building companies (1.29, owner 4 Dec) | **A building is in several companies, or "All companies"** (also ones added later), editable. **Rooms follow the building**: staff of any of its companies may book; Edit room can limit one room to some of the building's companies (never others). `building_companies` + `buildings.allCompanies`; `rooms.companyLimit` (null = follow); `buildings.companyId` = home company; `rooms.sharedWith` kept unread. Migration 20261206010000 keeps exactly who could book each room. |
| Rules (per room) | **Hours & length limits** · **buffer between meetings** · **who may book** · **approval needed** |
| Bookings | **Both**: the room picked in the meeting form (the booking follows the meeting) and **room-only bookings** from a Rooms page / "Book now" (can become a meeting later) |
| Tablet privacy | **Title + organizer + times + rest of today; a "Private" tick shows only "Booked"** |
| Reports | **Room usage** · **No-shows & releases** · **Bookings list** · **Tablet health** (online/last seen/battery/version + offline alert) |
| Managers | **Administrators only** (they also approve bookings for approval rooms) |
| Repeating meetings | **Show clashes, book the rest** (each clashing date offers a free room; unbooked dates marked) |
| Order | **Right after the go-live review**: stage 1 (website + server) → stage 2 (tablet app) → then MOM import → push/calendar/devices → Excel import |

## What the code already gives us (checked 3 Dec) (v2)
- `Meeting` has `startAt`, an **optional** `endAt`, `location`, `onlineLink`, `timeZone`, `status`
  (DRAFT / SCHEDULED / IN_PROGRESS / COMPLETED / CANCELLED) and `companyId`.
- Repeating meetings are created **about three months / 26 meetings ahead and topped up by a daily job**
  (`meeting-series-service.ts`); single-meeting and "this and later" series edits exist.
- 1.26.0 access levels: `canManageMeeting` (organizers, co-organizers, creator, project manager, admin) and
  `canEditMeeting` (plus invited employees); meeting History in the audit log.
- socket.io live channel, bell notifications, email, Error log, the PDF/Excel report pattern, a server sweep
  with a lease (used by reminders/digests).
- `DeviceToken` exists but belongs to a person (push); a tablet needs its own kind of token.
- Android app: Expo 51 / React Native 0.74 with EAS config; signing blocked on the keystore password.

## Approaches
- **A. Rooms + bookings in the Tasks server, one booking per meeting occurrence (chosen).** New tables
  (buildings, rooms, room rules, bookings, tablets, tablet events); a booking points at a meeting when it has
  one, so moving, repeating or cancelling a meeting moves/cancels its booking in the same database
  transaction; the live channel tells paired tablets. People, companies, roles, sign-in, audit log, Error log,
  PDF/Excel exports are reused.
- B. Room = a special attendee of the meeting — fewer tables but no room-only bookings, rules or tablets. Rejected.
- C. A separate room service — duplicates users/companies/auth. Rejected (owner: "within the existing system").

## Booking rules the system follows (v2)
1. **A room booking always has an end.** Picking a room makes "Ends" required (default: start + the room's
   default length, 60 min). Meetings without a room keep the optional end, as today.
2. **One booking per meeting occurrence.** Statuses: Pending approval, Confirmed, Checked in, Released
   (no-show), Ended early, Cancelled, Declined. Only Pending, Confirmed and Checked in hold the room.
3. **Drafts hold the room too** (otherwise someone takes it while the agenda is being written). A draft
   starting within 24 hours gets a bell reminder to the organizer to send it or free the room.
4. **No double booking, even when two people click at the same moment.** The booking is written inside a
   transaction that locks the room's row (`SELECT … FOR UPDATE`) and re-checks the time + buffer before
   saving; the second person gets "Room 3 was just booked by someone else — pick another time or room".
   Tested with parallel requests on both MySQL and MariaDB.
5. **Who changes the room:** picking, changing or removing a room = the organizers (the same people who manage
   invitations, 1.26). **Invited editors may still move the time**; the room is re-checked and, if it is
   taken at the new time, the save is refused with the reason and a free room suggested — a room is never
   dropped silently.
6. **Repeats created later.** When the daily job creates a series' next dates it books the room for each;
   a date that clashes is created without a room, marked "No room", and the organizer gets one bell + email
   listing those dates with free rooms to pick. Dates beyond a room's book-ahead limit are booked when they
   come within it.
7. **Buffer** keeps a gap before and after each booking for booking purposes; it is not shown as busy on the
   tablet.
8. **End early** frees the room at once; the meeting's own times are not changed (History notes "room
   released at 10:40"). **Extend** (+15 / +30 when free) moves both the booking end and the meeting end, so
   calendars stay right; History records it.
9. **Check-in** is open from 10 minutes before the start until the grace time (default 10 min) after it and
   marks the meeting In progress. No check-in → Released: the room is free, the organizer gets a bell; the
   meeting itself is not cancelled.
10. **Time zone:** each building has a time zone (default: the company's); the tablet and room timeline show
    that zone's 12-hour time. Bookings are stored in UTC like meetings.
11. **Clients and guests** never see or book rooms; staff only.

## Stage 1a — rooms and bookings (website + server) (v2: split from stage 1)
- **Admin › Rooms**: buildings/floors (time zone), rooms (name, company, shared with, capacity, equipment,
  photo, colour, bookable on/off, default length).
- **Meeting form** (New/Edit, single and series): a **Room** picker beside Location showing only rooms the
  organizer may book, free/busy at the chosen time (with buffer), capacity vs attendee count; series → clash
  list with suggested free rooms. Location text stays for online/outside places; a picked room fills it.
- **Meeting changes** follow rules 4–6; cancel/delete releases the booking; History records room changes;
  invitations, reminders, the meeting page and the minutes PDF show the room.
- **Rooms page** (staff): room finder (now / a chosen time, capacity, equipment, building), a day timeline
  per room, book a room on its own, my bookings, "Make it a meeting" (keeps room and time).
- Tests: rules engine unit tests, the parallel-booking test on both databases, the series daily-job test, an
  e2e covering form → clash → move → cancel, and permissions per role.

## Stage 1b — rules, approvals, door settings, reports (website + server) (v2: split from stage 1)
- Per-room rules: hours/days, min/max length, book-ahead limit, buffer, who may book (everyone in the
  companies / chosen people / roles), approval needed.
- **Approvals** (admins): a queue with approve/decline + reason; organizer notified (bell + email); a pending
  booking holds the room; still undecided at the start time → declined automatically.
- Per-room door settings: which actions, identification (PIN / anyone / QR), check-in grace minutes,
  Private allowed.
- **Personal room PIN** in the profile (6 digits, hashed, 5 wrong tries → 5-minute lock on that tablet);
  QR confirm page for the phone.
  - **Owner change 3 Dec: chosen PINs.** "People choose, by default 1234 … don't make it complicated, these
    meeting rooms are for internal use only." Each person chooses their PIN (4–6 digits) in **Rooms → Your room
    PIN**; everyone starts with 1234 (no row = 1234), "Back to 1234" resets it; PINs are not unique and are kept
    as a hash keyed by the person (HMAC of user + PIN), never plain text. The server-made 6-digit PIN ("shown
    once") is gone. At the door (PIN rooms), Check in / End early / Extend: the person **taps their name** from
    the booking's people (organizer + invited people who haven't declined; a room-only booking: its booker;
    working staff accounts only), then types their PIN; the server checks that person's PIN. **Book now needs no
    PIN**: it is booked for the administrator who added the screen, "Booked at the door". The door status gives
    the people (id + name) of the current and next booking only; a **private** booking shows only its
    organizer's first name (so only the organizer can act on it at the door). Wrong-PIN lockout (5 → 5 min per
    screen), "Anyone at the door" and QR are unchanged; a suspended or deleted account still can't act (its
    chosen PIN is cleared on deactivate, back to 1234, which doesn't work for it either).
- **Tablets (server side)**: admin creates a tablet for a room → one-time pairing code (valid 15 minutes)
  → the tablet gets its own long-lived device token (not a person's sign-in), revocable, limited to that
  room's display and door actions; heartbeat every minute (battery, version); offline > 10 min → admin bell.
- **Reports** (Admin › Reports): room usage, no-shows & releases, bookings list, tablet health — screen, PDF,
  Excel, like the existing reports.
- **Door screen preview** in Admin › Rooms — the same screen the tablet will show — so pairing, live updates,
  PIN, check-in and release are all tested before any tablet exists. (v2)

## Stage 2 — "MICO360 Room Display" Android app
- Built from the existing Expo setup in this repo (its own app id, name and icon), landscape tablet layout.
- Pair with the code once; then: big Free / Busy / Starting soon status in the room's colour, current meeting
  (title, organizer, time left, or "Booked" when private), the rest of today, and the enabled buttons (Book
  now 15/30/60 until the next booking, Check in, End now, Extend 15) with the room's identification method.
- Live updates over the same connection; through network drops it shows "Reconnecting" and the last known
  schedule; door actions wait until online and are never queued (nobody books a room offline). (v2)
- **Kiosk (v2, realistic):** screen kept on, full screen with bars hidden, start on boot (a small native
  boot receiver via an Expo config plugin), dimmed at night outside room hours. A *fully locked* tablet (no
  way back to Android) needs Android's lock-task "device owner" mode, set once per tablet by cable or an MDM;
  a step-by-step setup sheet is part of this stage.
- Tested on the Android emulator; installing on real tablets needs a **signed APK** (blocked today on the
  keystore password).

## Open items (please check)
**My calls carried from v1:** online-only meetings need no room; existing Location text untouched; 12-hour
time; a room-only booking can become a meeting; auto-release tells the organizer but doesn't cancel the
meeting; clients never see rooms; tablet offline alert after 10 minutes.

**New in v2 — my suggestion, keep / drop / later?** Until the signed APK exists, let the Door screen preview
also open as a full-screen web page on any tablet's browser (paired with the same code). Rooms could go live
without waiting for the keystore password; the native app stays the long-term door device.

## Risks / needs from the owner
- Signed APK for the tablet app (keystore password).
- Real tablets for a final check (model/Android version), Wi-Fi at the doors, one-time kiosk setup per tablet.
- Migrations add new tables only, plus an optional room link on meetings; nothing existing changes shape.

## Sizing
Stage 1a: about 3 working sessions (room picker + series clashes + the safe booking write are the largest).
Stage 1b: about 2–3 sessions. Stage 2: about 2–3 sessions. Each released separately, website first.
