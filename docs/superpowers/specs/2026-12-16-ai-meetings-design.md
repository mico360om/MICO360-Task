# AI for meetings (lane C, 16 Dec 2026) — design

Three features on top of v1.40.0: **action items from notes** (owner item 9), **meeting prep brief** (10) and
**smart scheduling of people and rooms together** (12). Branch `feat/ai-meetings`.

## Rules for all three

Owner decisions (16 Dec 2026): the prep brief is delivered on the **morning** of the meeting day inside the
Morning brief / daily email (lane feat/ai-daily calls `prepBriefsForUserOnDate(userId, day)`), and on the meeting
page — no separate notice before the meeting. AI text is in each person's own language (`User.locale` 'ar' →
Modern Standard Arabic, else English); suggested action items in the language of the notes; Western digits.

- The **server gathers the facts** with the asking person's own permissions (meeting view, project access,
  known people, bookable rooms). The AI never sees anything the person couldn't open.
- The AI answers in **strict JSON schemas** (`modules/ai/ai-schemas.ts`: `ACTION_ITEMS_SCHEMA`,
  `PREP_BRIEF_SCHEMA`, `SCHEDULE_REQUEST_SCHEMA`); every answer is checked again on the server (ids must be from
  the list sent, dates must be real days, text is cut to size). AI text uses only the facts sent.
- **Always a fallback without AI**: rule-based suggestions, a rule-based brief, a rule-based request reader. The
  features work with AI off, not configured, slow or failing — the page says which one answered.
- The provider can take 120 s: action-item suggestions and the brief's AI summary run as **background AI jobs**
  (`modules/ai-jobs`, kinds `meeting-actions` and `prep-brief`); the page polls. The scheduling request is read
  by the AI with a 20-second limit, then by the rules (the person is waiting at a form).
- **Nothing is saved without a click.** Suggestions are suggestions; Create makes the action item (and its task).
- **Audit**: every AI suggestion run, created item and brief summary goes into the meeting's History (audit log,
  module `meetings`); each scheduling search into the audit log (module `ai`).
- **Switches**: System Settings → AI → "AI for meetings" (`meetings.ai` setting
  `{actionItems, prepBrief, smartScheduling, prepBriefOffCompanies}`): each feature, plus the companies the prep
  brief is off for. All on by default. Admins only.
- Arabic in and out (the prompts say "write in the language of the notes"; the rule readers know Arabic weekday
  names, "today/tomorrow", "next week", and Arabic names are matched after normalising alef/ya/ta marbuta).
- Phone-friendly, light/dark, keyboard: everything is plain buttons, inputs and lists in the existing kit; the
  new UI is lazy-loaded (main bundle untouched).

## 9 · Action items from notes

- `GET /meetings/:id/action-suggestions` → rule-based suggestions from the meeting's notes, instantly (shown under
  the notes while they are typed; refreshed as notes change). Patterns: "Omar – send the drawings – Thursday",
  "Action: …", "@Omar …", "Omar to …", ACTION-type notes without a task; Arabic "إجراء:" and names.
- `POST /meetings/:id/action-suggestions/ai` → starts a `meeting-actions` job (one per meeting and person) with
  the notes (plain text), the agenda titles, the people (id | name) and the meeting's date; the answer is
  `{items:[{text, ownerId|null, due|null, noteNumber|null}]}`. `GET …/ai` reads the job (status, items).
- Each suggestion drops ones already on the meeting's action items (same words) and is matched to people the
  meeting has (organizer + invited staff). The due date is a real day (weekday → the next such day after the meeting).
- `POST /meetings/:id/action-suggestions/create` `{text, ownerId, due, noteId?, makeTask}` → one meeting action item
  (owner, due) and — when the meeting has a project the person may add tasks to and `makeTask` — a board task
  linked to the meeting (`tasks.meetingId`), assigned to the owner, the action item linked to it (`taskId`).
  Refused (409) when the same words are already an action item of the meeting (a double click makes one).
