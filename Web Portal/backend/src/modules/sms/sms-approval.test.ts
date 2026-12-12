import { describe, expect, it } from 'vitest';
import { workingHoursBetween } from '../kpis/working-time';
import type { WorkCalendar } from '../../lib/working-days';
import { extrasWorld, MIN } from './sms-extras-harness';
import { APPROVAL_STOP_WORDS, EXTRA_STOP_WORDS, approvalStop, createApprovalSource, planApprovalSms, type ApprovalFacts, type ApprovalFactsPort, type SmsKindSettings } from './sms-kinds';
import { fitsOne, roomApprovalSmsText, taskApprovalSmsText } from './sms-text';

// More SMS, kind 3 (owner, 12 Dec 2026): "Approval waiting too long" — one SMS per approval to each approver after the
// admin's threshold (4/8/24/48 working hours, default 24); never repeated; stops once it is decided.

const HOUR = 60 * MIN;
const CAL: WorkCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [] };
const HOURS = { start: '08:00', end: '17:00' };
// Sun 13 Dec 2026 08:00 Muscat
const ASKED = new Date('2026-12-13T04:00:00Z');

const task = (over: Partial<ApprovalFacts> = {}): ApprovalFacts => ({
  ref: 'task:t1',
  kind: 'TASK',
  taskId: 't1',
  key: 'ACME-12',
  title: 'Northwind fit-out drawings',
  startAt: null,
  requestedAt: ASKED,
  open: true,
  approverIds: ['boss', 'u2'],
  companyId: null,
  timeZone: 'Asia/Muscat',
  ...over,
});
const room = (over: Partial<ApprovalFacts> = {}): ApprovalFacts => task({ ref: 'room:b1', kind: 'ROOM', taskId: null, key: null, title: 'Board room', startAt: new Date('2026-12-17T06:00:00Z'), approverIds: ['boss'], ...over });

const waited = (now: Date) => (a: ApprovalFacts) => workingHoursBetween(a.requestedAt, now, a.timeZone, CAL, HOURS);

describe('approval waiting too long: the text', () => {
  it('a task: the key, title, hours and link in one SMS', () => {
    const t = taskApprovalSmsText({ key: 'ACME-12', title: 'Northwind fit-out drawings', hours: 24, link: 'https://task.example.com/tasks/t1' });
    expect(t).toBe('MICO360: waiting for your approval for 24 h: #ACME-12 Northwind fit-out drawings. https://task.example.com/tasks/t1');
    expect(fitsOne(t)).toBe(true);
  });
  it('a room booking: the room and when', () => {
    const t = roomApprovalSmsText({ room: 'Board room', startAt: new Date('2026-12-17T06:00:00Z'), timeZone: 'Asia/Muscat', hours: 8, link: 'https://x/admin/room-approvals', now: ASKED });
    expect(t).toContain('room booking waiting for your approval for 8 h: Board room,');
    expect(fitsOne(t)).toBe(true);
  });
});

describe('approval waiting too long: the plan (working hours)', () => {
  it('only after the threshold in working hours: 8 h asked at 08:00 Sunday → due 16:00 Sunday', () => {
    const at15 = new Date('2026-12-13T11:00:00Z');
    expect(planApprovalSms({ now: at15, approvals: [task()], hours: 8, waited: waited(at15), appUrl: 'https://x' })).toHaveLength(0);
    const at16 = new Date('2026-12-13T12:00:00Z');
    const p = planApprovalSms({ now: at16, approvals: [task()], hours: 8, waited: waited(at16), appUrl: 'https://x' });
    expect(p.map((x) => x.userId)).toEqual(['boss', 'u2']);
    expect(p[0]).toMatchObject({ kind: 'APPROVAL', taskId: 't1', refId: 'task:t1', refAt: ASKED, dedupeKey: `a:task:t1:boss:${ASKED.getTime()}` });
  });

  it('nights and the weekend don’t count: 24 h asked Sunday 08:00 is due Tuesday 17:00 (9 h a day)', () => {
    const mon = new Date('2026-12-15T04:00:00Z'); // Tuesday 08:00 → 18 working hours so far
    expect(planApprovalSms({ now: mon, approvals: [task()], hours: 24, waited: waited(mon), appUrl: 'https://x' })).toHaveLength(0);
    const tueLate = new Date('2026-12-15T11:00:00Z'); // Tuesday 15:00 → 25 h
    expect(planApprovalSms({ now: tueLate, approvals: [task()], hours: 24, waited: waited(tueLate), appUrl: 'https://x' })).toHaveLength(2);
  });

  it('decided, nobody to approve, or crossed the threshold over 7 days ago: none', () => {
    const now = new Date('2026-12-16T13:00:00Z');
    expect(planApprovalSms({ now, approvals: [task({ open: false })], hours: 4, waited: waited(now), appUrl: 'https://x' })).toHaveLength(0);
    expect(planApprovalSms({ now, approvals: [task({ approverIds: [] })], hours: 4, waited: waited(now), appUrl: 'https://x' })).toHaveLength(0);
    const old = task({ requestedAt: new Date(now.getTime() - 9 * 24 * HOUR) });
    expect(planApprovalSms({ now, approvals: [old], hours: 4, waited: () => 99, appUrl: 'https://x' })).toHaveLength(0);
  });

  it('room bookings go to the administrators who decide them, linking to Room approvals', () => {
    const now = new Date('2026-12-13T13:00:00Z');
    const [p] = planApprovalSms({ now, approvals: [room()], hours: 8, waited: waited(now), appUrl: 'https://x/' });
    expect(p).toMatchObject({ userId: 'boss', refId: 'room:b1', taskId: null });
    expect(p!.text).toContain('https://x/admin/room-approvals');
  });

  it('stops when decided, asked again, or the person can no longer decide it', () => {
    const row = { userId: 'boss', refAt: ASKED };
    expect(approvalStop(row, task())).toBeNull();
    expect(approvalStop(row, undefined)).toBe(APPROVAL_STOP_WORDS.decided);
    expect(approvalStop(row, task({ open: false }))).toBe(APPROVAL_STOP_WORDS.decided);
    expect(approvalStop(row, task({ requestedAt: new Date(ASKED.getTime() + HOUR) }))).toBe(APPROVAL_STOP_WORDS.askedAgain);
    expect(approvalStop(row, task({ approverIds: ['u2'] }))).toBe(APPROVAL_STOP_WORDS.notApprover);
  });
});

