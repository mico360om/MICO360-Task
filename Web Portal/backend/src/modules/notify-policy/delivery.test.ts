import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, type NotificationPolicy } from './policy';
import { decideDelivery, isQuiet, quietEnd, quietSpecFor, type DeliveryContext, type PersonDeliveryPrefs } from './delivery';

const MUSCAT = 'Asia/Muscat';
// Sunday to Thursday, 08:00–17:00; Wednesday 18 Nov 2026 a holiday.
const ctx = (now: string, over: Partial<DeliveryContext> = {}): DeliveryContext => ({
  now: new Date(now),
  policy: DEFAULT_POLICY,
  calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [{ day: '2026-11-18', name: 'National Day' }] },
  hours: { start: '08:00', end: '17:00' },
  companyZone: MUSCAT,
  personZone: MUSCAT,
  ...over,
});
const prefs = (p: Partial<PersonDeliveryPrefs> = {}): PersonDeliveryPrefs => ({ muted: [], ...p });
// Times in Muscat (UTC+4): Sunday 15 Nov 2026 09:00 = 05:00Z.
const SUN_0900 = '2026-11-15T05:00:00Z';
const SUN_2000 = '2026-11-15T16:00:00Z';
const THU_1800 = '2026-11-12T14:00:00Z';
const MON_0800 = '2026-11-16T04:00:00.000Z';
const SUN_0800 = '2026-11-15T04:00:00.000Z';

describe('quiet hours', () => {
  it('the company default is outside working hours, days off quiet all day; quiet ends at the next working morning', () => {
    const spec = quietSpecFor(prefs(), ctx(SUN_0900));
    expect(isQuiet(new Date(SUN_0900), spec)).toBe(false);
    expect(isQuiet(new Date(SUN_2000), spec)).toBe(true);
    expect(quietEnd(new Date(SUN_2000), spec)?.toISOString()).toBe(MON_0800);
    expect(quietEnd(new Date(THU_1800), spec)?.toISOString()).toBe(SUN_0800);
    // Tuesday evening: Wednesday is a holiday, so Thursday morning.
    expect(quietEnd(new Date('2026-11-17T15:00:00Z'), spec)?.toISOString()).toBe('2026-11-19T04:00:00.000Z');
    expect(quietEnd(new Date(SUN_0900), spec)).toBeNull();
  });

  it('a company can set nightly quiet hours instead (days off stay quiet)', () => {
    const policy: NotificationPolicy = { ...DEFAULT_POLICY, quietHours: { ...DEFAULT_POLICY.quietHours, mode: 'custom', start: '21:00', end: '07:00' } };
    const spec = quietSpecFor(prefs(), ctx(SUN_2000, { policy }));
    expect(isQuiet(new Date(SUN_2000), spec)).toBe(false); // 20:00
    expect(isQuiet(new Date('2026-11-15T18:00:00Z'), spec)).toBe(true); // 22:00
    expect(quietEnd(new Date('2026-11-15T18:00:00Z'), spec)?.toISOString()).toBe('2026-11-16T03:00:00.000Z'); // Mon 07:00
    expect(isQuiet(new Date('2026-11-13T08:00:00Z'), spec)).toBe(true); // Friday noon
  });

  it('a person’s own quiet hours are in their own time zone; they may keep days off loud', () => {
    const p = prefs({ quietHours: { mode: 'custom', start: '22:00', end: '06:30', daysOff: false } });
    const london = ctx('2026-11-15T23:00:00Z', { personZone: 'Europe/London' }); // 23:00 in London
    const spec = quietSpecFor(p, london);
    expect(isQuiet(london.now, spec)).toBe(true);
    expect(quietEnd(london.now, spec)?.toISOString()).toBe('2026-11-16T06:30:00.000Z');
    expect(isQuiet(new Date('2026-11-13T12:00:00Z'), spec)).toBe(false); // a Friday afternoon: not quiet for them
  });

  it('a person can turn quiet hours off', () => {
    const spec = quietSpecFor(prefs({ quietHours: { mode: 'off', start: '22:00', end: '07:00', daysOff: true } }), ctx(SUN_2000));
    expect(isQuiet(new Date(SUN_2000), spec)).toBe(false);
  });
});

