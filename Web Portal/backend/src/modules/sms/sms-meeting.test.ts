import { describe, expect, it } from 'vitest';
import { extrasWorld, MIN } from './sms-extras-harness';
import { DEFAULT_SMS_KIND_SETTINGS, EXTRA_STOP_WORDS, meetingStop, planMeetingSms, readKindSettings, type MeetingFacts, type SmsExtraSource } from './sms-kinds';
import { STOP_WORDS } from './sms-plan';
import { fitsOne, meetingSmsText } from './sms-text';
import { smsKindWords } from './sms-log-export';

// More SMS, kind 1 (owner, 12 Dec 2026): "Meeting starting soon" — 15 minutes before, to each invitee who accepted and the
// organizer; never to someone who declined, for a cancelled meeting or one that already started.

const START = new Date('2026-12-13T06:30:00Z'); // 10:30 Muscat
const meeting = (over: Partial<MeetingFacts> = {}): MeetingFacts => ({
  id: 'm1',
  title: 'Contoso site review',
  startAt: START,
  status: 'SCHEDULED',
  deleted: false,
  timeZone: 'Asia/Muscat',
  where: 'Room 2',
  organizerId: 'boss',
  acceptedIds: ['u1'],
  declinedIds: [],
  ...over,
});

describe('meeting starting soon: the text', () => {
  it('says what, when and where, with the link, in one SMS', () => {
    const text = meetingSmsText({ title: 'Contoso site review', startAt: START, timeZone: 'Asia/Muscat', where: 'Room 2', link: 'https://task.example.com/meetings/m1' });
    expect(text).toBe('MICO360: Contoso site review starts at 10:30 (Room 2). https://task.example.com/meetings/m1');
    expect(fitsOne(text)).toBe(true);
  });
  it('cuts a long title to stay under 160 characters', () => {
    const text = meetingSmsText({ title: 'Fabrikam quarterly planning and budget review '.repeat(5), startAt: START, timeZone: 'Asia/Muscat', where: 'Online', link: 'https://task.example.com/meetings/m1' });
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toContain('... starts at 10:30 (Online).');
  });
});

describe('meeting starting soon: the plan', () => {
  const at = (iso: string) => new Date(iso);
  it('plans one for the organizer and each person who accepted, from 15 minutes before', () => {
    expect(planMeetingSms({ now: at('2026-12-13T06:14:00Z'), meetings: [meeting()], appUrl: 'https://x' })).toHaveLength(0);
    const p = planMeetingSms({ now: at('2026-12-13T06:15:00Z'), meetings: [meeting()], appUrl: 'https://x' });
    expect(p.map((x) => x.userId).sort()).toEqual(['boss', 'u1']);
    expect(p[0]).toMatchObject({ kind: 'MEETING', refId: 'meeting:m1', refAt: START, taskId: null, dedupeKey: `m:m1:boss:${START.getTime()}` });
  });
  it('skips people who declined, drafts, cancelled, deleted and started meetings', () => {
    const now = at('2026-12-13T06:20:00Z');
    expect(planMeetingSms({ now, meetings: [meeting({ declinedIds: ['boss'] })], appUrl: 'https://x' }).map((x) => x.userId)).toEqual(['u1']);
    for (const m of [meeting({ status: 'DRAFT' }), meeting({ status: 'CANCELLED' }), meeting({ status: 'IN_PROGRESS' }), meeting({ deleted: true })]) {
      expect(planMeetingSms({ now, meetings: [m], appUrl: 'https://x' })).toHaveLength(0);
    }
    expect(planMeetingSms({ now: START, meetings: [meeting()], appUrl: 'https://x' })).toHaveLength(0);
  });
  it('a moved meeting is planned again for its new time (a new dedupe key)', () => {
    const later = new Date(START.getTime() + 60 * MIN);
    const [a] = planMeetingSms({ now: at('2026-12-13T06:20:00Z'), meetings: [meeting()], appUrl: 'https://x' });
    const [b] = planMeetingSms({ now: at('2026-12-13T07:20:00Z'), meetings: [meeting({ startAt: later })], appUrl: 'https://x' });
    expect(a!.dedupeKey).not.toBe(b!.dedupeKey);
  });
  it('why a waiting one stops: moved, cancelled, declined, started', () => {
    const row = { userId: 'u1', refAt: START };
    const now = at('2026-12-13T06:20:00Z');
    expect(meetingStop(row, meeting(), now)).toBeNull();
    expect(meetingStop(row, meeting({ startAt: new Date(START.getTime() + MIN) }), now)).toBe(EXTRA_STOP_WORDS.meetingMoved);
    expect(meetingStop(row, meeting({ status: 'CANCELLED' }), now)).toBe(EXTRA_STOP_WORDS.meetingCancelled);
    expect(meetingStop(row, meeting({ acceptedIds: [], declinedIds: ['u1'] }), now)).toBe(EXTRA_STOP_WORDS.declined);
    expect(meetingStop(row, undefined, now)).toBe(EXTRA_STOP_WORDS.meetingGone);
    expect(meetingStop(row, meeting(), START)).toBe(EXTRA_STOP_WORDS.meetingStarted);
  });
});

