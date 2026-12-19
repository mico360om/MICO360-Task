import { describe, expect, it } from 'vitest';
import type { NotificationPolicy } from '../notify-policy/policy';
import type { PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient, SendResult } from './gateway-client';
import { createMemorySmsStore } from './memory-sms-store';
import { DEFAULT_SMS_REMINDERS } from './sms-config';
import { holdUntil } from './sms-plan';
import { createSmsService, REMIND_SMS_WORDS, type SmsPersonFacts, type SmsTaskFacts } from './sms-service';
import { smsFits, taskRemindSmsText } from './sms-text';

/**
 * Send reminder (owner, 20 Dec 2026): a reminder someone sends by hand goes by SMS at once — never held for quiet hours
 * or Pause, whatever the person's own SMS switches say — but only while SMS is on, only to an allowed country, and at
 * most one SMS per task per person per hour (the limit every task SMS already has). A failure the gateway may recover
 * from is retried by the sweep (and its failover), like every other SMS.
 */

const TZ = 'Asia/Muscat';
const MIN = 60_000;

function world(opts: { on?: boolean; results?: SendResult[]; prefs?: PersonDeliveryPrefs } = {}) {
  let clock = new Date('2026-12-20T17:00:00Z'); // Sunday 21:00 Muscat: inside quiet hours
  const now = () => clock;
  const store = createMemorySmsStore(now);
  const sent: { id: string; phone: string; text: string }[] = [];
  const results = [...(opts.results ?? [])];
  const gateway: GatewayClient = {
    async health() {
      return { ok: true, online: true, lastSeen: null, reason: null };
    },
    async send(_cfg, msg) {
      sent.push({ id: msg.id, phone: msg.phone, text: msg.text });
      return results.shift() ?? { ok: true, state: 'Pending' };
    },
    async status() {
      return { ok: true, state: 'Processed', error: null };
    },
    async listWebhooks() {
      return { ok: true, hooks: [] };
    },
    async registerWebhook() {
      return { ok: true, id: 'w' };
    },
  };
  const state = {
    on: opts.on ?? true,
    task: { key: 'ACME-12', title: 'Pour the slab', deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: false, dueDay: null, deadline: null, assigneeIds: ['u1'] } as SmsTaskFacts,
    // u1 turned SMS off for themselves: a reminder sent by hand still goes (owner, decision 3).
    people: new Map<string, SmsPersonFacts>([['u1', { active: true, smsUrgent: false, phone: '+96891234567' }]]),
  };
  const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
  const prefs = opts.prefs ?? ({ muted: [], pauseUntil: '2026-12-25T00:00:00Z' } as unknown as PersonDeliveryPrefs);
  const service = createSmsService({
    store,
    gateway,
    timeZone: TZ,
    appUrl: 'https://task.example.com',
    now,
    config: {
      isOn: async () => state.on,
      gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }),
      reminders: async () => DEFAULT_SMS_REMINDERS,
      allowedCountries: async () => ['OM'],
    },
    person: async (_u, at) => ({ prefs, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
    facts: {
      async stampSuperUrgent() {},
      async superUrgentTasks() {
        return [];
      },
      async tasks(ids) {
        return new Map(ids.filter((i) => i === 't1').map((i) => [i, { ...state.task }]));
      },
      async people(ids) {
        return new Map(ids.filter((i) => state.people.has(i)).map((i) => [i, { ...state.people.get(i)! }]));
      },
    },
  });
  return { store, sent, service, state, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)), at: () => clock };
}

const one = { taskId: 't1', userId: 'u1', phone: '+96891234567', text: 'MICO360 reminder from Sara Ali: #ACME-12 Pour the slab. https://task.example.com/tasks/t1' };

