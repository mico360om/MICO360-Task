# Calendar Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put important events, project milestones and dates, the person's own room bookings and their own Google/Outlook
events on the Calendar page, each a layer the person can switch on or off.

**Architecture:** One new read endpoint `GET /calendar/layers?from&to` (list class) returns the four layers for the
visible days; the page asks it beside `GET /calendar` and draws the items through one new chip type in Month, Week,
Day, Agenda and the day list. Important events get their own model, CRUD routes and audit rows and go into the
outgoing feed. External calendars are pasted iCal links (encrypted with the existing secret box), read by a new lease
sweep through an SSRF-safe fetcher and a small in-house iCal parser, copied into a per-person table.

**Tech Stack:** Fastify 5, Prisma 7 (MySQL 8 / MariaDB 11.8), zod 4, React 18 + React Query, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-calendar-integration-design.md`

## Global Constraints

- Web portal only; no Android/extension changes. No push, tag, release.
- Migrations additive only; work on MariaDB and MySQL; existing data unchanged.
- Main JS chunk stays under 450 KB: new UI only inside the Calendar, Settings and Project pages' route chunks.
- Plain simple English UI text; every new string through `t()`/`plural()`/`msg()` with Arabic in `locales`; `node tools/i18n/extract.mjs --check` clean; server-texts check adds no failures.
- Demo names Contoso/Fabrikam/Northwind; Acme in code. No real addresses called in tests (local stubs only).
- External events: visible only to their owner — never Team view, never the outgoing feed, never MICO AI.
- Links stored encrypted (`secretBoxFromEnv`), never returned in full; only https; private/internal/loopback/link-local refused before and after DNS and on every redirect; size and time limits.
- New routes get rows in `modules/companies/route-classes.ts`; new sweeps use `runExclusive(jobLock, …)` + `jobs.every`.
- No new npm dependency (ruling: iCal parsing written in-house; no parser is in the tree and a small one covers the spec).

## Review Focus

1. A link that redirects from a public host to `127.0.0.1` / `169.254.169.254` — refused at the redirect (ical-fetch test).
2. A DNS name that answers a private address — refused (lookup injected in the test), and the connection uses the vetted address.
3. An Outlook feed with Windows zone names (`TZID:Arabian Standard Time`) and a weekly RRULE with EXDATE — times land right (parser test).
4. A person with no project/company access sees no event of another company or project, and never another person's external events (route + DB tests).
5. Rooms switched off site-wide — the bookings layer is empty and nothing errors (layers service test).

---

### Task 1: Data model + migration

**Files:** `Web Portal/backend/prisma/schema.prisma`, `prisma/migrations/20261228100000_calendar_integration/migration.sql`

- `enum CalendarEventKind { EVENT DEADLINE SITE_VISIT AUDIT OTHER }`
- `model CalendarEvent` (`calendar_events`): id, title VarChar(200), kind, allDay Boolean, startAt/endAt DateTime (all-day: UTC midnights of first and last day, inclusive), location VarChar(200)?, notes Text?, projectId? (Cascade), companyId? (Cascade) — exactly one set, createdById, updatedById?, timestamps; indexes (projectId,startAt), (companyId,startAt), (startAt).
- `model CalendarLink` (`calendar_links`): id, userId (Cascade), name VarChar(60), color VarChar(9), urlEnc Text, urlHint VarChar(120), status VarChar(16) default 'new' (`new|ok|error`), problem VarChar(32)?, lastTriedAt?, lastOkAt?, eventCount Int 0, timestamps; index userId, lastTriedAt.
- `model CalendarLinkEvent` (`calendar_link_events`): id, linkId (Cascade), userId, uid VarChar(191), title VarChar(300), location VarChar(300)?, allDay, startAt, endAt; index (userId,startAt), (linkId).
- Test: `npx prisma validate` and `prisma generate`; migration applied on both DBs in Task 9.

### Task 2: iCal parser `modules/calendar-links/ical-parse.ts`

**Produces:** `parseIcal(text: string, opts: { from: Date; to: Date; defaultTimeZone: string; maxEvents?: number }): ParsedEvent[]`,
`ParsedEvent = { uid: string; title: string; location: string | null; allDay: boolean; startAt: Date; endAt: Date }`,
`IcalError` (code `'NOT_ICAL'`). `zonedToUtc(parts, zone)` and `resolveZone(tzid, vtimezones)` helpers.

Tests (`ical-parse.test.ts`): unfolding + escaped text; all-day DATE (end exclusive → endAt = last day midnight); UTC `Z`;
`TZID=Asia/Muscat`; Windows `TZID=Arabian Standard Time`; `/mozilla.org/…/Europe/London` prefix; unknown TZID with a
VTIMEZONE → its STANDARD offset; floating time → defaultTimeZone; DURATION instead of DTEND; STATUS:CANCELLED dropped;
RRULE DAILY COUNT, WEEKLY BYDAY INTERVAL UNTIL, MONTHLY BYDAY=-1FR, MONTHLY BYMONTHDAY, YEARLY; EXDATE removes one;
RECURRENCE-ID override moves one and a cancelled override removes one; only occurrences overlapping [from,to); maxEvents
cap (default 3000) and per-series cap 1000; not-iCal text → IcalError.

### Task 3: Safe fetcher `modules/calendar-links/ical-fetch.ts`

**Produces:** `normalizeCalendarUrl(raw): string` (trim, `webcal://`→`https://`, https only, no credentials, ≤2000 chars, else `LinkProblem('BAD_LINK')`);
`fetchCalendar(url, opts: { lookup?: LookupAll; allowPrivateHosts?: boolean; timeoutMs?: number (15000); maxBytes?: number (5 MiB); maxRedirects?: number (3); request?: injectable }) : Promise<string>`;
`LinkProblem` with code `BAD_LINK | NOT_ALLOWED | NOT_FOUND | NO_ACCESS | TOO_BIG | TIMEOUT | UNREACHABLE | NOT_ICAL`.
Reuse `isPrivateAddress`/`isPrivateHostname` from `modules/ai/ai-network.ts`; connection pinned through a `lookup` that refuses private answers; redirects followed by hand, each re-validated; http allowed only with `allowPrivateHosts` (test/dev).

