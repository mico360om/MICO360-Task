# Error Log: delete one or several (design note, 11 Dec 2026)

Owner-approved. Administrators only (same guard as every `/error-log` route).

## Behaviour
- Each error row has a bin button ("Delete"). It asks: "Delete this error and its N occurrences? This can't be undone." and removes the row and all its occurrences for good.
- Each row has a tick box; the list header has "Select all shown" (only the rows now shown, so it follows the filters and "Show older ones"). With one or more ticked a bar shows "{n} selected", Delete and Cancel. Delete asks once: "Delete {n} errors and their occurrences? This can't be undone."
- No tombstone: if the same error happens again it is recorded as a new row. "Mark as fixed" is unchanged.
- After a delete the list and counts are refetched, the selection is cleared and the deleted rows' detail cache is dropped.
- Touch screens: 44 px targets (TOUCH_SQUARE / TOUCH_TALL); everything is a real button/checkbox, so keyboard works. The page is a list (not a table), so on a phone each row simply wraps.

## Server
- `DELETE /api/v1/error-log/:id` and `POST /api/v1/error-log/delete` body `{ ids: string[] }` (zod: 1-500, unique). Both answer `{ data: { deleted: n } }`; unknown ids are ignored and `n` counts the rows that really went.
- `ErrorLogRepository.deleteGroups(ids)` deletes events then groups in one transaction (memory and Prisma versions) and returns the rows that existed (id, title). `service.deleteErrors(ids)` wraps it.
- One Audit Log entry per request when something was deleted: module `error-log`, action `error-log.deleted`, `newValue { count, ids, titles }` (first 20, titles cut to 120 characters); `entityId` is set only for a single delete.
- The web client sends lists over 500 ids in several requests.

## Tests
Route tests (guards, validation, audit), service + memory repository, a DB integration test (MySQL and MariaDB), and page tests (dialog wording, single/bulk, select all, failure, selection cleared).