describe('what happens to one notice', () => {
  it('in working time: bell, push now; email only where on', () => {
    expect(decideDelivery('TASK_OVERDUE', prefs(), ctx(SUN_0900))).toEqual({ kind: 'overdue', bell: true, push: 'now', email: 'off', releaseAt: null });
    expect(decideDelivery('TASK_ESCALATION_ADMIN', prefs(), ctx(SUN_0900))).toMatchObject({ push: 'now', email: 'now' });
  });

  it('in quiet hours the bell still fills and the push and email wait for the morning', () => {
    expect(decideDelivery('TASK_ESCALATION_ADMIN', prefs(), ctx(SUN_2000))).toEqual({ kind: 'escalationAdmin', bell: true, push: 'hold', email: 'hold', releaseAt: new Date(MON_0800) });
  });

  it('meeting reminders and @mentions come through quiet hours unless the person turned that off', () => {
    expect(decideDelivery('MEETING_REMINDER', prefs(), ctx(SUN_2000)).push).toBe('now');
    expect(decideDelivery('MENTION', prefs(), ctx(SUN_2000))).toMatchObject({ push: 'now', email: 'now' });
    expect(decideDelivery('CHAT_MESSAGE', prefs(), ctx(SUN_2000)).push).toBe('now');
    expect(decideDelivery('MENTION', prefs({ breakThrough: { mentions: false } }), ctx(SUN_2000)).push).toBe('hold');
    expect(decideDelivery('MEETING_REMINDER', prefs({ breakThrough: { meetings: false } }), ctx(SUN_2000)).push).toBe('hold');
  });

  it('a held meeting reminder that would come after the meeting starts is dropped', () => {
    const d = decideDelivery('MEETING_REMINDER', prefs({ breakThrough: { meetings: false } }), ctx(SUN_2000), { expiresAt: new Date('2026-11-15T18:00:00Z') });
    expect(d).toMatchObject({ bell: true, push: 'off' });
  });

  it('a muted type gets nothing; a required kind keeps its bell and push even when muted', () => {
    expect(decideDelivery('TASK_COMMENT', prefs({ muted: ['TASK_COMMENT'] }), ctx(SUN_0900))).toMatchObject({ bell: false, push: 'off', email: 'off' });
    expect(decideDelivery('TASK_ESCALATION', prefs({ muted: ['TASK_ESCALATION'] }), ctx(SUN_0900))).toMatchObject({ bell: true, push: 'now' });
  });

  it('Pause: everything not required loses push and email (the bell fills); required pushes wait for the pause to end', () => {
    const p = prefs({ pauseUntil: '2026-11-15T07:00:00.000Z' }); // until 11:00 Sunday
    expect(decideDelivery('TASK_OVERDUE', p, ctx(SUN_0900))).toMatchObject({ bell: true, push: 'off', email: 'off' });
    expect(decideDelivery('MENTION', p, ctx(SUN_0900))).toMatchObject({ bell: true, push: 'off', email: 'off' });
    expect(decideDelivery('TASK_ESCALATION', p, ctx(SUN_0900))).toEqual({ kind: 'escalation', bell: true, push: 'hold', email: 'off', releaseAt: new Date('2026-11-15T07:00:00.000Z') });
    // A pause that ends in quiet hours: held until the quiet hours end too.
    const late = prefs({ pauseUntil: SUN_2000 });
    expect(decideDelivery('TASK_ESCALATION', late, ctx(SUN_0900)).releaseAt?.toISOString()).toBe(MON_0800);
    // An expired pause is no pause.
    expect(decideDelivery('TASK_OVERDUE', prefs({ pauseUntil: '2026-11-15T04:00:00.000Z' }), ctx(SUN_0900)).push).toBe('now');
  });

  it('answers to the person’s own requests (MICO AI) are never held by quiet hours', () => {
    expect(decideDelivery('MICO_AI_ANSWER', prefs(), ctx(SUN_2000))).toEqual({ kind: null, bell: true, push: 'now', email: 'off', releaseAt: null });
    expect(decideDelivery('TASK_DIGEST', prefs(), ctx(SUN_2000))).toMatchObject({ kind: null, push: 'hold' });
  });

  it('a reminder someone sent by hand (Send reminder) goes at once: quiet hours and Pause don’t hold its push; no email', () => {
    const now = { kind: null, bell: true, push: 'now', email: 'off', releaseAt: null };
    expect(decideDelivery('TASK_REMINDER_MANUAL', prefs(), ctx(SUN_2000))).toEqual(now);
    expect(decideDelivery('TASK_REMINDER_MANUAL', prefs({ pauseUntil: '2026-11-20T00:00:00.000Z' }), ctx(SUN_0900))).toEqual(now);
  });

  it('a calendar with no working morning never holds (nothing would ever go)', () => {
    expect(decideDelivery('TASK_OVERDUE', prefs(), ctx(SUN_2000, { calendar: { workingDays: [], holidays: [] } })).push).toBe('now');
  });
});

