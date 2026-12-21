import { describe, it, expect } from 'vitest';
import type { Holiday } from '../../lib/working-days';
import { createCycleSweep } from './cycle-sweep';
import { createMemoryReportStore } from './memory-report-store';
import type { AssignmentData } from './report-store';
import type { TemplateSection } from './template-rules';
import { MONTHLY_REPORT_OPEN, MONTHLY_REPORT_OVERDUE, MONTHLY_REPORT_REVIEW_WAITING } from './report-words';

const ZONE = 'Asia/Muscat';
/** `day` at hh:mm Muscat time (UTC+4). */
const at = (day: string, hhmm = '08:00') => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h! - 4, m!));
};
const SECTIONS: TemplateSection[] = [{ id: 's1', title: 'Progress', fields: [{ id: 'f1', type: 'LONG_TEXT', label: 'What was done', required: true }] }];

const assignment = (over: Partial<AssignmentData> = {}): AssignmentData => ({
  templateId: 'tpl',
  openDay: 20,
  dueDay: 5,
  startMonth: '2027-03',
  active: true,
  reviewManagers: false,
  targets: [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1' }],
  submitterIds: ['s1'],
  reviewerIds: ['r1'],
  ...over,
});

async function world(opts: { assignments?: AssignmentData[]; holidays?: Holiday[]; submitters?: number; spreadMs?: number; start?: string; consolidate?: () => Promise<void> } = {}) {
  const extra = Array.from({ length: opts.submitters ?? 0 }, (_v, i) => `u${i}`);
  const mem = createMemoryReportStore({
    companies: [{ id: 'co-c', name: 'Contoso', active: true }],
    projects: [
      { id: 'p1', code: 'NWF', name: 'Northwind Fit-out', live: true, companyIds: ['co-c'], managerIds: [] },
      { id: 'p-arch', code: 'OLD', name: 'Acme Archive', live: false, companyIds: ['co-c'], managerIds: [] },
    ],
    departments: [
      { id: 'eng', name: 'Engineering', active: true, companyId: 'co-c', headIds: [] },
      { id: 'off', name: 'Closed', active: false, companyId: 'co-c', headIds: [] },
    ],
    people: ['s1', 'r1', ...extra].map((id) => ({ id, name: `Person ${id}`, active: true, client: false })),
    templates: [{ id: 'tpl', name: 'Monthly', sections: SECTIONS, version: 2 }],
  });
  for (const a of opts.assignments ?? [assignment()]) await mem.store.createAssignment({ ...a, submitterIds: a.submitterIds.concat(extra) }, null);
  const sent: Array<{ userId: string; type: string; title: string; body: string; entityId: string }> = [];
  const sleeps: number[] = [];
  const claimed = new Set<string>();
  let now = at('2027-03-20', '00:30');
  const sweep = createCycleSweep({
    store: mem.store,
    notify: async (n) => void sent.push(n),
    rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4], holidays: opts.holidays ?? [] }, hours: { start: opts.start ?? '08:00', end: '17:00' } }),
    zone: ZONE,
    now: () => now,
    sleep: async (ms) => void sleeps.push(ms),
    spreadMs: opts.spreadMs ?? 0,
    claimKey: async (k) => (claimed.has(k) ? false : (claimed.add(k), true)),
    ...(opts.consolidate ? { consolidate: opts.consolidate } : {}),
  });
  return { mem, sent, sleeps, sweep, claimed, setNow: (d: Date) => (now = d) };
}
const types = (sent: Array<{ type: string }>) => sent.map((s) => s.type);

