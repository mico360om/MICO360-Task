# Database updates (migrations)

The server applies pending migrations (`Web Portal/backend/prisma/migrations`) every time it starts
(root `server.mjs` runs `prisma migrate deploy`). Two rules keep that safe.

## 1. Write migrations so they can safely run twice

MySQL and MariaDB cannot undo table changes (`CREATE`, `ALTER`, `DROP`) when a migration fails
halfway: the statements before the failure stay done. Prisma then records the migration as failed and
refuses every later start (P3009) until someone fixes it by hand — and the live site stays down.

So write each migration so that running it again after a half-way stop finishes the job instead of failing:

- Prefer one change per migration when a change is risky (a big table, a new unique index on old data).
- Guard each step with a check that works on **both** MariaDB 11.8 (live) and MySQL 8 (self-hosted).
  MySQL 8 has no `CREATE INDEX IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`, so use `information_schema`
  and a prepared statement:

  ```sql
  SET @sql := (SELECT IF(COUNT(*) = 0,
      'CREATE INDEX `notifications_userId_createdAt_idx` ON `notifications`(`userId`, `createdAt`)',
      'DO 0')
    FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'notifications'
      AND index_name = 'notifications_userId_createdAt_idx');
  PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
  ```

  The same works for columns (`information_schema.columns`) and foreign keys
  (`information_schema.table_constraints`).
- Data changes (`UPDATE`, `INSERT … SELECT`) should be written so a second run changes nothing more
  (for example `WHERE newColumn IS NULL`).
- Try a new migration twice on a copy before release: apply it, run its SQL again by hand, and check
  that nothing fails.

## 2. Name new migration folders so they sort last

Prisma applies migrations in the order of their folder names. A new folder must sort **after** every
folder already there, or a fresh install could apply it before a migration it depends on. Use the
date and time it was written (`YYYYMMDDHHMMSS_short_name`); if the newest folder is dated later than
today (it happens), date the new one after it.

When you add a folder, set `NEWEST` to its name and add one to `FOLDERS` in
`Web Portal/backend/src/lib/migration-order.test.ts`. That unit test fails when the folder named
`NEWEST` does not sort last, or when a folder was added that sorts before it.

## If an update stopped halfway

The server prints the steps when it refuses to start (P3009 / P3018). In short:

1. Back up the database.
2. Compare the failed migration's `migration.sql` with the database and undo what already ran.
3. Mark it rolled back: `npx prisma migrate resolve --rolled-back <name>` — or, without a shell
   (Hostinger), in phpMyAdmin:
   `UPDATE _prisma_migrations SET rolled_back_at = NOW() WHERE migration_name = '<name>' AND finished_at IS NULL;`
4. Start the server again; the migration runs again from the start.

If every statement had in fact run, mark it applied instead
(`npx prisma migrate resolve --applied <name>`).
