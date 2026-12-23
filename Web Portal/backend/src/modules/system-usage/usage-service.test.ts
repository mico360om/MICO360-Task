import { describe, expect, it } from 'vitest';
import { createUsageService, type UsageDay, type UsageServiceDeps } from './usage-service';
import type { FileSum } from './usage-rules';

const GB = 1024 ** 3;
function setup(over: Partial<{ files: number; database: number; backups: number; application: number; sums: FileSum[]; state: unknown }> = {}) {
  let state: unknown = over.state;
  const days = new Map<string, UsageDay>();
  const alerts: { level: number; usedBytes: number; planBytes: number }[] = [];
  const ranges: unknown[] = [];
  let today = '2026-12-23';
  const use = { files: 4 * GB, database: 1 * GB, backups: 2 * GB, application: 1 * GB, ...over };
  const deps: UsageServiceDeps = {
    data: {
      fileSums: async (range) => {
        ranges.push(range);
        return over.sums ?? [
          { module: 'tasks', userId: 'u1', bytes: 3 * GB, files: 30 },
          { module: 'chat', userId: 'u2', bytes: 0.5 * GB, files: 5 },
        ];
      },
      people: async () => [
        { id: 'u1', name: 'Hana Test', companyId: 'c1', companyName: 'Contoso' },
        { id: 'u2', name: 'Omar Test', companyId: 'c2', companyName: 'Fabrikam' },
      ],
      databaseBytes: async () => use.database,
      days: async (since) => [...days.values()].filter((d) => d.day >= since).sort((a, b) => a.day.localeCompare(b.day)),
      saveDay: async (d) => void days.set(d.day, d),
    },
    folders: { files: async () => use.files, backups: async () => use.backups, application: async () => use.application, free: async () => 50 * GB },
    kv: { read: async () => state, write: async (v) => void (state = v) },
    alertAdmins: async (a) => void alerts.push(a),
    today: () => today,
  };
  return { svc: createUsageService(deps), use, days, alerts, ranges, setToday: (d: string) => (today = d), state: () => state };
}

describe('System Usage: the overview', () => {
  it('adds the four parts into the total; without a plan size there is no percentage', async () => {
    const { svc } = setup();
    const o = await svc.overview({});
    expect(o.totals).toMatchObject({ filesBytes: 4 * GB, databaseBytes: GB, backupsBytes: 2 * GB, applicationBytes: GB, totalBytes: 8 * GB, freeBytes: 50 * GB });
    expect(o.plan).toEqual({ planGb: null, planBytes: null, percent: null, level: 'none', leftBytes: null });
  });

  it('shows every module, with "other" as the files folder minus the counted files', async () => {
    const { svc } = setup();
    const o = await svc.overview({});
    expect(Object.fromEntries(o.modules.map((m) => [m.module, m.bytes]))).toEqual({
      tasks: 3 * GB, chat: 0.5 * GB, other: 0.5 * GB, database: GB, backups: 2 * GB, application: GB,
    });
    expect(o.modules[0]!.module).toBe('tasks');
    expect(o.filtered).toBe(false);
  });

  it('never shows a negative "other" (files counted but gone from the folder)', async () => {
    const { svc } = setup({ files: 1 * GB });
    const o = await svc.overview({});
    expect(o.modules.find((m) => m.module === 'other')).toBeUndefined();
  });

  it('with a filter on, only the files that match are listed — no database, backups or application', async () => {
    const { svc, ranges } = setup();
    const o = await svc.overview({ companyId: 'c1', from: '2026-12-01', to: '2026-12-23' });
    expect(o.filtered).toBe(true);
    expect(o.modules.map((m) => m.module)).toEqual(['tasks']);
    expect(o.companies.map((c) => c.name)).toEqual(['Contoso']);
    expect(o.totals.totalBytes).toBe(8 * GB); // the hosting space itself is never filtered
    expect(ranges.at(-1)).toEqual({ from: new Date('2026-12-01T00:00:00.000Z'), to: new Date('2026-12-24T00:00:00.000Z') });
  });

  it('lists the companies and people to pick from', async () => {
    const { svc } = setup();
    const o = await svc.overview({});
    expect(o.pick.companies).toEqual([{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }]);
    expect(o.pick.people.map((p) => p.name)).toEqual(['Hana Test', 'Omar Test']);
  });
});

describe('System Usage: the plan size', () => {
  it('is saved, and gives the percentage, level and space left', async () => {
    const { svc } = setup();
    await svc.setPlanGb(10);
    const o = await svc.overview({});
    expect(o.plan).toEqual({ planGb: 10, planBytes: 10 * GB, percent: 80, level: 'warn', leftBytes: 2 * GB });
    await svc.setPlanGb(null);
    expect((await svc.overview({})).plan.planGb).toBeNull();
  });
  it('refuses a size that is not a sensible number of GB', async () => {
    const { svc } = setup();
    await expect(svc.setPlanGb(0)).rejects.toThrow(/between/);
    await expect(svc.setPlanGb(-5)).rejects.toThrow(/between/);
    await expect(svc.setPlanGb(1e9)).rejects.toThrow(/between/);
    await expect(svc.setPlanGb(Number.NaN)).rejects.toThrow(/between/);
  });
  it('keeps the warning memory when the plan size changes', async () => {
    const { svc, state } = setup({ state: { planGb: 10, warned: 80 } });
    await svc.setPlanGb(20);
    expect(state()).toEqual({ planGb: 20, warned: 80 });
  });
});

describe('System Usage: the daily record and the warnings', () => {
  it('saves one row a day (the same day again replaces it) and it shows in the history', async () => {
    const { svc, days, use, setToday } = setup();
    await svc.recordDay();
    use.files = 5 * GB;
    await svc.recordDay();
    expect(days.size).toBe(1);
    expect(days.get('2026-12-23')).toMatchObject({ filesBytes: 5 * GB, totalBytes: 9 * GB });
    setToday('2026-12-30');
    use.files = 6 * GB;
    await svc.recordDay();
    const o = await svc.overview({});
    expect(o.history.map((d) => d.day)).toEqual(['2026-12-23', '2026-12-30']);
    expect(o.growthPerWeek).toBe(1 * GB);
  });

  it('warns the admins once at 80% and once at 90%, never without a plan size', async () => {
    const { svc, alerts, use } = setup();
    await svc.recordDay();
    expect(alerts).toHaveLength(0);
    await svc.setPlanGb(10);
    await svc.recordDay();
    await svc.recordDay();
    expect(alerts).toEqual([{ level: 80, usedBytes: 8 * GB, planBytes: 10 * GB }]);
    use.files = 5.5 * GB;
    await svc.recordDay();
    await svc.recordDay();
    expect(alerts.map((a) => a.level)).toEqual([80, 90]);
    use.files = 1 * GB;
    await svc.recordDay();
    use.files = 4 * GB;
    await svc.recordDay();
    expect(alerts.map((a) => a.level)).toEqual([80, 90, 80]);
  });

  it('a failed warning is tried again at the next count', async () => {
    const s = setup();
    await s.svc.setPlanGb(10);
    let fail = true;
    const svc = createUsageService({ ...s['svc'].deps, alertAdmins: async (a) => { if (fail) throw new Error('mail down'); s.alerts.push(a); } });
    await svc.recordDay().catch(() => {});
    fail = false;
    await svc.recordDay();
    expect(s.alerts.map((a) => a.level)).toEqual([80]);
  });
});
