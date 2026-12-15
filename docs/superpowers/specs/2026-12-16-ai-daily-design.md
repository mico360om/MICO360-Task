# AI for the working day — design (16 Dec 2026, lane A, branch feat/ai-daily)

Owner request: four AI helpers — **Morning brief** ("Your day" on the Dashboard, optionally in the daily email),
**Inbox to tasks** (paste an email / WhatsApp message or a photo of notes → proposed tasks to tick and create),
**Smart reply** (suggest a short answer to a comment; never sent by itself) and **Catch me up** (one button on a task:
"Where are we and what's next?").

## Rules (owner's, all four features)

1. The server gathers the facts **with the person's own permissions** (the MICO AI data port: project access,
   the meeting rule, the person's company pick) and passes **only those** to the AI. A task the person can't open
   answers 404, as everywhere else.
2. Structured answers are held to **strict JSON schemas** (new entries in `ai-schemas.ts`) and checked again here.
3. **Numbers and task numbers in AI text must come from the input** (`ai-daily-grounding.ts`): a brief or
   catch-up sentence with a number or task key that isn't in the facts is dropped (the facts list stays); a
   proposed task whose title has such a number is marked "Check the numbers".
4. **Deterministic fallback** when AI is off, not set up, busy or slow (a provider may take 120 s):
   - Morning brief: the facts list always shows at once; the AI sentence is added when ready. It is made in the
     background (`ai_jobs`, kind `morning-brief`, one per person per day per company pick — the job's result is the
     day's cache, no new table). The page asks again every few seconds while it is being written.
   - Inbox to tasks: each line / bullet of the text becomes a proposed task (no people, no dates) with a note.
   - Catch me up: a facts summary (status, due, last changes, open checklist items, newest comments, blockers).
   - Smart reply: a plain message ("AI is switched off / took too long — write your reply").
5. Photos are read by the existing picture reader (`readDocument`: MICO360 AI's whole-document OCR, WebP sent as
   PNG; other providers' vision models).
6. Every request counts against the person's AI limits (`ai-limits`: per minute and per day; 429 in plain English).
7. Failures worth an admin's look go to the Error log (`logger.error`, feature named).
8. **Switch per feature** in AI Management (admin): `aiFeatures.morningBrief`, `aiFeatures.inboxToTasks`,
   `aiFeatures.smartReply`, `aiFeatures.catchUp` (system settings, on by default; audited like every setting).
   A switched-off feature answers 403 `AI_FEATURE_OFF` and its button is hidden — except the Morning brief:
   switched off, the Your day card keeps its plain facts (state `off`) and only the AI sentence goes.
9. **AI never saves anything** without the person's click: the brief and catch-up are read-only, the reply goes
   into the box (the person sends it), proposed tasks are created only for the ticked rows on "Create".
10. **Audit**: each task created from the inbox is audited (`ai.inbox.create`, "Created from pasted text with AI"
    or "…from a photo with AI").

## Inbox to tasks — matching

- Projects: only those the person may add tasks to (`listVisibleProjects` with the pick, archived left out).
- People: only active members of those projects (the people `assertAssignable` accepts); the AI answers with ids
  from the list; an id not on the chosen project is dropped; a name shared by two people is never guessed.
- Dates: `YYYY-MM-DD` resolved against **today in the company time zone**; impossible days dropped.
- Priority: never Super Urgent (as everywhere).
- Custom fields: only of the default project picked in the sheet, only when the text clearly states the value
  (the prompt says so; values are checked by the field's own parser, wrong ones dropped).
- Create: `POST /ai/inbox/create` runs each ticked row through the New task pipeline (`createNewTask`: project
  access, assignees, live boards, notifications) into the project's first column; custom field values through the
  task-fields service; one failing row doesn't stop the others.

## Smart reply / Catch me up

- Smart reply: the comment, its thread and the task's title/status — answered in the language of the comment
  (Arabic stays Arabic), 1–3 sentences, no promises of dates the facts don't hold.
- Catch me up: description, checklist, last 40 comments, last 60 changes, blockers, meeting link → JSON
  `{ where, next[] , risks[] }`, shown with "Made by AI — check before acting".

## API (staff only — clients are refused by the route table)

| Route | |
|---|---|
| `GET /ai/daily/status` | which of the four are on for me (switch on and a chat model set up; photo reading) |
| `GET /ai/brief` | `{ facts, sentence, state: 'ready'|'working'|'off'|'none', madeAt }` |
| `POST /ai/inbox/propose` | JSON `{ text, projectId? }` or multipart (`photo`, `text`, `projectId`) |
| `POST /ai/inbox/create` | `{ source, tasks[] }` → `{ created[], failed[] }` |
| `POST /tasks/:id/ai/catch-up` | `{ where, next, risks, source: 'ai'|'facts', facts }` |
| `POST /comments/:id/ai/reply` | `{ text, source }` |

## Owner decisions during the build (16 Dec 2026)

- **Every active staff member's brief is written early each morning**: a sweep (job lock `morning-briefs`, every
  5 minutes from 04:00 to 12:00 company time, 25 people a round, background ai-jobs) — before the 06:00 daily
  emails. Skipped: inactive, deleted, client accounts (no leave data exists), empty days, switch off, no AI.
  The Dashboard shows the saved sentence at once; the daily email adds it ("Your day · written by AI") when ready.
- **Meeting prep briefs** (built by the meetings lane) come in through an optional provider
  `prepBriefsForUserOnDate(userId, day) → [{ meetingId, title, time, brief }]`: shown per meeting under Today's
  meetings in the card and the daily email ("Prep: …"); without it, the plain list. Wired at integration.
- **Language**: AI text in each person's own language (`User.locale` 'ar' → Modern Standard Arabic, else English),
  Western digits; Smart reply answers in the language of the comment.

## Website

- Dashboard: new widget **Your day** (`your-day`, wide, first in both built-in defaults), lazy-loaded; always
  shown (its facts need no AI), hideable in Customize dashboard.
- New task form: **Several tasks from an email, chat or photo…** (under Describe) opens the Inbox sheet (bottom
  sheet on a phone), lazy-loaded.
- Task panel: **Catch me up** under the description; **Suggest a reply** in the reply box (fills the box).
- AI Management: **AI features** card with the four switches.
- Ctrl+Enter: proposes in the Inbox sheet, sends in the reply box (as before).

## Tests

Unit (service, grounding, fallback, routes, permissions), a DB test of the brief and catch-up facts over the real
queries (`tests/integration/ai-daily-brief.test.ts`, MySQL + MariaDB; no migration), and
`backend/e2e/ai-daily-e2e.mjs` against a fake AI server on port 4893 (AI on, AI off, slow AI, no leak of other
projects' tasks into the prompt).