describe('opening a month', () => {
  it('does nothing without assignments (0 reports, 0 notices)', async () => {
    const w = await world({ assignments: [] });
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    expect(w.mem.reports()).toEqual([]);
    expect(w.mem.events()).toEqual([]);
    expect(w.sent).toEqual([]);
  });

  it('opens on the 20th at 00:30 company time, not on the 19th; the notice waits for working hours', async () => {
    const w = await world();
    w.setNow(at('2027-03-19', '23:30'));
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    w.setNow(at('2027-03-20', '00:30'));
    expect(await w.sweep.run()).toEqual({ opened: 1, reminded: 0 });
    const [r] = w.mem.reports();
    expect(r).toMatchObject({ assignmentId: 'a1', targetKey: 'project:p1', kind: 'PROJECT', projectId: 'p1', month: '2027-03', status: 'PENDING', templateId: 'tpl', templateVersion: 2, lang: 'en', openedOn: '2027-03-20', dueOn: '2027-04-05', openedLate: false });
    expect(r!.structure).toEqual(SECTIONS);
    expect(w.mem.events().map((e) => e.type)).toEqual(['OPENED']);
    expect((await w.mem.store.template('tpl'))!.usedAt).not.toBeNull();
    w.setNow(at('2027-03-20', '08:00'));
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 1 });
    expect(w.sent[0]).toMatchObject({ userId: 's1', type: MONTHLY_REPORT_OPEN, entityId: r!.id });
    expect(w.sent[0]!.title).toContain('Northwind Fit-out');
    expect(w.sent[0]!.body).toContain('2027-04-05');
  });

  it('a second run creates nothing and sends nothing, even two at once', async () => {
    const w = await world();
    w.setNow(at('2027-03-20', '09:00'));
    const both = await Promise.all([w.sweep.run(), w.sweep.run()]);
    expect(both.reduce((n, r) => n + r.opened, 0)).toBe(1);
    expect(w.mem.reports()).toHaveLength(1);
    expect(w.sent).toHaveLength(1);
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    expect(w.mem.events()).toHaveLength(1);
    expect(w.sent).toHaveLength(1);
  });

  it('after downtime only the current cycle opens, marked late: no overdue or weekly notices', async () => {
    const w = await world();
    w.setNow(at('2027-04-12', '09:00')); // a week after the due day
    expect(await w.sweep.run()).toEqual({ opened: 1, reminded: 1 });
    expect(w.mem.reports().map((r) => [r.month, r.openedLate, r.openedOn])).toEqual([['2027-03', true, '2027-04-12']]);
    expect(types(w.sent)).toEqual([MONTHLY_REPORT_OPEN]);
    for (const day of ['2027-04-13', '2027-04-19']) {
      w.setNow(at(day));
      expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    }
    // The 20th of April brings the April cycle, on time.
    w.setNow(at('2027-04-20', '09:00'));
    expect((await w.sweep.run()).opened).toBe(1);
    expect(w.mem.reports().map((r) => [r.month, r.openedLate]).sort()).toEqual([['2027-03', true], ['2027-04', false]]);
  });

  it('skips an archived project and an inactive department', async () => {
    const w = await world({
      assignments: [
        assignment({ targets: [{ kind: 'PROJECT', id: 'p-arch', targetKey: 'project:p-arch' }, { kind: 'DEPARTMENT', id: 'off', targetKey: 'department:off' }, { kind: 'DEPARTMENT', id: 'eng', targetKey: 'department:eng' }] }),
      ],
    });
    w.setNow(at('2027-03-20', '09:00'));
    expect((await w.sweep.run()).opened).toBe(1);
    expect(w.mem.reports().map((r) => r.targetKey)).toEqual(['department:eng']);
    expect(w.mem.reports()[0]).toMatchObject({ kind: 'DEPARTMENT', departmentId: 'eng', projectId: null });
  });

  it('respects the start month and an inactive assignment', async () => {
    const w = await world({ assignments: [assignment({ startMonth: '2027-04' })] });
    w.setNow(at('2027-03-25'));
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    w.setNow(at('2027-04-20', '09:00'));
    expect((await w.sweep.run()).opened).toBe(1);
    expect(w.mem.reports()[0]!.month).toBe('2027-04');
    const off = await world({ assignments: [assignment({ active: false })] });
    off.setNow(at('2027-03-25'));
    expect((await off.sweep.run()).opened).toBe(0);
  });

  it('an assignment whose last submitter was removed still opens its reports (so the admins see it is unassigned) and sends no submitter notices', async () => {
    const w = await world({ assignments: [assignment({ submitterIds: [], reviewerIds: [] })] });
    w.setNow(at('2027-03-20', '09:00'));
    expect(await w.sweep.run()).toEqual({ opened: 1, reminded: 0 });
    expect(w.mem.reports().map((r) => r.status)).toEqual(['PENDING']);
    expect(w.mem.events().map((e) => [e.type, e.actorId, (e.meta as { system?: boolean }).system])).toEqual([['OPENED', null, true]]);
    w.setNow(at('2027-04-08', '09:00'));
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    expect(w.sent).toEqual([]);
  });

  it('a holiday on the due day moves it to the next working day', async () => {
    const w = await world({ holidays: [{ day: '2027-04-05', name: 'Day off' }] });
    w.setNow(at('2027-03-20', '09:00'));
    await w.sweep.run();
    expect(w.mem.reports()[0]!.dueOn).toBe('2027-04-06');
  });

  it('each target follows its own assignment: the replaced one up to the new start month', async () => {
    const w = await world({ assignments: [assignment(), assignment({ startMonth: '2027-05', submitterIds: ['r1'] })] });
    w.setNow(at('2027-03-20', '09:00'));
    await w.sweep.run();
    expect(w.mem.reports().map((r) => [r.month, r.assignmentId])).toEqual([['2027-03', 'a1']]);
    w.setNow(at('2027-05-20', '09:00'));
    await w.sweep.run();
    expect(w.mem.reports().map((r) => [r.month, r.assignmentId]).sort()).toEqual([['2027-03', 'a1'], ['2027-05', 'a2']]);
  });

  it('calls consolidate at the end, and a failure there does not fail the run', async () => {
    let calls = 0;
    const w = await world({ consolidate: async () => void (calls++, (() => { throw new Error('later'); })()) });
    w.setNow(at('2027-03-20', '09:00'));
    expect((await w.sweep.run()).opened).toBe(1);
    expect(calls).toBe(1);
  });
});

