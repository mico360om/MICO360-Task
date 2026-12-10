import { describe, it, expect } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// 1.34.1 (review 7 Dec 2026, row 63): Prisma applies migrations in folder-name order, so a new folder must sort
// after every folder already there — or a fresh install could run it before one it depends on (docs/MIGRATIONS.md).
// When you add a migration, set NEWEST to its folder name and add one to FOLDERS: the test fails if the new
// folder does not sort last (older lanes merged a few out of order before this test; all are applied everywhere).
const MIGRATIONS = path.resolve(__dirname, '../../prisma/migrations');
const NEWEST = '20261211000000_task_link_and_notification_indexes';
const FOLDERS = 101;

const folders = readdirSync(MIGRATIONS)
  .filter((f) => statSync(path.join(MIGRATIONS, f)).isDirectory())
  .sort();

describe('migration folder order', () => {
  it('names every folder YYYYMMDDHHMMSS_name (the first one aside)', () => {
    for (const f of folders.filter((f) => f !== '0_init')) expect(f).toMatch(/^\d{14}_[a-z0-9_]+$/);
  });

  it('the newest folder sorts last, and no folder was added before it', () => {
    expect(folders.at(-1)).toBe(NEWEST);
    expect(folders).toHaveLength(FOLDERS);
  });
});
