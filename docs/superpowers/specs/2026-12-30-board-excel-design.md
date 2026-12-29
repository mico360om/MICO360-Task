# Excel import and export on the project board: design

Requested 30 December 2026. Website and server only. **Approved 30 December with one change: employees can import too.**

## Goal

Staff on a project can add many tasks from Excel without leaving its board, and anyone on the project can take its task list out to Excel.

## Your answers

- A task that already exists in the project is **skipped**. Import never changes an existing task (same as the 3 December rule).
- **Everyone who can open the project** can export, except clients.
- **Employees can import too**, only into projects they belong to. They can undo only their own import, within 24 hours. They still cannot delete any other task.

## Two ways to build it

1. **Reuse the import that exists, in a window on the board (chosen).** The checks, preview, problem file and 24-hour undo are already in use.
2. Build a separate import for boards. Rejected: two sets of rules would drift apart.

## What people will see

An **Excel** button in the buttons above a project's board, on the Kanban Board page and on the project's Board tab:

- **Import tasks from Excel**: everyone on the project
- **Download template**: everyone on the project
- **Export all tasks**: everyone on the project
- **Export selected tasks**: everyone on the project, once tasks are ticked with Select

The All projects board does not get it, because this works one project at a time. An archived project offers export only. Offline, the button says it needs the internet.

### Import window

1. **File:** download this project's template, or choose an Excel or CSV file.
2. **Columns:** shown only if a column could not be recognised.
3. **Preview:** the tasks grouped under the board column they will go to, with counts of Ready, Already here (skipped) and Problems. Each problem is in plain words, and the rows with problems can be downloaded.
4. **Import:** the board refreshes by itself for everyone who has it open. The result offers **Undo** (24 hours; the tasks go to the Recycle Bin).

### Project template

- **Tasks** sheet: the columns below, plus the project's own extra fields, with sample rows in demo names. Rows still marked as samples are ignored on import, so nobody adds them by mistake.
- Drop-down lists for Status (this project's columns), Priority and Category.
- **Lists** sheet: this project's columns, categories and team members, to copy from.
- **How to fill it in** sheet, in English or Arabic.

## Columns

| Column | Import | Export |
|---|---|---|
| Title, Description, Assignees, Status, Priority, Due date, Tags, Checklist | Yes (today) | Yes |
| The project's extra fields | Yes (today) | Yes |
| Start date, Estimated hours, Categories | **New** | Yes |
| Task number, Progress, Milestone, Overdue, Created by, Created on, Completed on, Last changed | Ignored | Yes |

- **Export all** means every current task of the project on every date, whatever filters the board shows. Archived and deleted tasks are left out.
- The export has a second sheet with the number of tasks in each column.
- An exported file can be imported into another project. In the same project its tasks are skipped.

## Rules that stay the same

- At most 1,000 rows and 5 MB per import.
- Assignees must be on the project's team. No "assigned to you" notices are sent for an import.
- Imported tasks appear on the board as new tasks do today.
- Tasks imported into a Done column follow today's rules for finished tasks.
- The Import page and its button on the project page stay as they are, and also gain the three new columns.
- Exports are recorded in the audit log, as project PDFs are.

## Risks and how they are handled

- **Existing data:** no database change, and no existing task is written to.
- **Formulas in cells:** text that a spreadsheet could run as a formula is kept as text.
- **Privacy:** the export checks access to the project again on the server, and contains only what that person can see on the website. Selected tasks from another project are refused.
- **Large projects:** the number of exports each person can make per minute is limited.

## Not included

Updating existing tasks, comments, attachments and repeating rules in the file, the phone app, and the browser extension.

## Testing before any release

Server and website tests, both databases, a real browser run (template, fill in, preview, import, second open board refreshes, undo, export all and selected), files opened by an independent reader, English and Arabic, phone to wide screens, and accessibility. Then the full test run. Publishing needs your separate yes.

The Learning Hub lesson about importing also gets the new steps.

## Added 30 December: Meetings page

The Meetings page also gets **Export to Excel**. The file holds the meetings the page shows, in its order, with its search, filters, sorting and "My meetings". The server checks again that the person may see each meeting.
