# Custom task fields per project — design (15 Dec 2026)

Owner request: "Custom fields per project. Extra fields on tasks such as 'Site', 'Cost' or 'PO number', which can be
searched, filtered and exported to Excel." The owner said implement; the calls below are the builder's and are listed
in the report so the owner can correct them.

## Decisions (builder's calls)

- **Who defines**: admins, Managers (company-wide role, their companies) and the project's managers — the same
  `canManageProject` check that guards a project's categories. Shown as a "Task fields" section of the project's
  New/Edit form (after it is saved, like Categories). Everyone else sees the fields and fills them on tasks they may edit.
- **Types**: Text (200), Long text (5,000), Number, Money (a currency per field, default OMR, 3 decimals), Date,
  Dropdown (single choice, 1–50 options in order), Yes/No, Link (http/https URL). Each field: name (≤ 60, unique in
  its project, case and spaces aside), optional help text (≤ 200), "Required", "Show on cards" (at most 2 shown),
  "Clients can see", order. At most 25 fields per project (archived ones count).
- **Required**: checked by the website's task form only (new + edit). The server never refuses a save for a missing
  value, so old tasks, imports, moves, copies, the offline queue and the phone app keep working.
- **Archive, not delete**: archiving hides a field everywhere (form, panel, table, cards, filters, export) but keeps
  its values; "Use again" brings them back. Delete is offered for an archived field only, says how many tasks have a
  value and needs a typed-free confirm ("Delete the field and its N values"); it removes the values for good.
- **Copy from another project**: "Copy fields from another project" (projects the person can see) adds that
  project's live fields not already there by name; never values.
- **Moving a task** to another project keeps a value when the new project has a live field with the same name
  (case and spaces aside) and the same type (Dropdown: the value must be one of its options); the rest are dropped and
  named in the move preview ("Task fields not in Northwind Tower: Cost, Site"). Recorded in the history.
- **Merging tasks**: the main task keeps its own values; an empty field takes the first merged task's value (main
  project's fields by name+type). Undo puts the main task's values back. Conflict picker: not built (see follow-ups).
