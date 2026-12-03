# Excel / CSV import — design (3 Dec 2026)

Owner request (2 Dec, answers 3 Dec): bring tasks, people, guest contacts and projects in from a
spreadsheet. Website + server only. Builds on v1.27.1 (44d3a352), branch `feat/excel-import`.

## What can be imported, and by whom

| Kind | Columns | Who | Where it lands | "Already here" when |
|---|---|---|---|---|
| Tasks | Title*, Description, Assignees, Due date, Priority, Status, Tags, Checklist | administrators and whoever runs the project (owner, named manager, MANAGER member — `canManageProject`) | one project, picked first | a live task in that project has the same title (case and spaces aside) |
| Users | First name*, Last name*, Email*, Job title, Company, Role | administrators | User Management | a user (not deleted) has the same email |
| Guest contacts | Name*, Company, Designation, Email, Phone | administrators (as the Guest contacts page) | one company's guest list, picked first | a guest of that company has the same email, or the same phone digits |
| Projects | Name*, Code*, Company, Manager, Start date, Target date | administrators | Projects | a project (live) has the same code |

`*` required. Matching rows are skipped and shown as **"Already here — skipped"**; an import never
changes an existing record. A row that repeats an earlier row of the same file is skipped the same
way ("Same as row 4 in this file").

## Flow (one page, `/import?kind=…`)

1. **Upload** — pick the kind (and the project / company), choose an `.xlsx` or `.csv` file (5 MB,
   1,000 data rows at most), or **Download the template** (the right columns and one example row with
   demo names: Contoso, Fabrikam, Northwind).
2. **Match columns** — each of the file's headers is matched to a field by name (aliases: "Assigned
   to" → Assignees, "Due" → Due date, "E-mail" → Email …). The person can change any match or set a
   column to "Don't import". A required field left unmatched blocks the next step, in words.
3. **Preview** — counts and a table: **Ready** / **Already here — skipped** / **Problems**, each row
   with its row number and, for problems, every problem in plain words ("Row 7: No title.",
   "Unknown assignee: Sam Doe", "Due date 31/02/2026 isn't a real date"). "Download the rows with
   problems" gives an .xlsx of those rows (the file's own columns + a Problem column) to fix and
   import again. Users: the **Send welcome emails now** tick (on by default).
4. **Import** — the ready rows are checked again and added; the answer says how many were added,
   skipped and had problems. The page then shows the import in **Recent imports**.

**Recent imports** (same page): the person's own imports of the last 30 days. Within 24 hours of an
import, **Undo this import** removes what it added:
- tasks go to the Recycle Bin, together (one bin batch, so they restore together);
- users, projects and guests are removed only if nothing has used them yet; the rest stay and the
  answer lists each one with the reason ("Has signed in", "Has tasks", "Is on a task" …).

Entry points: Projects page → "Import projects"; a project's page → "Import tasks" (people who run
it); User Management → "Import users"; Guest contacts → "Import guests". The page is lazy-loaded.

## Reading the file

- `.xlsx`: the existing dependency-free reader (`lib/office-preview.ts`, zip-bomb caps, one-pass XML)
  — a new export `readSheetRows` gives the first sheet's rows with raw cell values. No new library.
- `.csv`: a small RFC 4180 parser (quotes, doubled quotes, CRLF/LF, UTF-8 BOM; `;` or `,` delimiter
  picked from the header line).
- The first non-empty row is the header row. Empty rows are ignored. Row numbers shown are the
  spreadsheet's own (header = row 1).
- A leading apostrophe added by our own problem file (formula guard) is removed on reading.

## Values

- Dates: `2026-12-31`, `31/12/2026` and `31-12-2026` (day first), `31 Dec 2026`, `Dec 31, 2026`,
  and Excel's date numbers. Anything else is a problem in words.
- Priority: Low, Normal (also "Medium"), High, Urgent; blank = Normal.
- Status (tasks): the project's column by name, or by kind ("To do", "In progress", "Done" …);
  blank = the project's first column.
- Assignees: names, emails or usernames separated by `,` or `;`; each must be an active member of the
  project's team (`assigneeService.eligibleAssignees`). Unknown → "Unknown assignee: X"; not on the
  team → "X isn't on this project's team". Blank = nobody (the import never falls back to the owner).
- Tags: `,` or `;` separated. Checklist: one item per line (or `;`).
- Users: Role is Administrator or Employee (blank = Employee); Client is refused ("Client accounts are
  made on the Clients page"). Company by name or code, several with `;`; blank = User Management's
  default (picked company, else the site's only one). Username = the email's first part, made unique.
- Projects: Code as the New project form normalises it; a code used by a deleted project is a problem
  (codes are never reused). Manager by email / username / name: an active person, made the project's
  owner and manager. Company by name or code; blank = the usual default.
- Guests: the Guest contacts checks (`checkGuest`).

## Server

Module `modules/imports/`:
- `import-fields.ts` — the four kinds' fields, aliases, header matching; templates' example rows.
- `import-read.ts` — file → `{ headers, rows }` (xlsx via office-preview, csv parser).
- `import-values.ts` — date / priority / list / name parsing.
- `import-files.ts` — template and problem-rows workbooks (lib/xlsx-writer; formula guard).
- `import-service.ts` — `read`, `preview`, `run`, `list`, `undo`, over Prisma for lookups and the
  existing services for writes (taskService.createTask, userService.createUser,
  projectService.createProject, the guest list's own create, welcomeService.sendMany,
  userService.deleteUser, binService.deleted).
- `import-routes.ts`.

Routes (all staff; each in `route-classes.ts`):

| Route | Class | Notes |
|---|---|---|
| `GET /imports/templates/:kind` | shared | `?format=xlsx|csv`; static content |
| `POST /imports/read` | own | multipart file → headers, rows, suggested matches |
| `POST /imports/problems` | own | rows + problems → .xlsx |
| `GET /imports` | own | the caller's recent imports |
| `POST /imports/:id/undo` | own | the caller's own import, within 24 h; re-checks the right to import |
| `POST /projects/:projectId/imports/tasks/preview` | object | canManageProject |
| `POST /projects/:projectId/imports/tasks` | object | canManageProject |
| `POST /imports/:kind/preview` | admin | kind = users / projects / guests |
| `POST /imports/:kind` | admin | |

Preview and import are stateless: the page sends the rows back with the matches (≤ 1,000 rows), and
the import checks everything again — what was ready at preview time may have changed.

## Data

New tables only (migration `20261203010000_imports`):

- `import_batches` — id, kind, createdById, projectId?, companyId?, fileName, added, skipped,
  problems, createdAt, undoneAt?, undoneById?, undoResult (JSON: kept items with reasons).
- `import_batch_items` — batchId, entityId, rowNumber, label, removedAt?.
- `users.jobTitle` (VARCHAR 120, nullable) — new column; shown and edited on Edit user.

## Audit

`imports` module: `import.tasks|users|projects|guests` (counts, file name, project / company,
welcome emails sent) and `import.undo` (removed, kept with reasons). Created users and projects also
get their usual `user.create` / `project.create` lines; binned tasks their `task.deleted` lines.

## Not included

No updating existing records, no attachments, no recurring tasks, no guests on tasks, no categories,
no meeting import. No per-task "assigned to you" notices on import (one import could send hundreds).
