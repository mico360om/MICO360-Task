import { describe, expect, it } from 'vitest';
import { DEFAULT_SMS_REMINDERS } from './sms-config';
import { afterFailure, capWait, deadlineOf, holdUntil, planSms, stopReason, type PlanTask, type RowFacts } from './sms-plan';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { NotificationPolicy } from '../notify-policy/policy';

const TZ = 'Asia/Muscat'; // UTC+4
const at = (iso: string) => new Date(iso);
const MIN = 60_000;

/** Due 12 Dec; working day ends 17:00 Muscat = 13:00Z. */
function task(over: Partial<PlanTask> = {}): PlanTask {
  return {
    id: 't1',
    dueDay: '2026-12-12',
    deadline: deadlineOf('2026-12-12', '17:00', TZ),
    superUrgentAt: at('2026-12-01T06:00:00Z'),
    superUrgentById: 'boss',
    assignees: [{ userId: 'u1', assignedAt: at('2026-12-01T06:00:00Z'), assignedById: 'boss' }],
    ...over,
  };
}

const plan = (now: string, tasks: PlanTask[], extra: { eligible?: (u: string) => boolean; overdueCount?: number; settings?: typeof DEFAULT_SMS_REMINDERS } = {}) =>
  planSms({ now: at(now), timeZone: TZ, settings: extra.settings ?? DEFAULT_SMS_REMINDERS, tasks, eligible: extra.eligible ?? (() => true), overdueCount: () => extra.overdueCount ?? 0 });

describe('due moment', () => {
  it('is the end of the working day on the due day, company time', () => {
    expect(deadlineOf('2026-12-12', '17:00', TZ).toISOString()).toBe('2026-12-12T13:00:00.000Z');
  });
});

describe('Super Urgent the system made (a repeat, a merge, SMS switched on) — review #4', () => {
  // superUrgentById null: stamped by the sweep, no person decided it just now.
  const sys = (over: Partial<PlanTask> = {}) => task({ superUrgentAt: at('2026-12-11T08:00:00Z'), superUrgentById: null, assignees: [{ userId: 'u1', assignedAt: at('2026-12-11T07:59:30Z'), assignedById: 'boss' }], ...over });

  it('sends no first message to the people on it then (no night texts, no old news, not to whoever caused it)', () => {
    expect(plan('2026-12-11T08:00:30Z', [sys()])).toEqual([]);
  });

  it('the reminder whose time came is sent at once (quiet hours still hold it), not an hour later', () => {
    // Due 12 Dec 17:00 Muscat: the 24 h reminder came at 11 Dec 13:00Z.
    expect(plan('2026-12-11T13:00:30Z', [sys({ superUrgentAt: at('2026-12-11T12:59:00Z') })])).toMatchObject([{ kind: 'BEFORE', beforeMinutes: 1440 }]);
  });

  it('someone a person assigns to it later still gets “Assigned” at once', () => {
    const t = sys({ assignees: [{ userId: 'u2', assignedAt: at('2026-12-11T08:30:00Z'), assignedById: 'boss' }] });
    expect(plan('2026-12-11T08:30:30Z', [t])).toMatchObject([{ kind: 'ASSIGNED', userId: 'u2' }]);
  });
});

describe('first message', () => {
  it('goes when someone is assigned to a Super Urgent task (Assigned)', () => {
    const t = task({ assignees: [{ userId: 'u1', assignedAt: at('2026-12-11T08:00:00Z'), assignedById: 'boss' }] });
    expect(plan('2026-12-11T08:00:30Z', [t])).toEqual([{ dedupeKey: `f:t1:u1:${at('2026-12-11T08:00:00Z').getTime()}`, taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: '2026-12-12' }]);
  });

  it('goes when an assigned task becomes Super Urgent (Became Super Urgent)', () => {
    const t = task({ superUrgentAt: at('2026-12-11T08:00:00Z') });
    expect(plan('2026-12-11T08:01:00Z', [t])).toMatchObject([{ kind: 'BECAME', dedupeKey: `f:t1:u1:${at('2026-12-11T08:00:00Z').getTime()}` }]);
  });

  it('counts a task created Super Urgent with its people as Assigned', () => {
    const t = task({ superUrgentAt: at('2026-12-11T08:00:00.500Z'), assignees: [{ userId: 'u1', assignedAt: at('2026-12-11T08:00:00Z'), assignedById: 'boss' }] });
    expect(plan('2026-12-11T08:01:00Z', [t])[0]?.kind).toBe('ASSIGNED');
  });

  it('is not sent to whoever did it', () => {
    expect(plan('2026-12-11T08:01:00Z', [task({ assignees: [{ userId: 'u1', assignedAt: at('2026-12-11T08:00:00Z'), assignedById: 'u1' }] })])).toEqual([]);
    expect(plan('2026-12-11T08:01:00Z', [task({ superUrgentAt: at('2026-12-11T08:00:00Z'), superUrgentById: 'u1' })])).toEqual([]);
  });

  it('is only made within an hour (old news is not sent)', () => {
    const t = task({ superUrgentAt: at('2026-12-11T08:00:00Z') });
    expect(plan('2026-12-11T09:00:00Z', [t])).toHaveLength(1);
    expect(plan('2026-12-11T09:00:01Z', [t])).toEqual([]);
  });

  it('only for people who can get SMS', () => {
    const t = task({ superUrgentAt: at('2026-12-11T08:00:00Z') });
    expect(plan('2026-12-11T08:01:00Z', [t], { eligible: () => false })).toEqual([]);
  });
});

