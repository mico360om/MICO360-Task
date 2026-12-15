# AI for projects (lane B) — design

16 Dec 2026 · branch `feat/ai-projects` from v1.40.0 · web portal + server only.

Four features on the project page, for the internal team (never the Client portal):

| # | Feature | Who | AI writes | Server decides |
|---|---------|-----|-----------|----------------|
| 5 | **Team update** (project status in one click) | anyone who can see the project | the wording of five parts | every number, list and date |
| 6 | **Early warnings** | project managers, company Managers (own companies), admins | nothing (plain rules) | the patterns and the suggested actions |
| 7 | **Workload suggestions** | same as 6 | nothing (plain rules) | who is overloaded, who has room, each suggested move |
| 8 | **Plan from a sentence** | same as 6 (new project: admins, Managers, anyone who runs a project) | milestone and task names, order and spans in working days | start, length, real dates (company working days), the checks |

## Rules (lane decisions, reported to the owner)

1. **Facts first.** Every figure comes from the existing modules (project health, risks, workload, working days),
   read with the viewer's permissions (the same `canViewProject` / `canManageProject` checks as the project page).
2. **AI only words or drafts.** Strict JSON schemas (`STATUS_SCHEMA`, `PLAN_SCHEMA` in `ai/ai-schemas.ts`, added
   at the end). An answer that doesn't fit is thrown away.
3. **Numbers are checked.** Any number in the AI's wording must appear in the facts it was given; a part that
   says another number falls back to the plain part (`numbersFromFacts`).
4. **Never wait for AI.** The plain version comes back at once; the AI version runs as a background job
   (`ai-jobs`, kinds `project-status` and `project-plan`, the 120 s+ provider wait is fine) and replaces it
   when ready. AI off, out of limits, slow or failing → the plain version stays, with a quiet note.
5. **Nothing changes without a click.** Warnings and workload moves are suggestions; each action has a confirm
   step. Plans are a review screen; nothing is saved until "Create N tasks".
6. **Audit.** "Planned with AI" (plan saved), "Moved after a workload suggestion" (task handed over),
   "Workload suggestion declined", "Asked for an update" (nudge), "Review meeting from an early warning".
7. **Switches.** System Settings → AI Management → "AI for projects": Team update, Early warnings, Workload
   suggestions, Plan from a sentence (on), Weekly early-warning notice to project managers (off).
8. **Writes go through the normal routes.** A plan's tasks, a new project and a review meeting are created by
   asking the server's own routes as the person (`app.inject` with their session), so every rule those routes
   keep (project access, columns, assignees, companies, archive guard) applies unchanged.

## 5 · Team update

`POST /projects/:id/ai/status` → `{ facts, report (plain), job: { id } | null, ai: 'off'|'busy'|'queued' }`;
`GET /ai-projects/jobs/:jobId` → `{ status, report? }` (requester only). Parts: headline, progress, risks,
late items, next steps. Facts: health colour + reasons, completion, open/overdue counts, time used, risks,
late tasks (oldest first, up to 10), next actions (up to 8), finished in the last 7 days. "Copy" gives plain
text; "Download PDF" (`POST /projects/:id/ai/status.pdf` with the report shown) uses the page-PDF kit with
the project's company logo; it re-checks the numbers before printing. Marked "For the team — not for clients".

## 6 · Early warnings

`GET /projects/:id/ai/warnings` (managers). Patterns (pure `early-warnings.ts`):
- **SLIPPING_PERSON** — 3+ open tasks whose due date was pushed later (last 60 days) all/mostly with one person →
  actions: suggest a handover (opens workload suggestions for those tasks), ask for an update, review meeting.
- **SLIPPING** — 3+ slipped tasks spread over people → review meeting, ask for an update.
- **STALE** — open tasks in progress with no change for 10+ days → ask their people for an update.
- **NO_UPDATES** — nothing changed in the project for 10+ days (active projects) → review meeting.
- **OVERLOADED** — someone on the team over the daily limit in the next 10 working days → workload suggestions.
Actions: `POST /projects/:id/ai/warnings/nudge` (bell notice to the people, task numbers named),
`POST /projects/:id/ai/warnings/meeting` (a scheduled meeting via `POST /meetings`, next working day 10:00,
30 min, the people and the manager invited; the window shows all of it before "Create meeting").
Weekly notice (switch, off by default): on the company's week-start day after 08:00 company time, each project
manager gets one bell notice per project with warnings (kept once per week).

## 7 · Workload suggestions

`GET /projects/:id/ai/workload?away=userId&from=&to=` (managers). For each team member: open tasks due in the
next 10 working days (all projects, the Workload page's count) against the daily limit × working days. Overloaded
(over the limit, or 3+ overdue in this project) or away (the manager picks a person and dates — there are no leave
records in the system) → each of their open tasks here (overdue first, then by due date) is suggested to the
teammate on this project with the most room who isn't away and isn't on the task; loads update as moves are
planned. `POST /projects/:id/ai/workload/apply {taskId, from, to, version?}` (swap, audit) and `/decline` (audit).

## 8 · Plan from a sentence

`POST /ai-projects/plan` `{ text, projectId? }` → `{ draft (plain), job }`. The server reads the start ("start 1 Jan",
"from 2027-01-04", "next Monday") and the length ("6 weeks", "30 days", "2 months"); defaults: the next working day,
4 weeks. The AI proposes phases (milestones) and tasks with a start and length in **working days**; the server turns
them into dates with the company's working days and holidays, clamps them inside the plan, and drops anything
that doesn't fit. The plain draft: four phases (Plan, Prepare, Do, Hand over) split by length. Review screen: edit
titles, dates, milestone tick, untick rows; then `POST /ai-projects/plan/save` `{ projectId | newProject {name, code},
items }` creates the project (new) and the tasks (milestones ticked) through the normal routes.

## Screens

Project page → Overview: the "AI status summary" card becomes **Team update** (Generate · Copy · Download PDF);
**Early warnings** and **Workload suggestions** cards under the risks (managers only, each switchable);
**Plan with AI** button in the project header area (managers). Projects page: "Plan a project with AI". All new UI
is lazy (own chunks); phone layout stacks; light/dark tokens; buttons are real buttons (keyboard); text boxes are
`dir="auto"` (Arabic works).

## Tests

Unit: facts → plain text, number check, patterns, suggestions, sentence reading, plan dates, routes (permissions,
switches, AI off). DB: the Prisma sources (slips, staleness, loads) on MySQL and MariaDB. e2e
`backend/e2e/ai-projects-e2e.mjs` against a fake AI (port 4895).

## Owner decisions (16 Dec 2026)

- AI-written text is in each viewer's own language (User.locale `ar` → Modern Standard Arabic, else English), Western
  digits. Early-warning notices (nudges, the weekly notice) are in each recipient's language; the status PDF in the
  generating person's. The plain (no-AI) text follows the same rule (Team update, warning and workload
  reasons, plain plan; Arabic in modules/ai-projects/locale-ar.ts). Health reasons/risks keep the health check's words.
- Workload balancing and early warnings: project managers (their projects), company Managers (own companies) and
  administrators — not employees.
