import { describe, expect, it } from 'vitest';
import { extrasWorld } from './sms-extras-harness';
import { URGENT_STOP_WORDS, createUrgentOverdueSource, planUrgentOverdueSms, urgentOverdueStop, type UrgentTaskFacts } from './sms-kinds';
import { STOP_WORDS } from './sms-plan';
import type { SmsTaskFacts } from './sms-service';
import { fitsOne, urgentOverdueSmsText } from './sms-text';

// More SMS, kind 4 (owner, 12 Dec 2026): an Urgent task (not Super Urgent) that becomes overdue → one SMS to each person
// on it, once per task per due date. A new due date is a new episode; done or archived tasks never send; never on top of
// a Super Urgent overdue SMS for the same due date.

const NOW = new Date('2026-12-14T05:00:00Z'); // Monday 09:00 Muscat
const t = (over: Partial<UrgentTaskFacts> = {}): UrgentTaskFacts => ({ id: 't1', key: 'ACME-7', title: 'Contoso pump repair', dueDay: '2026-12-13', assigneeIds: ['u1', 'u2'], ...over });
const plan = (tasks: UrgentTaskFacts[], now = NOW, superSent = () => false) => planUrgentOverdueSms({ now, timeZone: 'Asia/Muscat', overdueAt: '09:00', tasks, superSent, appUrl: 'https://x' });

describe('urgent task overdue: text and plan', () => {
  it('the text says Urgent, overdue, when it was due, with the link', () => {
    const text = urgentOverdueSmsText({ key: 'ACME-7', title: 'Contoso pump repair', dueDay: '2026-12-13', now: NOW, timeZone: 'Asia/Muscat', link: 'https://x/tasks/t1' });
    expect(text).toMatch(/^MICO360 URGENT, OVERDUE: #ACME-7 Contoso pump repair - was due /);
    expect(fitsOne(text)).toBe(true);
  });

  it('from 09:00 the day after the due day, one per person, keyed by task, person and due date', () => {
    expect(plan([t()], new Date('2026-12-14T04:59:00Z'))).toHaveLength(0);
    expect(plan([t()], new Date('2026-12-13T12:00:00Z'))).toHaveLength(0); // due today: not yet
    const p = plan([t()]);
    expect(p.map((x) => x.userId)).toEqual(['u1', 'u2']);
    expect(p[0]).toMatchObject({ kind: 'URGENT_OVERDUE', taskId: 't1', dueDay: '2026-12-13', dedupeKey: 'uo:t1:u1:2026-12-13' });
  });

  it('a later day still sends once if it hasn’t gone (same key); not over 7 days late (my call)', () => {
    expect(plan([t()], new Date('2026-12-16T06:00:00Z'))[0]!.dedupeKey).toBe('uo:t1:u1:2026-12-13');
    expect(plan([t({ dueDay: '2026-12-05' })])).toHaveLength(0);
  });

  it('never on top of a Super Urgent overdue SMS for the same task, person and due date', () => {
    expect(plan([t()], NOW, () => true)).toHaveLength(0);
  });

  it('stops: done, archived, deleted, merged, project archived, no longer Urgent, unassigned, due date changed', () => {
    const f = (over: Partial<SmsTaskFacts> = {}): SmsTaskFacts => ({ key: 'ACME-7', title: 'x', deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: false, urgent: true, dueDay: '2026-12-13', deadline: null, assigneeIds: ['u1'], ...over });
    const row = { userId: 'u1', dueDay: '2026-12-13' };
    expect(urgentOverdueStop(row, f())).toBeNull();
    expect(urgentOverdueStop(row, undefined)).toBe(STOP_WORDS.deleted);
    expect(urgentOverdueStop(row, f({ done: true }))).toBe(STOP_WORDS.done);
    expect(urgentOverdueStop(row, f({ archived: true }))).toBe(STOP_WORDS.archived);
    expect(urgentOverdueStop(row, f({ merged: true }))).toBe(STOP_WORDS.merged);
    expect(urgentOverdueStop(row, f({ projectArchived: true }))).toBe(STOP_WORDS.projectArchived);
    expect(urgentOverdueStop(row, f({ urgent: false }))).toBe(URGENT_STOP_WORDS.notUrgent);
    expect(urgentOverdueStop(row, f({ assigneeIds: ['u2'] }))).toBe(STOP_WORDS.unassigned);
    expect(urgentOverdueStop(row, f({ dueDay: '2026-12-20' }))).toBe(STOP_WORDS.dueChanged);
  });
});

function urgentWorld(list: UrgentTaskFacts[], facts: Map<string, SmsTaskFacts>, superSent = new Set<string>()) {
  return extrasWorld({
    start: '2026-12-14T04:00:00Z',
    kinds: { urgentOverdue: true },
    tasks: facts,
    sources: () => [
      createUrgentOverdueSource({
        timeZone: 'Asia/Muscat',
        appUrl: 'https://task.example.com',
        overdueAt: async () => '09:00',
        tasks: async () => list.map((x) => ({ ...x })),
        superSent: async () => superSent,
      }),
    ],
  });
}

describe('urgent task overdue: through the outbox', () => {
  const facts = () => new Map<string, SmsTaskFacts>([['t1', { key: 'ACME-7', title: 'Contoso pump repair', deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: false, urgent: true, dueDay: '2026-12-13', deadline: null, assigneeIds: ['u1', 'u2'] }]]);

  it('once per task per due date; a new due date is a new episode', async () => {
    const list = [t()];
    const f = facts();
    const w = urgentWorld(list, f);
    await w.service.run();
    expect(w.sent).toHaveLength(0); // 08:00
    w.tick(60 * 60_000);
    await w.service.run();
    expect(w.sent).toHaveLength(2);
    w.set('2026-12-15T06:00:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(2);
    list[0]!.dueDay = '2026-12-15';
    f.get('t1')!.dueDay = '2026-12-15';
    w.set('2026-12-16T06:00:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(4);
  });

  it('completed before it went (held by quiet hours): cancelled', async () => {
    const list = [t()];
    const f = facts();
    const w = urgentWorld(list, f);
    w.set('2026-12-14T15:00:00Z'); // 19:00: quiet hours — waits
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    f.get('t1')!.done = true;
    list.length = 0;
    w.set('2026-12-15T03:30:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows.every((r) => r.status === 'CANCELLED')).toBe(true);
  });

  it('a Super Urgent overdue SMS already went for that due date: none', async () => {
    const w = urgentWorld([t()], facts(), new Set(['t1|u1|2026-12-13']));
    w.tick(60 * 60_000);
    await w.service.run();
    expect(w.sent.map((s) => s.phone)).toEqual(['+96871234567']);
  });

  it('switched off by the admin: none', async () => {
    const w = extrasWorld({ start: '2026-12-14T06:00:00Z', kinds: { urgentOverdue: false }, tasks: facts(), sources: () => [createUrgentOverdueSource({ timeZone: 'Asia/Muscat', appUrl: 'https://x', overdueAt: async () => '09:00', tasks: async () => [t()], superSent: async () => new Set() })] });
    await w.service.run();
    expect(w.sent).toHaveLength(0);
  });
});