describe('reminders before the due moment', () => {
  it('24 h before, then 2 h before', () => {
    expect(plan('2026-12-11T13:00:00Z', [task()])).toEqual([{ dedupeKey: 'b:t1:u1:2026-12-12:1440', taskId: 't1', userId: 'u1', kind: 'BEFORE', beforeMinutes: 1440, dueDay: '2026-12-12' }]);
    expect(plan('2026-12-11T12:59:59Z', [task()])).toEqual([]);
    expect(plan('2026-12-12T11:00:00Z', [task()])).toMatchObject([{ dedupeKey: 'b:t1:u1:2026-12-12:120', beforeMinutes: 120 }]);
  });

  it('only the latest time that came (not every one that passed)', () => {
    expect(plan('2026-12-12T12:00:00Z', [task()]).map((p) => p.beforeMinutes)).toEqual([120]);
  });

  it('none after the due moment, none without a due date', () => {
    expect(plan('2026-12-12T13:00:00Z', [task()])).toEqual([]);
    expect(plan('2026-12-11T13:00:00Z', [task({ dueDay: null, deadline: null })])).toEqual([]);
  });

  it('none whose time came before (or within an hour after) it became Super Urgent — the first message says it', () => {
    expect(plan('2026-12-11T13:30:00Z', [task({ superUrgentAt: at('2026-12-11T13:10:00Z') })]).map((p) => p.kind)).toEqual(['BECAME']);
    expect(plan('2026-12-12T11:00:00Z', [task({ superUrgentAt: at('2026-12-12T09:30:00Z') })])).toMatchObject([{ beforeMinutes: 120 }]);
    expect(plan('2026-12-12T11:00:00Z', [task({ superUrgentAt: at('2026-12-12T10:30:00Z') })]).map((p) => p.kind)).toEqual(['BECAME']);
  });

  it('follows the times an administrator set', () => {
    expect(plan('2026-12-12T12:30:00Z', [task()], { settings: { ...DEFAULT_SMS_REMINDERS, beforeMinutes: [30] } })).toMatchObject([{ beforeMinutes: 30 }]);
    expect(plan('2026-12-12T11:00:00Z', [task()], { settings: { ...DEFAULT_SMS_REMINDERS, beforeMinutes: [] } })).toEqual([]);
  });
});

describe('overdue reminders', () => {
  it('one a day at 09:00 company time from the day after the due day', () => {
    expect(plan('2026-12-12T20:00:00Z', [task()])).toEqual([]); // late on the due day: not overdue yet
    expect(plan('2026-12-13T04:59:00Z', [task()])).toEqual([]); // 08:59 Muscat
    expect(plan('2026-12-13T05:00:00Z', [task()])).toEqual([{ dedupeKey: 'o:t1:u1:2026-12-12:2026-12-13', taskId: 't1', userId: 'u1', kind: 'OVERDUE', beforeMinutes: null, dueDay: '2026-12-12' }]);
    expect(plan('2026-12-14T10:00:00Z', [task()])).toMatchObject([{ dedupeKey: 'o:t1:u1:2026-12-12:2026-12-14' }]);
  });

  it('at most 7 per task per person (per due date)', () => {
    expect(plan('2026-12-20T06:00:00Z', [task()], { overdueCount: 6 })).toHaveLength(1);
    expect(plan('2026-12-20T06:00:00Z', [task()], { overdueCount: 7 })).toEqual([]);
  });

  it('none on a day it only just became Super Urgent (within the hour before 09:00 or after)', () => {
    expect(plan('2026-12-13T05:30:00Z', [task({ superUrgentAt: at('2026-12-13T04:30:00Z') })]).map((p) => p.kind)).toEqual(['BECAME']);
  });

  it('each assignee separately', () => {
    const t = task({ assignees: [{ userId: 'u1', assignedAt: at('2026-12-01T06:00:00Z'), assignedById: 'boss' }, { userId: 'u2', assignedAt: at('2026-12-01T06:00:00Z'), assignedById: 'boss' }] });
    expect(plan('2026-12-13T06:00:00Z', [t]).map((p) => p.userId)).toEqual(['u1', 'u2']);
    expect(plan('2026-12-13T06:00:00Z', [t], { eligible: (u) => u === 'u2' }).map((p) => p.userId)).toEqual(['u2']);
  });
});

const ok: RowFacts = {
  smsOn: true,
  user: { active: true, smsUrgent: true, phoneValid: true },
  task: { deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: true, dueDay: '2026-12-12', deadline: deadlineOf('2026-12-12', '17:00', TZ), assigneeIds: ['u1'] },
};
const row = { kind: 'BEFORE' as const, userId: 'u1', dueDay: '2026-12-12', beforeMinutes: 120 };
const now = at('2026-12-12T11:00:00Z');