- **Values** are stored as text in their canonical form (number "1250.5", money "150.000", date "2026-12-15",
  yes/no "yes"/"no", dropdown the option's text, link the URL). Renaming a dropdown option renames the stored values.
- **History**: "Cost changed from 120.000 OMR to 150.000 OMR", "Site set to Rig 3", "PO number cleared"
  (activity `FIELD_CHANGED`, with the actor and the Sign in as layer like every task activity).
- **Search**: the field's name and value are part of the task search document (top-bar search and the results page);
  a match shows "Site: Rig 3". Number values are found as written ("150" finds 150.000 via its text).
- **Filters** (board, list and table): one "Task fields" filter per field — text/long text/link "contains",
  number/money/date "from–to", dropdown pick one or more, yes/no. Client-side over the loaded tasks, as the guest and
  category filters are.
- **Table view**: one column per live field, hidden by default, shown with the existing column picker, sortable.
- **Cards**: up to two fields ticked "Show on cards" show as a small "Site: Rig 3" line when the task has a value.
- **Export / import**: the task Excel/CSV export adds one column per live field of the exported project(s) (named
  after the field; money with its currency in the header). Excel import maps a column to a field by name (case and
  spaces aside); a value that doesn't fit the type is left out and named in the row's problems, never blocking.
- **Task PDF**: a "Task fields" block with the filled fields.
- **Client view / Client portal**: never sent unless "Clients can see" is ticked; then only those fields' values.
- **Offline app**: task rows carry `fields`, so the saved copy shows them; saving goes through
  `PUT /tasks/:id/fields`, which the offline layer queues like other task edits where its patterns allow (see
  follow-ups).
- **Templates**: a project template does not carry fields in this release (follow-up; "Copy fields from another
  project" covers setting up a new project).
- **MICO AI / Describe task**: not in this release (follow-up).

## Data (additive migration `20261222000000_task_fields`)

- `project_task_fields`: id, projectId → projects (cascade), name VARCHAR(60), nameKey VARCHAR(160) unique per
  project, type VARCHAR(20), options JSON (dropdown `[{id,label}]`), currency VARCHAR(3), required, helpText
  VARCHAR(200), position, showOnCard, clientVisible, archivedAt, createdById, createdAt, updatedAt.
- `task_field_values`: id, taskId → tasks (cascade), fieldId → project_task_fields (cascade), value TEXT,
  updatedById, updatedAt; unique (taskId, fieldId), index fieldId.

## API (all `object` class in companies/route-classes.ts; writes refused for an archived project/task)

- `GET    /projects/:id/task-fields` — the list (archived ones too, marked; `canManage`; usage counts for managers).
- `POST   /projects/:id/task-fields` — add.
- `PUT    /projects/:id/task-fields/order` — `{ orderedIds }`.
- `POST   /projects/:id/task-fields/copy` — `{ fromProjectId }` (the person must see that project).
- `PUT    /projects/:id/task-fields/:fieldId` — change, archive (`archived: true`) or use again.
- `DELETE /projects/:id/task-fields/:fieldId` — archived fields only; removes its values.
- `PUT    /tasks/:id/fields` — `{ values: { [fieldId]: string | null } }`; only the fields sent change.

Task rows (`GET /tasks…`, boards, My Tasks, the task panel) carry `fields: { [fieldId]: string }`.

## Testing

Unit (pure value rules, service with the DB suite on MySQL 8 and MariaDB 11.8.9, routes with a stub service,
route-class and archive-guard scans), frontend component tests (editor, form, panel, filter, table, card), and the
Playwright run `backend/e2e/custom-fields-e2e.mjs`: define → fill → filter → search → export → import → move →
client view hidden, plus phone width.

## Built (15 Dec 2026) — differences from the plan above

- Import: a value that does not fit its field ("lots" in Cost) is a problem on that row, so the row is not imported and is listed — the same rule as every other import column (not "left out and named").
- Client view share links (read-only links) never show fields; only the Client portal does, for "Clients can see" fields.
- Merge: the main task keeps its own values (in its final project, by name and type); an empty field takes the first merged task's value. Where the tasks have different values, the merge dialog asks which to keep (see follow-ups). Undo puts the main task's values back.
- Repeating tasks: each new copy starts with the same values (live fields).
- Offline (installed app): field lists are kept with the saved copy; a field change made offline waits in the outbox as "fields.set" (last write wins: no clash check), sent as PUT /tasks/:id/fields.
- Filters: Board, a project's Tasks tab and My Tasks have a "Task fields" filter panel; columns and filters join fields of the same name and type across projects (money: same currency).
- Follow-ups built the same day (additive migration `20261222000100_template_task_fields`: project_templates.taskFields JSON):
  - Project templates: "Save as template" keeps the project's live fields (settings and dropdown options); a project made from the template starts with them (read again defensively: a broken entry, a name used twice or anything over 25 fields / 2 on cards is left out). The template editor lists them read-only; changing them is done in a project.
  - Duplicate: the review form is filled in with the original's values (its own project's fields; another project starts empty) and saves them on the copy; Bulk Duplicate copies them by name and type.
  - Import: the project's live fields are "Imports as" choices ("Site (task field)"), and a column named like a field shows as matched to it.
  - Merge: the preview lists the fields the tasks have different values for (`fieldDifferences`); the dialog asks which to keep (the main task's by default) and sends `fieldChoices` (field id → task id; a choice without a value is a 400). The main task's values for archived fields stay when it stays in its project.
  - Describe it in plain English: fills a field only from "Name: value" or "Name = value" in the note, checked as the form checks it (a dropdown must be one of its options); the AI is not asked, so nothing is guessed. MICO AI chat actions do not set fields.
  - Required stays website-only; client share links never show fields.
