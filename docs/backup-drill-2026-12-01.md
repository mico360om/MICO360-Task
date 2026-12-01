# Backup restore drill — 1 December 2026 (MICO360 Tasks 1.25.1)

A practice run of the real tools, on MariaDB 11.8.9 (the live site's database), to prove a backup can be restored.

## What was done

1. A fresh database (`mico360_t_drill_src`) with every migration and the demo data (`prisma/seed.ts`), plus one
   uploaded file.
2. `npm run backup:create -- --env-file drill.env` → `mico360-tasks-backup-2026-12-01-1957-….tar.gz`
   (30 KB, 129 tables, 528 rows, 1 file).
3. `npm run backup:restore -- <file> --check` → "The copy is whole".
4. `npm run backup:restore -- <file> --into mico360_t_drill_dst --files-into <new folder>` → "Every table and file was
   read back and matches the copy".
5. Our own comparison of the two databases, table by table (row count and `CHECKSUM TABLE`), and of the files.

## Result: passed

- Same 129 tables in both. Every table holding the site's data (tasks, comments, projects, users, meetings,
  bookmarks, training …) has the same rows and the same checksum. The uploaded file is identical.
- Three expected differences:
  - `backup_runs` — the entry for the copy being made is left out of the restored list (the tool says so).
  - `_prisma_migrations` — the same 88 migrations, applied again by the restore (new timestamps).
  - `job_locks` — the copy holds the backup's own lock as it was while the copy was made (free 5 minutes after
    that time), so a restored site runs its next backup normally.
- The restore's own count (128 tables, 440 rows) leaves out the migrations table (88 rows): 528 − 88 = 440.

## Notes for a real restore

Follow `docs/BACKUPS.md`: restore into a new, empty database and a new files folder, then point `DATABASE_URL` and
`UPLOAD_DIR` at them and restart. An encrypted copy needs its `BACKUP_ENCRYPTION_KEY` (`--key-file`). Repeat this drill
after any release that changes the database (a new migration), and at least every three months.