Tests: http refused; `https://127.0.0.1`, `https://[::1]`, `https://localhost`, `https://intranet`, `169.254.169.254` refused; DNS answer `10.0.0.5` refused; redirect to a private host refused; too many redirects; body over maxBytes → TOO_BIG; slow server → TIMEOUT; 404 → NOT_FOUND; 401/403 → NO_ACCESS; local stub server with allowPrivateHosts returns the text.

### Task 4: Calendar links service + store + routes + sweep

**Files:** `modules/calendar-links/calendar-link-store.ts` (interface + memory), `prisma-calendar-link-store.ts`, `calendar-link-service.ts`, `calendar-link-routes.ts`.

**Produces:** service `{ list(userId), add(userId, {name,color,url}), update(userId,id,{name?,color?}), remove(userId,id), test(url), refresh(userId,id), refreshDue(now, limit=20), eventsFor(userId, from, to) }`.
Rules: max 3 links; name 1–60; color `#RRGGBB`; urlHint = host + "/…" ; `add` saves then reads once; refresh window today −3 months … +6 months (ruling); due = lastTriedAt older than 30 min; failures keep old events and set status 'error' + problem; removing deletes its events (cascade). View never includes urlEnc/url.
Routes (own class): `GET/POST /users/me/calendar-links`, `PATCH/DELETE /users/me/calendar-links/:id`, `POST /users/me/calendar-links/:id/refresh`, `POST /users/me/calendar-links/test`. Audit `calendar_link.added/removed` (no URL). Rate: test/refresh at most 10 per minute per person (route config).
Sweep in server.ts: `jobs.every(5 min)` → `runExclusive(jobLock, 'calendar-links', …, service.refreshDue)`.
Env: `CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS` (default false; ignored when NODE_ENV=production).

