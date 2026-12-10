/**
 * 1.34.1 (review 7 Dec 2026, row 15): a database update (migration) that stopped halfway leaves Prisma refusing
 * every later `migrate deploy` (P3009: a failed migration is recorded; P3018: this run's migration failed). The
 * server still refuses to start on a half-applied database — safety first — but the start-up (root
 * server.mjs) now prints these plain recovery steps, which work on Hostinger too (no shell: phpMyAdmin).
 * Returns null for any other failure (the database unreachable, a wrong password, ...).
 */
export function migrateRecoverySteps(output: string): string | null {
  const code = /\bP30(09|18)\b/.exec(output);
  if (!code) return null;
  const name = /`?(\d{14}_[A-Za-z0-9_]+)`?/.exec(output)?.[1] ?? '<the migration named above>';
  return [
    '',
    `The database update "${name}" stopped halfway (Prisma ${code[0]}). The server will not start until it is fixed,`,
    'so that it never runs on a half-updated database. Nothing else was changed. To recover:',
    '',
    '  1. Take a backup of the database first (hPanel > Databases > phpMyAdmin > Export, or mysqldump).',
    `  2. Open "Web Portal/backend/prisma/migrations/${name}/migration.sql" and compare it with the database:`,
    '     see which of its statements already ran (the tables, columns or indexes it adds are there).',
    '  3. Undo the statements that ran (drop what it added), so the database is as it was before the update.',
    '  4. Mark the update as rolled back. With a shell, in "Web Portal/backend":',
    `       npx prisma migrate resolve --rolled-back ${name}`,
    '     Without a shell (Hostinger), run this in phpMyAdmin on the app\'s database:',
    `       UPDATE _prisma_migrations SET rolled_back_at = NOW() WHERE migration_name = '${name}' AND finished_at IS NULL;`,
    '  5. Start the server again (Hostinger: Redeploy, or Restart). The update then runs again from the start.',
    '',
    'If every statement had in fact run, mark it as applied instead of steps 3-4:',
    `       npx prisma migrate resolve --applied ${name}`,
    `  or in phpMyAdmin: UPDATE _prisma_migrations SET finished_at = NOW(), logs = NULL WHERE migration_name = '${name}' AND finished_at IS NULL;`,
    'More in docs/MIGRATIONS.md.',
    '',
  ].join('\n');
}