describe('notification clarity: what Settings says about quiet hours and Pause', () => {
  it('quiet now: says when it ends; not quiet: says when the next quiet hours start', async () => {
    const { quietStatus } = await import('./delivery');
    // Sunday 20:00 (after work): quiet until Monday 08:00.
    expect(quietStatus(new Date(SUN_2000), quietSpecFor(prefs(), ctx(SUN_2000)))).toEqual({ now: true, endsAt: MON_0800, nextStart: null });
    // Sunday 09:00 (at work): the next quiet hours start at 17:00.
    expect(quietStatus(new Date(SUN_0900), quietSpecFor(prefs(), ctx(SUN_0900)))).toEqual({ now: false, endsAt: null, nextStart: '2026-11-15T13:00:00.000Z' });
    // Own hours 22:00–06:30 with days off loud, Sunday 09:00: next 22:00 tonight.
    const own = prefs({ quietHours: { mode: 'custom', start: '22:00', end: '06:30', daysOff: false } });
    expect(quietStatus(new Date(SUN_0900), quietSpecFor(own, ctx(SUN_0900))).nextStart).toBe('2026-11-15T18:00:00.000Z');
    // A day off is quiet from its midnight: Thursday 16:00 → quiet from 17:00, and Friday is a day off anyway.
    expect(quietStatus(new Date('2026-11-12T12:00:00Z'), quietSpecFor(prefs(), ctx('2026-11-12T12:00:00Z'))).nextStart).toBe('2026-11-12T13:00:00.000Z');
    // None at all.
    const off = prefs({ quietHours: { mode: 'off', start: '22:00', end: '07:00', daysOff: true } });
    expect(quietStatus(new Date(SUN_2000), quietSpecFor(off, ctx(SUN_2000)))).toEqual({ now: false, endsAt: null, nextStart: null });
  });

  it('a pause: required notices wait until it ends — or until the quiet hours after it end', async () => {
    const { pauseRelease } = await import('./delivery');
    // Paused until Sunday 12:00 (working time): required notices go at 12:00.
    expect(pauseRelease(prefs({ pauseUntil: '2026-11-15T08:00:00.000Z' }), ctx(SUN_0900))?.toISOString()).toBe('2026-11-15T08:00:00.000Z');
    // Paused until Sunday 20:00 (quiet hours): they go at Monday 08:00.
    expect(pauseRelease(prefs({ pauseUntil: SUN_2000 }), ctx(SUN_0900))?.toISOString()).toBe(MON_0800);
    // No pause, or one already over.
    expect(pauseRelease(prefs(), ctx(SUN_0900))).toBeNull();
    expect(pauseRelease(prefs({ pauseUntil: '2026-11-15T04:00:00.000Z' }), ctx(SUN_0900))).toBeNull();
  });
});