- Who: anyone who can edit the meeting's notes (full view); invitees from other companies don't see the panel.

## 10 · Meeting prep brief

- Facts (`prep-brief.ts`, per viewer): the **previous meeting** — the one before in its MeetingSeries, else in its
  repeat, else the project's last meeting — its **open action items** (owner, due, overdue) and its
  **decisions** (approved/draft Final MOM decisions, else DECISION notes); the project's **overdue tasks**
  (only if the viewer may see the project; at most 10). Each list is cut, with "and N more".
- `GET /meetings/:id/prep-brief` → the facts and a rule-written short text. "Prep brief" button on the meeting
  page (a card in the side column) opens it. `POST /meetings/:id/prep-brief/ai` → a `prep-brief` job writes a
  2–4 sentence summary from the facts only (`{summary}`), in the reader's language; the brief's GET shows it. Kept with the job (30 days).
- **Morning delivery**: `prepBriefsForUserOnDate(userId, day)` (`prep-brief.ts`, built in `server.ts` as
  `prepBriefs`; also `GET /me/prep-briefs?date=`) gives a person's briefs for their meetings that day (not
  declined, scheduled/in progress), facts per that person's permissions, the rule text in their language and the
  AI summary when one is cached. A sweep every 15 min from 05:00 company time (lease-locked) starts one
  `prep-brief` job per facts + language for the day's meetings; the summary is cached in `ai_jobs` by subject
  `meetingId:day:locale:factsHash` — no migration, no notification type. AI off or slow → facts only.

## 12 · Smart scheduling of people and rooms

- In the New/Edit meeting form, "Find a time and room": type a request ("Find a time next week for these 6 people
  with a room that has a screen"). `POST /meetings/schedule-suggest` `{text, peopleIds, minutes, projectId?,
  companyId?, excludeMeetingId?}`.
- **Reading the request**: the AI fills `SCHEDULE_REQUEST_SCHEMA` (people said, length, from/to days, part of
  day, earliest/latest, weekdays, room wanted, equipment words, seats) within 20 s; otherwise the rule reader
  does. The AI only parses; names are matched by the server against people the asker knows.
- **Matching** (`meeting-scheduler.ts`, no AI): people = the form's people + the names matched + the organizer;
  candidate times from the existing free-times rules (`suggestTimes`: company/project meeting hours, everyone
  free incl. work blocks, 30-min marks) filtered by the request's days and hours; rooms from the rooms module's
  own `availability` (who may book, company limit, archived/bookable) and `ruleProblem` (open hours/days, min/max
  length, book-ahead), then seats ≥ people (or asked) and the equipment asked (screen ≈ display/TV/monitor/
  projector …). Ranked: no approval needed first, then the smallest room that fits, then the earliest time; the
  best 3 with different times.
- One click on an option fills the form: start, end, room, and the matched people; saving books the room with
  the meeting exactly as today (holdForMeeting/attachHold). Rooms switched off: times only.
- Does not build a room parser UI (lane "Book a room by typing" does); reuses `rooms.availability`.

## Files

Backend: `modules/meetings/action-suggestions.ts`, `prep-brief.ts`, `meeting-scheduler.ts`,
`ai-meetings-routes.ts` (routes, job handlers, morning sweep), `prisma-ai-meetings.ts`, `meeting-ai-words.ts`,
`meeting-ai-settings.ts`; small additive edits in `ai-schemas.ts`, `ai-job-store.ts` (two kinds),
`settings-service.ts` (one key), `route-classes.ts` + `archive-guard.ts` (rows at the end), `app.ts`/`server.ts`
wiring. No migration.
Frontend: `api/ai-meetings.ts`, `components/meeting-ai/*` (lazy), a card in System Settings → AI.
Tests: unit tests per module, route tests, DB tests (MySQL + MariaDB), `backend/e2e/ai-meetings-e2e.mjs` with a fake AI.
