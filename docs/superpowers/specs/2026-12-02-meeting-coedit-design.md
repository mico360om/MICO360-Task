# Meeting co-editing, co-organizers and meeting history — design (1.26.0 candidate)

Owner requests, 2 Dec 2026:
1. "Ensure employees and other authorized users can edit and update meetings created by others, based on their
   assigned access rights … maintain an audit trail, and test all relevant scenarios."
2. "Allow users to assign multiple organizers to a meeting, with appropriate permissions to manage and update
   meeting details."

## Why it fails today (root cause)

Not a bug — a deliberate rule. `meeting-access.ts` `canEditMeetingRecord`: only the organizer, the creator, an
admin or the project's manager (owner / named manager / MANAGER member) may change a meeting. Every write route
(meeting PUT/cancel/delete/invites, agenda, attendees, action-item delete, note moderation, minutes send, Final
MOM, Teams link, MICO AI actions) asks that one check, and the website hides the buttons from everyone else.
There is no record of who changed a meeting's details (only notes keep `editedById`).

## Owner decisions

- **Who may update:** invited employees (an attendee row with their user id, response not DECLINED, seeing the
  meeting in full — never the other-company "invitee view").
- **Organizers only** (organizer, co-organizers, creator, admin, project manager): delete, cancel, send
  invitations, add/remove people and co-organizers, send minutes, approve/reopen the Final MOM.
- **Invited employees may:** change title / time / place / online link / description / category, edit the
  agenda, add/edit/remove action items, write the Final MOM draft (and use the AI draft), edit or remove anyone's
  notes.
- **Co-organizers:** a "Co-organizer" switch per staff member in the meeting form and the meeting page's people
  list; only organizers can change it; staff only (no outside guests). Co-organizers have every organizer right.
- **History:** a "History" section on the meeting page, visible to everyone who can see the meeting in full
  ("Mariam changed the time from 10:00 to 11:00 · 2 Dec 14:05"), and kept in the admin Audit log.

## Approaches

- **A. Two levels in the one access layer (chosen).** `meeting-access.ts` gets `canManageMeeting` (today's rule +
  co-organizers) and `canEditMeeting` (manage OR invited employee). Each route asks the level it needs. One place
  to read, the existing route tests stay meaningful.
- B. Per-route checks of attendee rows — scattered, easy to miss a route; rejected.
- C. A per-meeting permission table — more than asked; rejected.

## Design

**Data:** `MeetingAttendee.isOrganizer Boolean @default(false)` (one migration). History is stored in the
existing `AuditLog` (`module = 'meetings'`, `entityId = meetingId`, `action`, `oldValue`/`newValue`), so the
admin Audit log shows it with no extra work; add an index on `(module, entityId, createdAt)` if none exists.

**Access (`meeting-access.ts`):** `accessCore` also returns co-organizer ids and active invitee ids (not
declined). `canManageMeetingRecord` = admin | organizer | creator | co-organizer | project manager.
`canEditMeetingRecord` = manage | invited employee with the full view. `canEditMeeting` / `canManageMeeting`
by id. The search draft-minutes rule (`search-scope.ts` / `search-engine.ts`) follows `canEdit`.

**Routes:**
| Level | Routes |
|---|---|
| manage | DELETE meeting, cancel, invites preview/send, attendees add/remove/role/co-organizer, minutes send/preview/sends, Final MOM approve/reopen, Teams link, series-scope edits (`scope=series`), MICO AI cancel/delete |
| edit | PUT meeting (one meeting) — but `organizerId`, `projectId`, `companyId`, `status`, `recurrenceRule`, `teamsLink` changes need manage (403 with a plain message); agenda add/edit/reorder/remove; action-item delete; note edit/remove/restore of others; Final MOM draft/save/AI draft use/discard; minutes PDF with the draft |

Attendee self-answers and presenters ticking their agenda item stay as today. Time/place changes by an invited
employee send the update email exactly as an organizer's would.

**Responses:** meetings carry `canEdit` (edit level, as now named) and a new `canManage`. Older apps (Android,
extension — not being changed) keep reading `canEdit`; an action they show that needs manage gets a 403 with a
plain message.

**History entries:** details changed (field, old → new), cancelled, deleted, invitations sent, people
added/removed/role/co-organizer on/off, agenda added/changed/moved/removed, action item added/changed/removed,
someone else's note changed/removed, minutes sent, Final MOM saved (one entry per person per 10 minutes),
approved, reopened. `GET /meetings/:id/history` (full view only, paged, newest first) — added to
`route-classes.ts`.

**Website:** buttons follow `canEdit` / `canManage`; Co-organizer switch in the form's people list and on the
meeting page; "Organizers" shown as the main organizer + co-organizers; History section (collapsed, "Show more").
Duplicate copies the co-organizer marks.

## Not changing

Viewing rules, attendee self-answers, the other-company invitee view (never edits), Android app, Chrome
extension.

## Tests

Access unit tests for every role × level; route tests (each manage route refuses an invited employee, each edit
route accepts them, declined/guest/other-company refused, restricted PUT fields); integration tests on MySQL and
MariaDB for the migration, co-organizer and history; website tests for buttons/switch/history; an e2e on a local
server with organizer, co-organizer, invited, declined, project member, project manager, admin.

## My calls (check these)

- Co-organizer rights don't depend on their invitation answer; invited-employee rights end when they decline.
- Invited employees edit one meeting at a time, not a whole repeating series.
- A co-organizer can't remove the main organizer or hand over the main organizer role (manage level can't
  change `organizerId` unless they are the organizer, creator, project manager or admin).
