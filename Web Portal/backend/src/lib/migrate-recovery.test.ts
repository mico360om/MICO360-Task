import { describe, it, expect } from 'vitest';
import { migrateRecoverySteps } from './migrate-recovery';

// 1.34.1 (review 7 Dec 2026, row 15): a half-applied migration gets plain recovery steps at start-up.
describe('migrateRecoverySteps', () => {
  it('names the failed migration and gives shell and phpMyAdmin steps for P3009', () => {
    const output = [
      'Error: P3009',
      '',
      'migrate found failed migrations in the target database, new migrations will not be applied.',
      'The `20261210010000_room_booking_company_project` migration started at 2026-12-10 09:00:00 UTC failed',
    ].join('\n');
    const steps = migrateRecoverySteps(output)!;
    expect(steps).toContain('20261210010000_room_booking_company_project');
    expect(steps).toContain('npx prisma migrate resolve --rolled-back 20261210010000_room_booking_company_project');
    expect(steps).toContain("UPDATE _prisma_migrations SET rolled_back_at = NOW() WHERE migration_name = '20261210010000_room_booking_company_project'");
    expect(steps).toContain('backup');
  });

  it('handles P3018 (this run’s migration failed)', () => {
    const output = 'Error: P3018\n\nA migration failed to apply.\n\nMigration name: 20261211000000_indexes\n\nDatabase error code: 1061';
    expect(migrateRecoverySteps(output)).toContain('--rolled-back 20261211000000_indexes');
  });

  it('says nothing for other failures (database away, wrong password)', () => {
    expect(migrateRecoverySteps("Error: P1001: Can't reach database server at `127.0.0.1:3306`")).toBeNull();
    expect(migrateRecoverySteps('')).toBeNull();
  });
});