describe('what sends an SMS: the switches', () => {
  it('new kinds start off, except the sign-in code; approvals after 24 h', () => {
    expect(DEFAULT_SMS_KIND_SETTINGS).toEqual({ meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, rule: false, approvalHours: 24 });
    expect(readKindSettings(null)).toEqual(DEFAULT_SMS_KIND_SETTINGS);
    expect(readKindSettings('{"meeting":true,"approvalHours":8}')).toMatchObject({ meeting: true, approvalHours: 8, signIn: true });
    expect(readKindSettings({ approvalHours: 5 }).approvalHours).toBe(24);
  });
});

/** A meeting source over a changeable list (as prisma-sms-kind-facts reads it). */
function meetingWorld(opts: Parameters<typeof extrasWorld>[0] = {}) {
  const list: MeetingFacts[] = [meeting()];
  const w = extrasWorld({
    kinds: { meeting: true },
    ...opts,
    sources: ({ now }): SmsExtraSource[] => [
      {
        kind: 'MEETING',
        plan: async (at) => planMeetingSms({ now: at, meetings: list, appUrl: 'https://task.example.com' }),
        stop: async (rows) => new Map(rows.map((r) => [r.id, meetingStop(r, list.find((m) => `meeting:${m.id}` === r.refId), now())] as const).filter((x): x is [string, string] => !!x[1])),
      },
    ],
  });
  return { ...w, list };
}