Tests: service with memory store + fake fetch (limit 3, hint, encryption round trip with a real secret box, status after failure, remove clears events, another person's link → 404); routes via app inject.

### Task 5: Important events

**Files:** `modules/calendar/calendar-events.ts` (rules + service), `calendar-event-store.ts`, `prisma-calendar-event-store.ts`, `calendar-event-routes.ts`.

**Produces:** rules `mayEditEvent({ admin, runsProject, leadsCompany })`; routes (object class unless noted):
`GET /calendar/events/options` (list — projects the person runs, companies they lead), `POST /calendar/events`, `GET/PATCH/DELETE /calendar/events/:id`, `GET /projects/:id/calendar-events` (object — the project's events and its companies' company-wide events from today, 20 max).
Body: title 1–200, kind, allDay, start/end (`YYYY-MM-DD` when all-day, ISO instants otherwise; end ≥ start; ≤ 366 days), location ≤200, notes ≤2000, projectId xor companyId.
Who edits: project → admin or runs the project (`projectAuthz.canManageProject`); company → admin or company Manager of it (`canLeadCompany`). Who sees: project → can see the project; company → admin or member of the active company. Unseen → 404. Audit `calendar_event.created/updated/deleted` with title/kind/dates.

### Task 6: Layers endpoint + feed

**Files:** `modules/calendar/calendar-layers.ts`, `prisma-calendar-layers-source.ts`; modify `calendar-prefs.ts`, `calendar-feed-service.ts`, `calendar-feed-store.ts`, `prisma-calendar-feed-store.ts`, `lib/ics.ts` (all-day `endDay`, `location`).

`GET /calendar/layers?from&to` (list class) → `{ events: EventView[], milestones, projectDates, bookings, external, can: { addEvents } }`.
Scope: the list/pick scope (`visibleProjectIds`, `activeCompanyIds`); milestones = live milestone tasks due in range in scope; projectDates = startDate/targetDate in range; bookings = own (organizer) PENDING/CONFIRMED/CHECKED_IN with no meetingId, [] when rooms are off; external = own link events only.
Prefs `show` gains `events, milestones, bookings, external` (default true).
Feed adds the person's visible important events (project events of projects they can open, company-wide of their active companies), never external events.

### Task 7: Frontend — Calendar layers

**Files:** `frontend/src/api/calendar-layers.ts`, `lib/calendar-layers.ts`(+test), `components/calendar/LayerChip.tsx`, `components/calendar/EventDialog.tsx`; modify `CalendarPage.tsx`, `MonthGrid.tsx`, `HourGrid.tsx`, `views.tsx`, `DayPanel.tsx`, `CalendarToolbar.tsx` (ShowMenu), `api/calendar.ts` (prefs type).
`toLayerItems(data, show, timeZone): LayerItem[]`, `layersByDay(items, from, to)`. Month/Week/Day all-day row and day lists show chips; timed events/bookings/external go in the hour grid. "New event" button for those allowed; event chip opens the dialog (view; edit/delete with confirm for allowed). Milestone already listed as a task → not repeated (flag only when tasks are hidden).

### Task 8: Frontend — Settings + project dashboard

`components/settings/CalendarLinksSettings.tsx` (catalog entry `calendar-links`, category calendar): add link (name, colour, paste link, Test, Save), list with status chip, Refresh, Remove (confirm), help for Google and Outlook. Project Overview gets "Important events" card with New event for those allowed.

### Task 9: Verification

MICO AI rule guide topic `calendar-events`; i18n Arabic; CHANGELOG [Unreleased] (CRLF); tsc/eslint/unit (both); DB suite on MariaDB 3567 and MySQL 3566; build + chunk check; e2e `e2e/calendar-integration.e2e.mjs` on 4600 with stub iCal on 4601; screenshots.