describe('a reminder by SMS, sent by hand', () => {
  it('goes at once, in quiet hours and a Pause, with the person’s own SMS switch off — logged as a Task reminder', async () => {
    const w = world();
    const r = await w.service.sendReminderNow(one);
    expect(r).toEqual({ status: 'sent', reason: null });
    expect(w.sent).toEqual([{ id: w.store.rows[0]!.id, phone: '+96891234567', text: one.text }]);
    expect(w.store.rows[0]).toMatchObject({ kind: 'REMIND', status: 'SENT', channel: 'SMS', taskId: 't1', userId: 'u1', attempts: 1 });
  });

  it('is never held by quiet hours or Pause', () => {
    const ctx = { now: new Date(), policy: { quietHours: { mode: 'workingHours' } } } as never;
    expect(holdUntil('REMIND', { muted: [], pauseUntil: '2099-01-01T00:00:00Z' } as never, ctx)).toBeNull();
  });

  it('nothing goes while SMS is off', async () => {
    const w = world({ on: false });
    expect(await w.service.sendReminderNow(one)).toEqual({ status: 'off', reason: REMIND_SMS_WORDS.off });
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows).toHaveLength(0);
  });

  it('a number of a country that isn’t allowed is logged Not sent, never given to the gateway', async () => {
    const w = world();
    const r = await w.service.sendReminderNow({ ...one, phone: '+971501234567' });
    expect(r.status).toBe('blocked');
    expect(w.sent).toHaveLength(0);
    expect(w.store.rows[0]).toMatchObject({ kind: 'REMIND', status: 'BLOCKED', reason: 'Not sent: country not allowed (+971)' });
  });

  it('one SMS per task per person per hour: a second within the hour is not sent (logged, not counted)', async () => {
    const w = world();
    await w.service.sendReminderNow(one);
    w.tick(10 * MIN);
    const r = await w.service.sendReminderNow(one);
    expect(r.status).toBe('limit');
    expect(r.reason).toMatch(/one SMS per task per person per hour/);
    expect(w.sent).toHaveLength(1);
    expect(w.store.rows[1]).toMatchObject({ kind: 'REMIND', status: 'CANCELLED' });
    expect(w.store.rows[1]!.acceptedAt).toBeNull();
    w.tick(51 * MIN);
    expect((await w.service.sendReminderNow(one)).status).toBe('sent');
    expect(w.sent).toHaveLength(2);
  });

  it('a failure the gateway may recover from waits for the sweep, which sends it (not held, not cancelled as not Super Urgent)', async () => {
    const w = world({ results: [{ ok: false, retry: true, status: 503, reason: 'The gateway is busy.' }] });
    const r = await w.service.sendReminderNow(one);
    expect(r).toEqual({ status: 'retrying', reason: 'Will try again: The gateway is busy.' });
    expect(w.store.rows[0]).toMatchObject({ status: 'WAITING', attempts: 1 });
    w.tick(2 * MIN);
    await w.service.run();
    expect(w.sent).toHaveLength(2);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('a waiting retry is cancelled when the task goes to the Recycle Bin or SMS is switched off', async () => {
    const w = world({ results: [{ ok: false, retry: true, status: 503, reason: 'busy' }] });
    await w.service.sendReminderNow(one);
    w.state.task.deleted = true;
    w.tick(2 * MIN);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: 'The task was deleted.' });
  });

  it('two at once (two senders, or SMS + email-and-SMS within milliseconds): one SMS, the other is the limit', async () => {
    const w = world();
    const both = await Promise.all([w.service.sendReminderNow(one), w.service.sendReminderNow({ ...one, text: 'another sender' })]);
    expect(both.map((r) => r.status).sort()).toEqual(['limit', 'sent']);
    expect(w.sent).toHaveLength(1);
    expect(w.store.rows.filter((r) => r.status === 'CANCELLED')).toHaveLength(1);
  });

  it('a reminder waiting for its retry counts as this hour’s SMS: another one is the limit', async () => {
    const w = world({ results: [{ ok: false, retry: true, status: 503, reason: 'busy' }] });
    expect((await w.service.sendReminderNow(one)).status).toBe('retrying');
    w.tick(MIN / 2);
    expect((await w.service.sendReminderNow(one)).status).toBe('limit');
    expect(w.sent).toHaveLength(1);
  });

  it('a retry is not sent when another SMS for the task reached the person within the hour', async () => {
    const w = world({ results: [{ ok: false, retry: true, status: 503, reason: 'busy' }] });
    await w.service.sendReminderNow(one);
    const other = await w.store.insert({ dedupeKey: 'x:1', taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: one.phone, text: 'assigned', status: 'SENT', nextAttemptAt: w.at() });
    await w.store.update(other!.id, { acceptedAt: w.at() });
    w.tick(2 * MIN);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: REMIND_SMS_WORDS.limit });
  });

  it('a retry stops when the person is no longer assigned, or the task was completed', async () => {
    for (const [change, reason] of [[(t: SmsTaskFacts) => (t.assigneeIds = []), 'The person is no longer assigned.'], [(t: SmsTaskFacts) => (t.done = true), 'The task was completed.']] as const) {
      const w = world({ results: [{ ok: false, retry: true, status: 503, reason: 'busy' }] });
      await w.service.sendReminderNow(one);
      change(w.state.task);
      w.tick(2 * MIN);
      await w.service.run();
      expect(w.sent).toHaveLength(1);
      expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason });
    }
  });

  it('a refused message fails at once with the gateway’s reason', async () => {
    const w = world({ results: [{ ok: false, retry: false, status: 400, reason: 'Bad number.' }] });
    expect(await w.service.sendReminderNow(one)).toEqual({ status: 'failed', reason: 'Bad number.' });
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED' });
  });
});

describe('the reminder SMS text', () => {
  const base = { sender: 'Sara Ali', key: 'ACME-12', title: 'Pour the slab', dueDay: '2026-12-22', note: null, now: new Date('2026-12-20T06:00:00Z'), timeZone: TZ, link: 'https://task.example.com/tasks/t1' };

  it('names the sender, the task, its due day, the note and the link', () => {
    expect(taskRemindSmsText(base)).toBe('MICO360 reminder from Sara Ali: #ACME-12 Pour the slab - due 22 Dec. https://task.example.com/tasks/t1');
    expect(taskRemindSmsText({ ...base, dueDay: null, note: 'Please send the photos.' })).toBe('MICO360 reminder from Sara Ali: #ACME-12 Pour the slab. Please send the photos. https://task.example.com/tasks/t1');
  });

  it('cuts the note first, then the title, to fit two SMS', () => {
    const long = taskRemindSmsText({ ...base, note: 'x '.repeat(150) });
    expect(smsFits(long)).toBe(true);
    expect(long).toContain('#ACME-12 Pour the slab - due 22 Dec.');
    expect(long).toMatch(/\.\.\. https:\/\/task\.example\.com\/tasks\/t1$/);
    const huge = taskRemindSmsText({ ...base, title: 'T'.repeat(400), note: 'n'.repeat(300) });
    expect(smsFits(huge)).toBe(true);
    expect(huge).not.toContain('nnn');
    expect(huge.endsWith('https://task.example.com/tasks/t1')).toBe(true);
  });

  it('is in the recipient’s language (Arabic)', () => {
    const ar = taskRemindSmsText({ ...base, lang: 'ar', note: 'أرسل الصور' });
    expect(ar).toMatch(/[؀-ۿ]/);
    expect(ar).toContain('Sara Ali');
    expect(ar).toContain('#ACME-12');
    expect(ar).toContain('أرسل الصور');
    expect(smsFits(ar)).toBe(true);
  });
});