describe('meeting starting soon: through the SMS outbox', () => {
  it('sends one SMS each, once (dedupe), and logs it as "Meeting soon"', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z' });
    await w.service.run();
    await w.service.run();
    w.tick(5 * MIN);
    await w.service.run();
    expect(w.sent.map((s) => s.phone).sort()).toEqual(['+96891234567', '+96899998888']);
    expect(w.sent[0]!.text).toBe('MICO360: Contoso site review starts at 10:30 (Room 2). https://task.example.com/meetings/m1');
    const log = await w.store.list({ kinds: ['MEETING'] }, { skip: 0, take: 10 });
    expect(log.total).toBe(2);
    expect(log.rows.every((r) => r.status === 'SENT' && r.refId === 'meeting:m1')).toBe(true);
    expect(smsKindWords(log.rows[0]!)).toBe('Meeting soon');
  });

  it('a meeting moved after it was planned cancels the waiting SMS and plans one for the new time', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z', prefs: { muted: [], pauseUntil: '2026-12-13T06:25:00.000Z' } });
    await w.service.run();
    expect(w.store.rows.every((r) => r.status === 'HELD')).toBe(true);
    w.list[0] = meeting({ startAt: new Date('2026-12-13T06:40:00Z') });
    w.set('2026-12-13T06:26:00Z');
    await w.service.run();
    const old = w.store.rows.filter((r) => r.refAt?.getTime() === START.getTime());
    expect(old.every((r) => r.status === 'CANCELLED' && r.reason === EXTRA_STOP_WORDS.meetingMoved)).toBe(true);
    expect(w.store.rows.filter((r) => r.refAt?.getTime() === new Date('2026-12-13T06:40:00Z').getTime())).toHaveLength(2);
  });

  it('a cancelled meeting cancels the waiting SMS; nothing is sent', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z', prefs: { muted: [], pauseUntil: '2026-12-13T06:25:00.000Z' } });
    await w.service.run();
    w.list[0] = meeting({ status: 'CANCELLED' });
    w.tick(10 * MIN);
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows.every((r) => r.status === 'CANCELLED' && r.reason === EXTRA_STOP_WORDS.meetingCancelled)).toBe(true);
  });

  it('switched off by the administrator: nothing is planned, and waiting ones are cancelled', async () => {
    const off = meetingWorld({ start: '2026-12-13T06:16:00Z', kinds: { meeting: false } });
    await off.service.run();
    expect(off.store.rows).toHaveLength(0);
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z', prefs: { muted: [], pauseUntil: '2026-12-13T06:25:00.000Z' } });
    await w.service.run();
    w.state.kinds.meeting = false;
    await w.service.run();
    expect(w.store.rows.every((r) => r.status === 'CANCELLED' && r.reason === EXTRA_STOP_WORDS.kindOff)).toBe(true);
  });

  it('the person’s own meeting switch, their SMS switch and their number still apply', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z' });
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: '+96891234567', kinds: { smsMeeting: false } });
    w.state.people.set('boss', { active: true, smsUrgent: false, phone: '+96899998888' });
    await w.service.run();
    expect(w.store.rows).toHaveLength(0);
    const v = meetingWorld({ start: '2026-12-13T06:16:00Z', prefs: { muted: [], pauseUntil: '2026-12-13T06:25:00.000Z' } });
    await v.service.run();
    v.state.people.set('u1', { active: true, smsUrgent: true, phone: null });
    await v.service.run();
    expect(v.store.rows.find((r) => r.userId === 'u1')).toMatchObject({ status: 'CANCELLED', reason: STOP_WORDS.number });
  });

  it('owner’s ruling: a meeting inside quiet hours still sends (the person chose to attend)', async () => {
    const w = meetingWorld({ start: '2026-12-13T15:50:00Z' }); // 19:50 Muscat: quiet hours
    w.list[0] = meeting({ startAt: new Date('2026-12-13T16:00:00Z') });
    await w.service.run();
    expect(w.sent).toHaveLength(2);
  });

  it('Pause holds it; if the meeting starts meanwhile it is cancelled', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z', prefs: { muted: [], pauseUntil: '2026-12-13T08:00:00.000Z' } });
    await w.service.run();
    expect(w.store.rows.every((r) => r.status === 'HELD')).toBe(true);
    w.set('2026-12-13T06:31:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows.every((r) => r.status === 'CANCELLED' && r.reason === EXTRA_STOP_WORDS.meetingStarted)).toBe(true);
  });

  it('the hourly limit: one SMS per meeting per person per hour (a moved meeting waits)', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z' });
    await w.service.run();
    w.list[0] = meeting({ startAt: new Date('2026-12-13T06:35:00Z') });
    w.tick(5 * MIN);
    await w.service.run();
    const second = w.store.rows.filter((r) => r.refAt?.getTime() === new Date('2026-12-13T06:35:00Z').getTime());
    expect(second.every((r) => r.status === 'WAITING' && r.reason === 'Waiting: one SMS per task per person per hour.')).toBe(true);
    expect(w.sent).toHaveLength(2);
  });

  it('a number of a country that isn’t allowed is logged Not sent, never given to the gateway', async () => {
    const w = meetingWorld({ start: '2026-12-13T06:16:00Z' });
    w.list[0] = meeting({ acceptedIds: ['uae'] });
    await w.service.run();
    expect(w.sent.map((s) => s.phone)).toEqual(['+96899998888']);
    expect(w.store.rows.find((r) => r.userId === 'uae')).toMatchObject({ status: 'BLOCKED', reason: 'Not sent: country not allowed (+971)' });
  });
});