describe('reminders', () => {
  it('due notices 3 and 1 days before and on the day; overdue the day after, weekly until submitted', async () => {
    const w = await world();
    const days: Array<[string, string[]]> = [];
    for (const day of ['2027-03-20', '2027-04-02', '2027-04-04', '2027-04-05', '2027-04-06', '2027-04-13']) {
      w.setNow(at(day, '09:00'));
      const before = w.sent.length;
      await w.sweep.run();
      days.push([day, w.sent.slice(before).map((s) => `${s.userId}:${s.type}`)]);
    }
    expect(days).toEqual([
      ['2027-03-20', ['s1:MONTHLY_REPORT_OPEN']],
      ['2027-04-02', ['s1:MONTHLY_REPORT_DUE']],
      ['2027-04-04', ['s1:MONTHLY_REPORT_DUE']],
      ['2027-04-05', ['s1:MONTHLY_REPORT_DUE']],
      ['2027-04-06', ['s1:MONTHLY_REPORT_OVERDUE', 'r1:MONTHLY_REPORT_OVERDUE']],
      ['2027-04-13', ['s1:MONTHLY_REPORT_OVERDUE', 'r1:MONTHLY_REPORT_OVERDUE']],
    ]);
    // Once submitted the weekly notice stops.
    w.mem.patchReport(w.mem.reports()[0]!.id, { status: 'SUBMITTED', submittedAt: at('2027-04-14') });
    w.setNow(at('2027-04-20', '09:00'));
    const n = w.sent.length;
    await w.sweep.run();
    expect(w.sent.slice(n).filter((s) => s.type === MONTHLY_REPORT_OVERDUE)).toEqual([]);
    // Nothing is sent twice in one day.
    w.setNow(at('2027-04-06', '15:00'));
    expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
  });

  it('a reopened report (back with its writers long after the due day) gets no overdue or weekly notices', async () => {
    const w = await world();
    w.setNow(at('2027-03-20', '09:00'));
    await w.sweep.run();
    const id = w.mem.reports()[0]!.id;
    w.mem.patchReport(id, { status: 'RETURNED', reopenCount: 1 });
    const n = w.sent.length;
    for (const day of ['2027-04-06', '2027-04-13', '2027-05-04']) {
      w.setNow(at(day, '09:00'));
      await w.sweep.run();
    }
    expect(w.sent.slice(n).filter((s) => s.type === MONTHLY_REPORT_OVERDUE)).toEqual([]);
  });

  it('a paused assignment, or a target taken out of it, gets no more reminders for its open reports', async () => {
    const w = await world();
    w.setNow(at('2027-03-20', '09:00'));
    await w.sweep.run();
    const n = w.sent.length;
    await w.mem.store.updateAssignment('a1', { ...assignment(), active: false });
    for (const day of ['2027-04-02', '2027-04-05', '2027-04-06']) {
      w.setNow(at(day, '09:00'));
      expect(await w.sweep.run()).toEqual({ opened: 0, reminded: 0 });
    }
    expect(w.sent).toHaveLength(n);
    // Switched on again the reminders resume; with the target removed they stop.
    await w.mem.store.updateAssignment('a1', assignment());
    w.setNow(at('2027-04-13', '09:00'));
    expect((await w.sweep.run()).reminded).toBe(2);
    await w.mem.store.updateAssignment('a1', assignment({ targets: [{ kind: 'PROJECT', id: 'p-other', targetKey: 'project:p-other' }] }));
    w.setNow(at('2027-04-20', '09:00'));
    expect((await w.sweep.run()).reminded).toBe(0);
  });

  it('review-wait goes once per submission, and again for the next one', async () => {
    const w = await world();
    w.setNow(at('2027-03-20', '09:00'));
    await w.sweep.run();
    const id = w.mem.reports()[0]!.id;
    await w.mem.store.addEvent({ reportId: id, actorId: 's1', type: 'SUBMITTED' });
    w.mem.patchReport(id, { status: 'SUBMITTED', submittedAt: at('2027-03-25', '10:00') });
    const waits = () => w.sent.filter((s) => s.type === MONTHLY_REPORT_REVIEW_WAITING).map((s) => s.userId);
    w.setNow(at('2027-03-30', '09:00')); // three working days: not yet
    await w.sweep.run();
    expect(waits()).toEqual([]);
    w.setNow(at('2027-03-31', '09:00'));
    await w.sweep.run();
    expect(waits()).toEqual(['r1']);
    w.setNow(at('2027-04-01', '09:00'));
    await w.sweep.run();
    expect(waits()).toEqual(['r1']);
    // Returned, resubmitted: a new submission waits again.
    await w.mem.store.addEvent({ reportId: id, actorId: 's1', type: 'SUBMITTED' });
    w.mem.patchReport(id, { status: 'SUBMITTED', submittedAt: at('2027-04-01', '10:00') });
    w.setNow(at('2027-04-07', '09:00'));
    await w.sweep.run();
    expect(waits()).toEqual(['r1', 'r1']);
  });

  it('nothing goes before working hours; the submission day uses company time, not UTC', async () => {
    const w = await world({ start: '09:00' });
    w.setNow(at('2027-03-20', '08:59'));
    await w.sweep.run();
    expect(w.sent).toEqual([]);
    w.setNow(at('2027-03-20', '09:00'));
    expect((await w.sweep.run()).reminded).toBe(1);
  });

  it('goes out in batches of 50 with pauses that add up to no more than the spread', async () => {
    const w = await world({ submitters: 119, spreadMs: 1000 }); // 120 submitters
    w.setNow(at('2027-03-20', '09:00'));
    expect(await w.sweep.run()).toEqual({ opened: 1, reminded: 120 });
    expect(w.sleeps).toEqual([500, 500]);
    expect(w.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1000);
  });

  it('a send that fails is not retried and does not stop the rest', async () => {
    const w = await world({ submitters: 2 });
    const failing = createCycleSweep({
      store: w.mem.store,
      notify: async (n) => {
        if (n.userId === 'u0') throw new Error('push down');
        w.sent.push(n);
      },
      rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' } }),
      zone: ZONE,
      now: () => at('2027-03-20', '09:00'),
      sleep: async () => undefined,
      spreadMs: 0,
      claimKey: async (k) => (w.claimed.has(k) ? false : (w.claimed.add(k), true)),
    });
    expect(await failing.run()).toEqual({ opened: 1, reminded: 2 });
    expect(w.sent.map((s) => s.userId).sort()).toEqual(['s1', 'u1']);
  });
});

describe('Opening at once when an assignment is saved', () => {
  it('opens the current month’s report without a notice; asked twice or with the sweep, still one', async () => {
    const w = await world();
    expect(await w.sweep.openDue()).toBe(1);
    expect(w.sent).toEqual([]);
    expect(await w.sweep.openDue()).toBe(0);
    await w.sweep.run();
    expect(w.mem.reports()).toHaveLength(1);
  });
});
