# Excel on the project board: implementation plan

**Goal:** import and export a project's tasks in Excel from its Kanban board.
**Spec:** `docs/superpowers/specs/2026-12-30-board-excel-design.md` (approved 30 Dec 2026; employees import too, undo only their own).
**Execution:** native, test first, one whole-branch review at the end.

## Global constraints

- No database change; an import never writes to an existing task; push only with the owner's yes.
- English and Arabic; phone to 2000 px; main website chunk at most 460,800 bytes.
- Demo names only (Contoso, Fabrikam, Northwind). No new packages.

## Tasks

1. **Excel writer:** `XlsxColumn.choices {sheet, column, count, strict}` writes a drop-down list (dataValidations after mergeCells); values still text.
2. **Import rules** (`import-fields`, `import-values`, `import-service`): startDate, estimatedHours, categories; Arabic column names and priorities; sample rows skipped by exact title; `column` on each task row; anyone who can open the project imports (`canViewProject`); Super Urgent refused in the preview; warnings for approval and a later start; undo own batch.
3. **Files** (`project-tasks/`): `project-template.ts`, `task-list-export.ts` (rows + sheets), routes `GET /projects/:id/imports/tasks/template.xlsx`, `POST /projects/:id/tasks/export.xlsx {taskIds?}`; route classes, archive guard, audit, per-person limit.
4. **Website:** `components/board-excel/` (menu button, import window), used by Board.tsx; shared import parts moved out of ImportPage; offline "Needs internet".
5. **Words:** English and Arabic catalogs; Learning Hub lesson step; changelog.
6. **Checks:** both databases, browser run, accessibility, review, full test run.

## Review focus

- A ticked task moved, archived or deleted before export: refused in words, nothing exported.
- A person removed from the project mid-import: refused.
- Two team members with the same name in the template list: each distinguishable.
- A file exported in Arabic imported into another project: columns recognised.
- A real task called "Sample ...": never skipped as a sample.