describe('stop conditions', () => {
  it('none while everything still holds', () => {
    expect(stopReason(row, ok, now)).toBeNull();
  });

  it('each says why', () => {
    expect(stopReason(row, { ...ok, smsOn: false }, now)).toBe('SMS was switched off by an administrator.');
    expect(stopReason(row, { ...ok, user: null }, now)).toBe('The person’s account was deleted or disabled.');
    expect(stopReason(row, { ...ok, user: { ...ok.user!, active: false } }, now)).toBe('The person’s account was deleted or disabled.');
    expect(stopReason(row, { ...ok, user: { ...ok.user!, smsUrgent: false } }, now)).toBe('The person turned SMS off.');
    expect(stopReason(row, { ...ok, user: { ...ok.user!, phoneValid: false } }, now)).toBe('The person has no valid mobile number.');
    expect(stopReason(row, { ...ok, task: null }, now)).toBe('The task was deleted.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, deleted: true } }, now)).toBe('The task was deleted.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, merged: true } }, now)).toBe('The task was merged into another.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, archived: true } }, now)).toBe('The task was archived.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, projectArchived: true } }, now)).toBe('The project was archived.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, done: true } }, now)).toBe('The task was completed.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, superUrgent: false } }, now)).toBe('The task is no longer Super Urgent.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, assigneeIds: ['u2'] } }, now)).toBe('The person is no longer assigned.');
    expect(stopReason(row, { ...ok, task: { ...ok.task!, dueDay: '2026-12-15' } }, now)).toBe('The due date changed.');
    expect(stopReason(row, ok, at('2026-12-12T13:00:00Z'))).toBe('The due time passed while it waited.');
  });

  it('a first message is not stopped by a due date change', () => {
    expect(stopReason({ ...row, kind: 'ASSIGNED', beforeMinutes: null }, { ...ok, task: { ...ok.task!, dueDay: '2026-12-15' } }, now)).toBeNull();
  });

  it('a test message only by nothing', () => {
    expect(stopReason({ kind: 'TEST', userId: null, dueDay: null, beforeMinutes: null }, { smsOn: false, user: null, task: null }, now)).toBeNull();
  });
});

const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
function ctx(nowIso: string): DeliveryContext {
  return { now: at(nowIso), policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ };
}
const noPrefs: PersonDeliveryPrefs = { muted: [] };

describe('quiet hours and Pause', () => {
  // 11 Dec 2026 is a Friday (a day off): quiet all day; Sunday 13 Dec is a working day.
  it('a first message goes at once even in quiet hours', () => {
    expect(holdUntil('ASSIGNED', noPrefs, ctx('2026-12-13T16:00:00Z'))).toBeNull(); // 20:00 Muscat
  });

  it('a reminder waits for the quiet hours to end', () => {
    expect(holdUntil('BEFORE', noPrefs, ctx('2026-12-13T16:00:00Z'))).toEqual({ until: at('2026-12-14T04:00:00Z'), why: 'quiet' }); // 08:00 Muscat
    expect(holdUntil('OVERDUE', noPrefs, ctx('2026-12-13T06:00:00Z'))).toBeNull(); // 10:00 on a working day
  });

  it('their own quiet hours count (and "off" means never quiet)', () => {
    expect(holdUntil('BEFORE', { muted: [], quietHours: { mode: 'off', start: '22:00', end: '07:00', daysOff: true } }, ctx('2026-12-13T16:00:00Z'))).toBeNull();
  });

  it('Pause holds both: a first message until the Pause ends, a reminder until any quiet hours after it end', () => {
    const paused: PersonDeliveryPrefs = { muted: [], pauseUntil: '2026-12-13T15:00:00.000Z' }; // 19:00 Muscat
    expect(holdUntil('ASSIGNED', paused, ctx('2026-12-13T06:00:00Z'))).toEqual({ until: at('2026-12-13T15:00:00Z'), why: 'paused' });
    expect(holdUntil('BEFORE', paused, ctx('2026-12-13T06:00:00Z'))).toEqual({ until: at('2026-12-14T04:00:00Z'), why: 'paused' });
    expect(holdUntil('TEST', paused, ctx('2026-12-13T06:00:00Z'))).toBeNull();
  });
});

describe('one SMS per task per person per hour', () => {
  it('waits until the hour is up', () => {
    expect(capWait(null, now)).toBeNull();
    expect(capWait(new Date(now.getTime() - 61 * MIN), now)).toBeNull();
    expect(capWait(new Date(now.getTime() - 20 * MIN), now)).toEqual(new Date(now.getTime() + 40 * MIN));
  });
});

describe('retries', () => {
  it('1, 5 and 30 minutes, then failed', () => {
    expect(afterFailure(1, now)).toEqual(new Date(now.getTime() + MIN));
    expect(afterFailure(2, now)).toEqual(new Date(now.getTime() + 5 * MIN));
    expect(afterFailure(3, now)).toEqual(new Date(now.getTime() + 30 * MIN));
    expect(afterFailure(4, now)).toBeNull();
  });
});