describe('the birthday greeting email (owner, 20 Dec 2026)', () => {
  it('goes at the daily run even in quiet hours or on a day off; the push still waits (and is dropped at midnight)', () => {
    const endOfDay = new Date('2026-11-15T20:00:00Z'); // midnight in Muscat
    const quiet = decideDelivery('BIRTHDAY_GREETING', prefs(), ctx(SUN_2000), { expiresAt: endOfDay });
    expect(quiet).toMatchObject({ bell: true, email: 'now', push: 'off' });
    expect(decideDelivery('BIRTHDAY_GREETING', prefs(), ctx(SUN_0900))).toMatchObject({ bell: true, push: 'now', email: 'now' });
  });
  it('the person can still switch the greeting email off', () => {
    const off = prefs({ channels: { birthdayGreeting: { email: false } } } as Partial<PersonDeliveryPrefs>);
    expect(decideDelivery('BIRTHDAY_GREETING', off, ctx(SUN_2000))).toMatchObject({ email: 'off' });
  });
  it('other notices are unchanged: the daily list never emails, a task escalation still waits', () => {
    expect(decideDelivery('BIRTHDAYS_TEAM', prefs(), ctx(SUN_2000))).toMatchObject({ email: 'off' });
    expect(decideDelivery('TASK_ESCALATION_ADMIN', prefs(), ctx(SUN_2000))).toMatchObject({ email: 'hold' });
  });
});

describe('Learning Hub tracking (28 Dec 2026): emails about mandatory courses', () => {
  const email = (p: Partial<PersonDeliveryPrefs>, opts: { mandatoryCourse?: boolean } = { mandatoryCourse: true }, at = SUN_0900) => decideDelivery('TRAINING_OVERDUE', prefs(p), ctx(at), opts).email;
  it('on by default for a mandatory course; a plain training notice still has none', () => {
    expect(email({})).toBe('now');
    expect(email({}, {})).toBe('off');
    expect(decideDelivery('TASK_ASSIGNED', prefs(), ctx(SUN_0900), { mandatoryCourse: true }).email).toBe(decideDelivery('TASK_ASSIGNED', prefs(), ctx(SUN_0900)).email);
  });
  it('off when the person turned training emails, training notices or this switch off', () => {
    expect(email({ channels: { training: { email: false } } })).toBe('off');
    expect(email({ channels: { training: { bell: false } } })).toBe('off');
    expect(email({ muted: ['TRAINING_OVERDUE'] })).toBe('off');
    expect(email({ trainingDueEmails: false })).toBe('off');
  });
  it('their own switch off wins over training emails turned on; without the site’s reminder their emails stay as they were', () => {
    const both = { channels: { training: { email: true } }, trainingDueEmails: false };
    expect(email(both)).toBe('off');
    expect(email(both, {})).toBe('now');
    expect(email({ channels: { training: { email: true } } })).toBe('now');
  });
  it('their own switch on wins over "email off" for the kind', () => {
    expect(email({ channels: { training: { email: false } }, trainingDueEmails: true })).toBe('now');
  });
  it('quiet hours hold it, as any email', () => {
    expect(email({}, { mandatoryCourse: true }, SUN_2000)).toBe('hold');
  });
  it('a reminder sent by hand goes straight away, in quiet hours and during a pause', () => {
    const d = decideDelivery('TRAINING_REMINDER', prefs({ pauseUntil: '2026-11-20T05:00:00Z' }), ctx(SUN_2000));
    expect(d.bell).toBe(true);
    expect(d.push).toBe('now');
  });
});
