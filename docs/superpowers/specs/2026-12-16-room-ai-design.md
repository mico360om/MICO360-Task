# Room AI — find a room by typing, right-size hint, no-show warnings, usage insights (16 Dec 2026)

Owner request (items 8–11). Branch `feat/room-ai` from v1.40.0. Design calls below are the implementer's, made from the
owner's brief; anything the owner may want different is listed at the end.

## Principles

- **The AI only reads and writes words.** It never decides which room is free or allowed: the server matches rooms
  with the same rules every booking goes through (who may book, the room's companies, open hours and days, shortest /
  longest booking, how far ahead, approval, buffers). The booking itself is still the normal `POST /room-bookings`.
- **It works without the AI.** Every feature has a plain, rule-based path; the AI makes it nicer when it is on and quick.
  The owner's provider can take up to 2 minutes, so nothing waits for it at a page longer than 60 seconds, and the
  insights writing runs in the background.
- All AI calls go through `ai-feature-service` (per-person limits, usage counts, MICO360 strict JSON schemas, the
  Error log for failures worth a look). Failures are said in plain English.

## 8. Find a room by typing

- A **"Find a room"** box at the top of the Rooms page (Find a room tab) and in the Book dialog ("Book a room").
- `POST /rooms/find { text }` → instantly, a **simple reading** (rule-based parser, English + basic Arabic: today /
  tomorrow / weekday names / dates, morning / afternoon / evening, "at 10", "10–11", "for 1 hour", "8 people", screen /
  projector / video call / whiteboard…, seating styles, building names) and the matching free rooms.
- When AI is set up, the page then asks `POST /rooms/find { text, ai: true }` (waits up to 60 s). The AI fills a strict
  schema `{date, start, end, minutes, window, people, equipment[], building, seatingStyle}`; the server checks every
  value and matches. If the AI is off, slow or wrong, the simple reading stays, with a plain note.
- What was understood is shown as **editable chips** (day, time, length, people, equipment, building, seating). A
  change re-asks `POST /rooms/find { criteria }` (no AI).
- **Matching** (server): rooms the person may book, free for the slot (holding bookings + buffer), allowed by the
  room's rules; a window ("afternoon") is searched in 15-minute steps for each room's first free time. Rooms too small
  or in another named building are left out. **Score:** seats closest above the people count, every asked-for item
  present (rooms missing one come after, saying what's missing), seating style, the person's usual building (most of
  their bookings in the last 90 days), the earliest time. Top 5, each with **Book** (the Book dialog opens filled in).

## 9. Right-size hint (no AI)

- The Book dialog gets an optional **People** field (stored as `room_bookings.peopleCount`, also used by insights).
- `GET /rooms/right-size?roomId&startAt&endAt&people[&bookingId]` → when `people ≤ 40% of the seats` and
  `seats − people ≥ 4`, the smallest free room in the **same building** that the person may book, that seats them and
  whose rules allow the time. The dialog shows "A smaller room is free: Meeting Room 2 (4 seats) — Switch". Never blocks.

## 10. No-show warnings

- **Data:** the last 60 days of bookings in rooms with door check-in on. A no-show = released because nobody checked
  in, or ended still unchecked; a show = checked in (or ended early after check-in). Released *before* the start
  (the organiser let it go) is not counted.
- **Risk** of an upcoming booking: its repeating meeting's rate when that series has ≥ 4 samples, else the
  organiser's; risky = rate ≥ 50% with ≥ 4 samples.
- **Reminder** (every 5 minutes, one server): a risky confirmed booking starting in 10–60 minutes gets one bell (normal
  notification settings and quiet hours apply): "Still need Big Hall at 10:00 AM?" — opening it shows **Keep it** /
  **Release it** on My bookings. Release: a booking on its own is cancelled; a meeting's booking is released (the
  meeting itself stays, as when nobody checks in). Kept: not asked again.
- **Weekly list** (Sunday morning, company time): administrators and company Managers (their companies' buildings)
  get one bell listing repeating meetings with ≥ 50% no-shows over ≥ 4 dates. Rooms › Insights lists them with
  **Release future dates…** (asks first, never automatic); the organiser is told.

## 11. Room usage insights

- Rooms › **Insights** tab (administrators and company Managers; Managers see rooms in their companies' buildings)
  and the top of Reports › Meeting rooms (administrators). Pick a month (default: last month).
- The server computes the numbers: booked share of open hours per room / weekday / morning (8–12) and afternoon
  (12–5), busy spots (≥ 70%), under-used rooms (< 20%), busiest hour and weekday, no-shows, average group vs seats.
- **Standard summary** (template sentences) shows at once. **Write with AI** runs in the background (the page polls);
  the AI gets only those numbers and writes 4–6 sentences. Every number in its text must appear in the numbers given,
  else the standard summary stays (and a note says why). Results are kept per scope and month
  (`room_insight_summaries`) and redone when the numbers change.
- **Monthly email** (switch on the card, administrators; off by default, system setting `rooms.insightsEmail`): in
  the first week of a month, each administrator (all rooms) and company Manager (their buildings) gets last month's
  summary once (marks in `room_ai_marks`).

## Language (owner decision, 16 Dec 2026, all AI lanes)

- AI-written text is in each reader's language: User.locale `ar` → Modern Standard Arabic, otherwise English; Western digits (0–9) always.
- Insights: the template sentences and the AI sentences are made per language; the saved summary is kept per scope + month + language (scopeKey `<scope>|<lang>`). The monthly email goes to each recipient in their language (title and sentences).
- Find a room: the simple reader understands Arabic phrases (اليوم/غدا/بعد غد, weekdays, صباحا/بعد الظهر/مساء, "لـ 8 أشخاص", شاشة/بروجكتور/سبورة…); the AI is told the request may be Arabic. Plain notes (AI slow / failed / limit) are in the reader's language.

## Data (one additive migration `20261224100000_room_ai`)

- `room_bookings`: `peopleCount INT NULL`, `noShowRemindedAt DATETIME(3) NULL`, `stillNeededAt DATETIME(3) NULL`.
- `room_insight_summaries` (scopeKey, month unique; sentences JSON, source, numbersHash, timestamps).
- `room_ai_marks` (key primary; at) — "done once" marks for the weekly list and the monthly email.

## Routes (all under the rooms switch; companies table classes)

| Route | Class | Who |
|---|---|---|
| `POST /rooms/find` | list | staff (their bookable rooms) |
| `GET /rooms/right-size` | list | staff |
| `GET /room-bookings/checks` | own | the organiser's asked bookings |
| `POST /room-bookings/:id/still-needed` | own | the organiser (or an administrator) |
| `GET /admin/room-insights`, `POST /admin/room-insights/write`, `PUT /admin/room-insights/email` | admin (+ Managers for the first two, reviewed) | |
| `GET /admin/room-no-shows`, `POST /admin/room-no-shows/release` | admin (+ Managers, reviewed) | |

## For the owner to confirm

1. Reminder 10–60 minutes before the start; weekly list on Sunday mornings.
2. "Ended without check-in" counts as a no-show even when the door screen was offline (as asked).
3. Releasing a meeting's room keeps the meeting (no room held), like an automatic release.
4. Insights default to last month; morning = 8 AM–12 PM, afternoon = 12–5 PM; busy ≥ 70%, under-used < 20%.
