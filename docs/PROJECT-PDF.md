# The whole project as one PDF

**Download PDF** in the header of a project's page saves the complete project as one file: its details, every task in
full, its meetings, inspections, KPIs and activity. `GET /projects/{id}/export.pdf` makes it.

## Who may download it, and what it shows

- Anyone who can open the project. Everyone else, client accounts included, gets "Project not found." (404) or no access.
- The file shows what **this reader** would see in the app, never more:
  - Health, team, meetings, inspections and KPIs are read from the project page's own addresses as the reader. A part
    whose page refuses them is left out.
  - A linked task they can't open is not named (nor in the activity). A meeting they can't open is "A meeting you’re not
    part of".
  - The team is listed by name and role, never by email address.
- It is in the reader's language (Arabic is right to left) with the project's company name and logo. What people typed,
  and the lines of the activity, stay as they were written.
- Each download is in the Audit log (`project.exported`).

## What is in it

Header with the project's badge, code, number and client · tiles · **Not everything is in this file** (only when a limit
was met) · contents with page numbers · project details, description and notes · tasks by status · milestones · team ·
task list with the page each task is on · every task in full (as its own PDF prints it) · meetings, decisions, action
items · inspections · project KPIs · project activity, newest first. Archived tasks are marked; deleted ones are not in
it. The PDF's bookmarks list the sections and every task. A part there is nothing of is not printed.

## Limits

Whatever a limit leaves out is said on the first page, and again where it happened.

| What | At most | Why |
| --- | --- | --- |
| Tasks printed in full | 500 (board order, archived last) | about 20 s and 570 pages; the rest are still in the task list |
| Tasks in the task list | 3,000 | about 25 rows a page |
| Attached pictures shown | 200 in the file (and the task PDF's own limit in each task) | each adds about 10 KB and must be read and made smaller first; the others are listed by name. Every task gets its first picture before any task its second |
| Time reading pictures | 40 s | a slow disk can't hold the file up |
| Activity in each task | latest 20 | the task's own PDF has the latest 50 |
| Project activity | latest 300 | |
| Meetings | 300 past, 100 coming | |
| Decisions · action items | 500 · 1,000 | |
| Inspections | 500 | |
| Files | one at a time per person, 5 a minute | a second one gets a plain message (429) |
| Waiting | one long PDF at a time for the whole site (projects, monthly reports, the Error Log); 10 may wait | a project is read only when its turn comes; closing the page stops it |
| Making one file | 180 s, 768 MB | then "The PDF couldn’t be made. Please try again." |

Measured on a development PC (24 Dec 2026, MariaDB 11.8, from pressing the button to having the file; descriptions,
checklists, comments, 8–45 activity lines a task, pictures 1600×1200):

| Project | Time | Size | Pages |
| --- | --- | --- | --- |
| 40 tasks, 14 pictures | 3–4 s | 0.4 MB | 53 |
| 300 tasks, 200 pictures | 13–16 s (Arabic 17–19 s) | 3.1 MB (Arabic 3.5 MB) | 336 |
| 700 tasks with 260 pictures (500 tasks in full, with theirs) | 19–26 s | 4.3 MB | 569 |

The process that made the 700-task file used about 500 MB in all. A smaller server is slower: allow a few times as long.

## How it is made

`Web Portal/backend/src/modules/project-export/`: the routes gather the data (tasks 25 at a time, one set of queries for
each 25), a worker thread lays the file out (`project-pdf-run.ts`, `project-pdf-worker.ts`), so the server goes on
answering; files are made one after another. The layout runs twice, first only measuring, to know the page numbers. The
task sections are the task PDF's own (`drawTaskOfProject` in `modules/tasks/task-export.ts`).

Tests: `project-export*.test.ts`, `project-pdf-run.test.ts`, `tests/integration/project-export-source.test.ts` (database),
and `e2e/project-pdf-e2e.mjs` (browser).
