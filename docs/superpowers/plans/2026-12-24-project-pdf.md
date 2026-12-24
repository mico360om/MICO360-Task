# Whole project as a PDF (24 Dec 2026)

Owner: "Give an option to export the complete project details into pdf that includes the activities and tasks
including the complete details."

## What people get
"Download PDF" in the project page's header → `GET /projects/:id/export.pdf` → `<code>-<name>-project.pdf`, in the
reader's language (Arabic: right to left), with the project's company's name and logo.

## Contents, in order
1. Header (project's badge, name, code, number, client), summary tiles, status breakdown.
2. "Not everything is in this file": only when a limit was reached, each one in a sentence.
3. Contents with page numbers (and PDF bookmarks: every section, every task).
4. Project details, health with its reasons, description, notes; milestones; team.
5. The task list (number, title, status, priority, assignees, due, %, page of its details). Archived tasks last, marked.
6. Every task in full: the task PDF's own sections, drawn by the same code.
7. Meetings, decisions, action items; inspections; KPIs; the project's activity, newest first.

## Access
- Anyone who can see the project; otherwise 404. Client accounts never (route table).
- The project, its team, health, inspections and KPIs are read through the page's own routes as the caller (as the
  Workspace page PDFs do), so nothing more can be printed. Meetings: the check of `/projects/:id/meetings-overview`.
- Tasks: as the task PDF (`asSeenBy`): hidden blockers, hidden source meetings and hidden copies are not named.
- One audit line per file (`project.exported`).

## How
- `task-export.ts`: `taskPdf` = header + `drawTaskSections(doc, task)`; the project PDF calls the same function with
  smaller headings. The single-task PDF stays byte-for-byte what it was (checked before/after).
- The task source learns `loadMany(ids)`: tasks read 25 at a time with their lists, never one query per task.
- `project-export-run.ts` / `-worker.ts`: laid out in a worker thread (as the management report), one at a time, with a
  time limit and a short queue; one file at a time per person.
- Laid out twice: the first pass finds each section's and task's page, the second prints the numbers.
- `pdf-document.ts`: one small addition, `bookmark()`.

## Limits
Chosen by measuring a 300-task project; stated in the file wherever one is reached, and in docs/PROJECT-PDF.md.

## Tests
Unit (builder, limits, Arabic), routes (404, 429, hidden things, audit), worker, DB (source on MySQL/MariaDB), website
button, `e2e/project-pdf-e2e.mjs`; then real files looked at page by page, English and Arabic.