function approvalWorld(list: ApprovalFacts[], kinds: Partial<SmsKindSettings> = {}) {
  const facts: ApprovalFactsPort = {
    async waiting(before) {
      return list.filter((a) => a.open && a.requestedAt <= before).map((a) => ({ ...a }));
    },
    async byRefs(refs) {
      return list.filter((a) => refs.includes(a.ref)).map((a) => ({ ...a }));
    },
    async workingHours(_c, from, to, tz) {
      return workingHoursBetween(from, to, tz, CAL, HOURS);
    },
  };
  return extrasWorld({ start: '2026-12-13T04:00:00Z', kinds: { approval: true, approvalHours: 4, ...kinds }, sources: () => [createApprovalSource({ facts, appUrl: 'https://task.example.com' })] });
}

describe('approval waiting too long: through the outbox', () => {
  it('sends once to each approver and never again (dedupe), even after more sweeps', async () => {
    const list = [task()];
    const w = approvalWorld(list);
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    w.tick(4 * HOUR); // 12:00 Muscat
    await w.service.run();
    expect(w.sent.map((s) => s.phone).sort()).toEqual(['+96871234567', '+96899998888']);
    for (let i = 0; i < 3; i++) {
      w.tick(2 * HOUR);
      await w.service.run();
    }
    expect(w.sent).toHaveLength(2);
  });

  it('decided before the waiting SMS goes: cancelled', async () => {
    const list = [task()];
    const w2 = approvalWorld(list, { approvalHours: 8 });
    w2.set('2026-12-13T14:30:00Z'); // 18:30 Muscat: quiet hours, the row waits until 07:00
    await w2.service.run();
    expect(w2.sent).toHaveLength(0);
    const waiting = w2.store.rows.filter((r) => r.kind === 'APPROVAL');
    expect(waiting.length).toBe(2);
    list[0]!.open = false; // approved in the evening
    w2.set('2026-12-14T03:30:00Z'); // 07:30 Monday
    await w2.service.run();
    expect(w2.sent).toHaveLength(0);
    expect(w2.store.rows.filter((r) => r.kind === 'APPROVAL').every((r) => r.status === 'CANCELLED')).toBe(true);
  });

  it('switched off by the admin, or by the person: none', async () => {
    const off = approvalWorld([task()], { approval: false });
    off.tick(5 * HOUR);
    await off.service.run();
    expect(off.sent).toHaveLength(0);
    const w = approvalWorld([task()]);
    w.state.people.set('u2', { ...w.state.people.get('u2')!, kinds: { smsMeeting: true, smsApproval: false, smsUrgentOverdue: true, smsSystem: true } });
    w.tick(5 * HOUR);
    await w.service.run();
    expect(w.sent.map((s) => s.phone)).toEqual(['+96899998888']);
    expect(EXTRA_STOP_WORDS.personKindOff).toBeTruthy();
  });

  it('a task asked again later is a new wait (one more SMS for the new wait)', async () => {
    const list = [task()];
    const w = approvalWorld(list);
    w.tick(5 * HOUR);
    await w.service.run();
    expect(w.sent).toHaveLength(2);
    list[0]!.requestedAt = new Date(w.at().getTime());
    w.set('2026-12-14T04:00:00Z');
    await w.service.run();
    w.tick(5 * HOUR);
    await w.service.run();
    expect(w.sent).toHaveLength(4);
  });
});
