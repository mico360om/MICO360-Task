import { describe, expect, it } from 'vitest';
import type { NotificationPolicy } from '../notify-policy/policy';
import type { PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient, SendResult } from './gateway-client';
import { createMemorySmsStore } from './memory-sms-store';
import { DEFAULT_SMS_REMINDERS } from './sms-config';
import { deadlineOf, STOP_WORDS, type PlanTask } from './sms-plan';
import { createSmsService, SMS_WORDS, type SmsPersonFacts, type SmsTaskFacts } from './sms-service';

const TZ = 'Asia/Muscat';
const MIN = 60_000;

/** A small world: one Super Urgent task, its people, a clock and a fake gateway. */
function world(opts: { on?: boolean; sendResults?: SendResult[]; prefs?: PersonDeliveryPrefs; sendDelayMs?: number; allowed?: string[]; backup?: { usable: boolean; mainOffline: boolean } } = {}) {
  let clock = new Date('2026-12-13T06:00:00Z'); // Sunday 10:00 Muscat (a working day)
  const now = () => clock;
  const store = createMemorySmsStore(now);
  const sent: { id: string; phone: string; text: string }[] = [];
  const servers: string[] = [];
  const statusServers: string[] = [];
  const results = [...(opts.sendResults ?? [])];
  const statuses = new Map<string, { state: string; error: string | null }>();
  const gateway: GatewayClient = {
    async health() {
      return { ok: true, online: true, lastSeen: null, reason: null };
    },
    async send(cfg, msg) {
      sent.push({ id: msg.id, phone: msg.phone, text: msg.text });
      servers.push(cfg.serverUrl);
      if (opts.sendDelayMs) await new Promise((r) => setTimeout(r, opts.sendDelayMs));
      return results.shift() ?? { ok: true, state: 'Pending' };
    },
    async status(cfg, id) {
      statusServers.push(cfg.serverUrl);
      const s = statuses.get(id);
      if (s) return { ok: true, ...s };
      // The gateway knows only what it was given.
      return sent.some((m) => m.id === id) ? { ok: true, state: 'Processed', error: null } : { ok: false, retry: false, status: 404, notFound: true, reason: 'The gateway doesn’t know this message.' };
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
    allowed: opts.allowed ?? ['OM'],
    task: {
      key: 'PMP-482',
      title: 'Pump check',
      deleted: false,
      merged: false,
      archived: false,
      projectArchived: false,
      done: false,
      superUrgent: true,
      dueDay: '2026-12-15',
      deadline: deadlineOf('2026-12-15', '17:00', TZ),
      assigneeIds: ['u1'],
    } as SmsTaskFacts,
    superUrgentAt: new Date('2026-12-13T05:59:00Z'),
    superUrgentById: 'boss',
    assignedAt: new Map<string, Date>([['u1', new Date('2026-12-01T06:00:00Z')]]),
    people: new Map<string, SmsPersonFacts>([
      ['u1', { active: true, smsUrgent: true, phone: '+96891234567' }],
      ['u2', { active: true, smsUrgent: true, phone: '+96871234567' }],
    ]),
    prefs: opts.prefs ?? ({ muted: [] } as PersonDeliveryPrefs),
    mainOffline: opts.backup?.mainOffline ?? false,
  };
  const alerted: { id: string; reason: string }[] = [];
  const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
  const service = createSmsService({
    store,
    gateway,
    ...(opts.backup
      ? {
          backup: {
            gatewayConfig: async () => ({ serverUrl: 'https://backup', username: 'b', password: 'p' }),
            usable: async () => opts.backup!.usable,
            mainOffline: async () => state.mainOffline,
          },
        }
      : {}),
    alerts: {
      async notDelivered({ row, reason }) {
        alerted.push({ id: row.id, reason });
        return { told: 2, emailed: row.userId === 'u1' };
      },
    },
    timeZone: TZ,
    appUrl: 'https://task.example.com/',
    now,
    config: {
      isOn: async () => state.on,
      gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }),
      reminders: async () => DEFAULT_SMS_REMINDERS,
      allowedCountries: async () => [...state.allowed],
    },
    person: async (_u, at) => ({ prefs: state.prefs, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
    facts: {
      async stampSuperUrgent() {},
      async superUrgentTasks(): Promise<PlanTask[]> {
        const t = state.task;
        if (!t.superUrgent || t.deleted || t.done || t.archived) return [];
        return [
          {
            id: 't1',
            dueDay: t.dueDay,
            deadline: t.deadline,
            superUrgentAt: state.superUrgentAt,
            superUrgentById: state.superUrgentById,
            assignees: t.assigneeIds.map((userId) => ({ userId, assignedAt: state.assignedAt.get(userId) ?? clock, assignedById: 'boss' })),
          },
        ];
      },
      async tasks(ids) {
        return new Map(ids.filter((i) => i === 't1').map((i) => [i, { ...state.task }]));
      },
      async people(ids) {
        return new Map(ids.filter((i) => state.people.has(i)).map((i) => [i, { ...state.people.get(i)! }]));
      },
    },
  });
  return {
    store,
    sent,
    servers,
    statusServers,
    alerted,
    service,
    state,
    statuses,
    at: () => clock,
    tick(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
    set(iso: string) {
      clock = new Date(iso);
    },
  };
}

describe('SMS outbox sweep', () => {
  it('sends the first message once (a second run makes no duplicate)', async () => {
    const w = world();
    await w.service.run();
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ phone: '+96891234567', text: 'MICO360 SUPER URGENT: #PMP-482 Pump check - due 15 Dec. https://task.example.com/tasks/t1' });
    expect(w.sent[0]!.id).toBe(w.store.rows[0]!.id);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ kind: 'BECAME', status: 'SENT', attempts: 1 });
  });

  it('two sweeps at the same time send each message once (each row is claimed before it is sent)', async () => {
    const w = world({ sendDelayMs: 20 });
    await w.store.insert({ dedupeKey: 'x:1', taskId: 't1', userId: 'u2', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+96871234567', text: 'x', status: 'WAITING', nextAttemptAt: w.at() });
    w.state.task.assigneeIds = ['u1', 'u2'];
    await Promise.all([w.service.run(), w.service.run(), w.service.run()]);
    const ids = w.sent.map((m) => m.id);
    expect(ids.length).toBe(new Set(ids).size);
    expect(w.store.rows.filter((r) => r.status === 'SENT')).toHaveLength(ids.length);
  });

  it('a claim left by a run that never finished is taken again after 10 minutes', async () => {
    const w = world();
    const row = await w.store.insert({ dedupeKey: 'x:2', taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'WAITING', nextAttemptAt: w.at() });
    await w.store.update(row!.id, { status: 'SENDING', claimedAt: w.at() });
    w.state.task.superUrgent = true;
    w.tick(5 * MIN);
    await w.service.run();
    expect(w.sent.map((m) => m.id)).not.toContain(row!.id);
    w.tick(6 * MIN);
    await w.service.run();
    expect((await w.store.get(row!.id))?.status).not.toBe('SENDING');
    w.tick(61 * MIN); // one SMS per task per person per hour: the sweep's own first message went before it
    await w.service.run();
    expect(w.sent.map((m) => m.id)).toContain(row!.id);
  });

  it('a claim left behind whose message the gateway already has is recorded from the gateway, never sent again (re-review)', async () => {
    const w = world();
    const row = await w.store.insert({ dedupeKey: 'x:3', taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'WAITING', nextAttemptAt: w.at() });
    await w.store.update(row!.id, { status: 'SENDING', claimedAt: w.at() });
    w.statuses.set(row!.id, { state: 'Delivered', error: null });
    w.tick(11 * MIN);
    await w.service.run();
    w.tick(61 * MIN);
    await w.service.run();
    expect(w.sent.map((m) => m.id)).not.toContain(row!.id);
    expect(await w.store.get(row!.id)).toMatchObject({ status: 'DELIVERED', claimedAt: null });
  });

  it('two sweeps at the same time keep one SMS per task per person per hour (re-review)', async () => {
    const w = world({ sendDelayMs: 20 });
    w.state.task.assigneeIds = ['u1', 'u2'];
    for (const [k, kind] of [['y:1', 'ASSIGNED'], ['y:2', 'OVERDUE'], ['y:3', 'BEFORE']] as const) {
      await w.store.insert({ dedupeKey: k, taskId: 't1', userId: 'u2', kind, beforeMinutes: null, dueDay: null, phone: '+96871234567', text: 'x', status: 'WAITING', nextAttemptAt: w.at() });
    }
    await Promise.all([w.service.run(), w.service.run(), w.service.run()]);
    expect(w.sent.filter((m) => m.phone === '+96871234567')).toHaveLength(1);
  });

  it('a test message left waiting is cancelled after 10 minutes', async () => {
    const w = world();
    const row = await w.store.insert({ dedupeKey: 't:old', taskId: null, userId: null, kind: 'TEST', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'WAITING', nextAttemptAt: w.at() });
    w.tick(11 * MIN);
    await w.service.run();
    expect((await w.store.get(row!.id))?.status).toBe('CANCELLED');
  });

  it('sends nothing while SMS is off, and cancels what waits when it is switched off', async () => {
    const off = world({ on: false });
    await off.service.run();
    expect(off.sent).toEqual([]);
    const w = world({ sendResults: [{ ok: false, retry: true, reason: 'Couldn’t reach the gateway (ECONNREFUSED).' }] });
    await w.service.run();
    w.state.on = false;
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: STOP_WORDS.smsOff });
  });

  it('retries after 1, 5 and 30 minutes, then fails with the reason', async () => {
    const down = { ok: false as const, retry: true, reason: 'Couldn’t reach the gateway (ECONNREFUSED).' };
    const w = world({ sendResults: [down, down, down, down] });
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'WAITING', attempts: 1, reason: SMS_WORDS.retrying(down.reason) });
    w.tick(59_000);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    for (const gap of [MIN, 5 * MIN, 30 * MIN]) {
      w.tick(gap);
      await w.service.run();
    }
    expect(w.sent).toHaveLength(4);
    expect(w.sent.every((s) => s.id === w.store.rows[0]!.id)).toBe(true);
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED', attempts: 4, reason: down.reason });
  });

  it('fails at once when the gateway refuses the message', async () => {
    const w = world({ sendResults: [{ ok: false, retry: false, reason: 'The gateway refused the message: bad.' }] });
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED', reason: 'The gateway refused the message: bad.' });
  });

  it('holds a reminder in quiet hours and sends it when they end; a first message goes at once', async () => {
    const w = world();
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    // Due 15 Dec 17:00 Muscat; 24 h before = 14 Dec 13:00Z (17:00 Muscat, a working day) — move the due day so it falls at night.
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z'); // 18:30 Muscat: quiet
    await w.service.run();
    expect(w.sent).toEqual([]);
    expect(w.store.rows[0]).toMatchObject({ kind: 'BEFORE', beforeMinutes: 1440, status: 'HELD', reason: SMS_WORDS.heldQuiet });
    expect(w.store.rows[0]!.heldUntil).toEqual(new Date('2026-12-14T04:00:00Z'));
    w.set('2026-12-14T04:00:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT' });

    const night = world();
    night.set('2026-12-13T16:00:00Z'); // 20:00 Muscat
    night.state.superUrgentAt = new Date('2026-12-13T15:59:00Z');
    await night.service.run();
    expect(night.sent).toHaveLength(1);
  });

  it('Pause holds the first message too, until it ends', async () => {
    const w = world({ prefs: { muted: [], pauseUntil: '2026-12-13T08:00:00.000Z' } });
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'HELD', reason: SMS_WORDS.heldPaused });
    w.set('2026-12-13T08:00:00Z');
    w.state.prefs = { muted: [] };
    await w.service.run();
    expect(w.sent).toHaveLength(1);
  });

  it('never more than one SMS per task per person per hour', async () => {
    const w = world();
    await w.service.run(); // first message at 06:00Z
    // Unassigned and assigned again at once: a new first message, which waits for the hour.
    w.state.assignedAt.set('u1', new Date('2026-12-13T06:10:00Z'));
    w.set('2026-12-13T06:10:30Z');
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    const second = w.store.rows[1]!;
    expect(second).toMatchObject({ kind: 'ASSIGNED', status: 'WAITING', reason: SMS_WORDS.hourly });
    expect(second.nextAttemptAt).toEqual(new Date('2026-12-13T07:00:00Z'));
    w.set('2026-12-13T07:00:00Z');
    await w.service.run();
    expect(w.sent).toHaveLength(2);
  });

  it('stops waiting reminders when the task is completed', async () => {
    const w = world();
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z');
    await w.service.run();
    expect(w.store.rows[0]!.status).toBe('HELD');
    w.state.task.done = true;
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: STOP_WORDS.done });
    w.set('2026-12-14T04:00:00Z');
    await w.service.run();
    expect(w.sent).toEqual([]);
  });

  it('stops for an unassigned person, and texts a newly assigned one', async () => {
    const w = world();
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z');
    await w.service.run();
    w.state.task.assigneeIds = ['u2'];
    w.state.assignedAt.set('u2', new Date('2026-12-13T14:35:00Z'));
    w.set('2026-12-13T14:35:10Z');
    await w.service.run();
    expect(w.store.rows.find((r) => r.userId === 'u1')).toMatchObject({ status: 'CANCELLED', reason: STOP_WORDS.unassigned });
    expect(w.sent).toEqual([expect.objectContaining({ phone: '+96871234567' })]);
    expect(w.store.rows.find((r) => r.userId === 'u2')).toMatchObject({ kind: 'ASSIGNED', status: 'SENT' });
  });

  it('cancels reminders for the old due date when it moves', async () => {
    const w = world();
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z');
    await w.service.run();
    w.state.task.dueDay = '2026-12-20';
    w.state.task.deadline = deadlineOf('2026-12-20', '17:00', TZ);
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: STOP_WORDS.dueChanged });
  });

  it('never texts a disabled account', async () => {
    const w = world();
    w.state.people.set('u1', { active: false, smsUrgent: true, phone: '+96891234567' });
    await w.service.run();
    expect(w.sent).toEqual([]);
    expect(w.store.rows).toEqual([]);
  });

  it('a newer reminder replaces the older one still waiting', async () => {
    const w = world();
    w.state.superUrgentAt = new Date('2026-12-01T06:00:00Z');
    w.state.task.dueDay = '2026-12-10';
    w.state.task.deadline = deadlineOf('2026-12-10', '17:00', TZ);
    w.set('2026-12-11T05:00:00Z'); // Friday 09:00 Muscat: a day off, held
    await w.service.run();
    w.set('2026-12-12T05:00:00Z'); // Saturday 09:00: held, replaces Friday's
    await w.service.run();
    expect(w.store.rows.map((r) => [r.status, r.reason])).toEqual([
      ['CANCELLED', STOP_WORDS.replaced],
      ['HELD', SMS_WORDS.heldQuiet],
    ]);
    w.set('2026-12-13T04:00:00Z'); // Sunday 08:00: one message
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.text).toContain('MICO360 SUPER URGENT, OVERDUE: #PMP-482 Pump check - was due 10 Dec.');
  });

  it('checks a sent message after 10 minutes until delivered, for at most 24 hours', async () => {
    const w = world();
    await w.service.run();
    const id = w.store.rows[0]!.id;
    w.tick(9 * MIN);
    await w.service.run();
    expect(w.store.rows[0]!.status).toBe('SENT');
    w.tick(MIN);
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', gatewayState: 'Processed' });
    w.statuses.set(id, { state: 'Delivered', error: null });
    w.tick(10 * MIN);
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'DELIVERED' });

    const quiet = world();
    await quiet.service.run();
    quiet.tick(24 * 60 * MIN);
    await quiet.service.run();
    expect(quiet.store.rows[0]).toMatchObject({ status: 'SENT', checkAfter: null, reason: SMS_WORDS.noReport });
  });

  it('takes signed delivery reports, and only checks with the gateway on unsigned ones', async () => {
    const w = world();
    await w.service.run();
    const id = w.store.rows[0]!.id;
    expect(await w.service.applyWebhook({ event: 'sms:delivered', payload: { messageId: id } }, false)).toBe('scheduled');
    expect(w.store.rows[0]!.status).toBe('SENT');
    expect(w.store.rows[0]!.checkAfter).toEqual(w.at());
    expect(await w.service.applyWebhook({ event: 'sms:sent', payload: { messageId: id } }, true)).toBe('applied');
    expect(w.store.rows[0]!.sentAt).toEqual(w.at());
    expect(await w.service.applyWebhook({ event: 'sms:failed', payload: { messageId: id, reason: 'RESULT_ERROR_NO_SERVICE' } }, true)).toBe('applied');
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED', reason: 'The phone couldn’t send it: RESULT_ERROR_NO_SERVICE.' });
    expect(await w.service.applyWebhook({ event: 'sms:delivered', payload: { messageId: id } }, true)).toBe('ignored');
    expect(await w.service.applyWebhook({ event: 'sms:delivered', payload: { messageId: 'nope' } }, true)).toBe('ignored');
  });

  it('sends a test message at once, even while SMS is off', async () => {
    const w = world({ on: false });
    const r = await w.service.sendTest('+96891234567');
    expect(r).toMatchObject({ ok: true, reason: null });
    expect(w.sent[0]).toMatchObject({ id: r.id, phone: '+96891234567' });
    const bad = world({ sendResults: [{ ok: false, retry: true, reason: 'The gateway refused the username or password.' }] });
    expect(await bad.service.sendTest('+96891234567')).toMatchObject({ ok: false, reason: 'The gateway refused the username or password.' });
    expect(bad.store.rows[0]).toMatchObject({ kind: 'TEST', status: 'FAILED' });
  });

  it('a test with its own words (Site alerts: "Send test alert") sends and keeps those words', async () => {
    const w = world();
    const r = await w.service.sendTest('+96891234567', undefined, 'MICO360 test alert: site alerts reach this phone.');
    expect(r.ok).toBe(true);
    expect(w.sent[0]).toMatchObject({ text: 'MICO360 test alert: site alerts reach this phone.' });
    expect(w.store.rows[0]).toMatchObject({ kind: 'TEST', text: 'MICO360 test alert: site alerts reach this phone.' });
  });

  it('keeps every SMS forever (owner, 12 Dec 2026): a two-year-old record is still there after runs', async () => {
    const w = world();
    await w.store.insert({ dedupeKey: 'old', taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'Old message', status: 'DELIVERED', nextAttemptAt: w.at(), createdAt: new Date(w.at().getTime() - 2 * 365 * 24 * 60 * MIN) });
    const r = await w.service.run();
    await w.service.run();
    expect(r).not.toHaveProperty('cleaned');
    expect(w.store.rows.find((x) => x.dedupeKey === 'old')).toMatchObject({ text: 'Old message', status: 'DELIVERED' });
    expect('deleteOlderThan' in w.store).toBe(false);
  });
});

describe('Backup gateway phone (owner, 12 Dec 2026)', () => {
  const DOWN = { ok: false as const, retry: true, reason: 'Couldn’t reach the gateway (ECONNREFUSED).' };

  it('the main phone offline (health check): sent through the backup, and the row says so', async () => {
    const w = world({ backup: { usable: true, mainOffline: true } });
    await w.service.run();
    expect(w.servers).toEqual(['https://backup']);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', gateway: 'backup', gatewayName: 'Backup phone' });
    // Its status is asked of the phone that sent it.
    w.state.mainOffline = false;
    w.tick(10 * MIN);
    await w.service.run();
    expect(w.statusServers).toEqual(['https://backup']);
  });

  it('the main gateway can’t be reached: the backup sends it at once', async () => {
    const w = world({ backup: { usable: true, mainOffline: false }, sendResults: [DOWN] });
    await w.service.run();
    expect(w.servers).toEqual(['https://gw', 'https://backup']);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', gateway: 'backup', gatewayName: 'Backup phone', attempts: 1 });
  });

  it('a refused sign-in on the main gateway isn’t handed to the backup; normally the main phone sends', async () => {
    const w = world({ backup: { usable: true, mainOffline: false }, sendResults: [{ ok: false, retry: true, status: 401, reason: 'The gateway refused the username or password.' }] });
    await w.service.run();
    expect(w.servers).toEqual(['https://gw']);
    const ok = world({ backup: { usable: true, mainOffline: false } });
    await ok.service.run();
    expect(ok.store.rows[0]).toMatchObject({ status: 'SENT', gateway: 'main', gatewayName: 'Main phone' });
  });

  it('a backup that hasn’t passed a test is never used', async () => {
    const w = world({ backup: { usable: false, mainOffline: true }, sendResults: [DOWN] });
    await w.service.run();
    expect(w.servers).toEqual(['https://gw']);
    expect(w.store.rows[0]).toMatchObject({ status: 'WAITING' });
  });

  it('the backup phone’s own test SMS goes through it alone', async () => {
    const w = world({ on: false, backup: { usable: false, mainOffline: false } });
    const r = await w.service.sendTest('+96891234567', 'backup');
    expect(r.ok).toBe(true);
    expect(w.servers).toEqual(['https://backup']);
    expect(w.store.rows[0]).toMatchObject({ kind: 'TEST', gateway: 'backup', gatewayName: 'Backup phone' });
  });
});

describe('“Not delivered” alert (owner, 12 Dec 2026)', () => {
  it('a message not delivered 10 minutes after the gateway took it: managers told and an email, once', async () => {
    const w = world();
    await w.service.run(); // sent at 06:00Z (the gateway keeps answering Processed)
    const id = w.store.rows[0]!.id;
    w.tick(9 * MIN);
    await w.service.run();
    expect(w.alerted).toEqual([]);
    w.tick(MIN);
    await w.service.run();
    expect(w.alerted).toEqual([{ id, reason: SMS_WORDS.noReport10 }]);
    expect(w.store.rows[0]).toMatchObject({ notDeliveredAt: w.at(), managersTold: 2, emailSentAt: w.at() });
    w.tick(10 * MIN);
    await w.service.run();
    expect(w.alerted).toHaveLength(1);
  });

  it('a failed message: told at once with the reason; a delivered one never', async () => {
    const w = world();
    await w.service.run();
    const id = w.store.rows[0]!.id;
    w.statuses.set(id, { state: 'Failed', error: 'RESULT_ERROR_GENERIC_FAILURE' });
    w.tick(10 * MIN); // the status check
    await w.service.run();
    expect(w.store.rows[0]!.status).toBe('FAILED');
    expect(w.alerted).toEqual([{ id, reason: SMS_WORDS.phoneFailed('RESULT_ERROR_GENERIC_FAILURE') }]);
    const ok = world();
    await ok.service.run();
    ok.statuses.set(ok.store.rows[0]!.id, { state: 'Delivered', error: null });
    ok.tick(10 * MIN);
    await ok.service.run();
    ok.tick(10 * MIN);
    await ok.service.run();
    expect(ok.alerted).toEqual([]);
  });

  it('never for test messages, blocked messages, or old records', async () => {
    const w = world({ on: false });
    await w.service.sendTest('+96891234567');
    await w.service.sendTest('+971501234567');
    await w.store.insert({ dedupeKey: 'old', taskId: 't1', userId: 'u1', kind: 'ASSIGNED', beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', status: 'FAILED', nextAttemptAt: w.at(), createdAt: new Date(w.at().getTime() - 3 * 24 * 60 * MIN) });
    await w.store.update(w.store.rows.at(-1)!.id, { failedAt: new Date(w.at().getTime() - 3 * 24 * 60 * MIN) });
    w.tick(30 * MIN);
    await w.service.run();
    expect(w.alerted).toEqual([]);
  });
});

describe('SMS allowed countries (owner: the administrator sets them; the server decides)', () => {
  const UAE = '+971501234567';

  it('a first message to a number whose country isn’t allowed: no gateway call, logged “Not sent”, never retried', async () => {
    const w = world();
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    await w.service.run();
    expect(w.sent).toEqual([]);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ kind: 'BECAME', status: 'BLOCKED', reason: 'Not sent: country not allowed (+971)', attempts: 0, phone: UAE });
    expect(SMS_WORDS.countryBlocked('971')).toBe('Not sent: country not allowed (+971)');
    for (const gap of [MIN, 5 * MIN, 30 * MIN, 60 * MIN]) {
      w.tick(gap);
      await w.service.run();
    }
    expect(w.sent).toEqual([]);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]!.status).toBe('BLOCKED');
  });

  it('a reminder before the due time to a number of another country is not sent (and isn’t held for quiet hours)', async () => {
    const w = world();
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z');
    await w.service.run();
    expect(w.store.rows).toEqual([expect.objectContaining({ kind: 'BEFORE', beforeMinutes: 1440, status: 'BLOCKED', reason: SMS_WORDS.countryBlocked('971') })]);
    w.set('2026-12-14T04:00:00Z');
    await w.service.run();
    expect(w.sent).toEqual([]);
  });

  it('one “Not sent” row per person per task per day, however many messages were due (12 Dec 2026)', async () => {
    const w = world();
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    await w.service.run(); // 10:00 Muscat: the first message — blocked
    w.set('2026-12-13T13:30:00Z'); // 17:30 Muscat the same day: the 24-hour reminder — blocked, not logged again
    await w.service.run();
    w.tick(MIN);
    await w.service.run();
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ status: 'BLOCKED', reason: SMS_WORDS.countryBlocked('971'), dedupeKey: 'b:t1:u1:2026-12-13' });
    w.set('2026-12-14T11:30:00Z'); // the next day: the 2-hour reminder — one new row for that day
    await w.service.run();
    expect(w.store.rows.map((r) => r.dedupeKey)).toEqual(['b:t1:u1:2026-12-13', 'b:t1:u1:2026-12-14']);
    expect(w.sent).toEqual([]);
  });

  it('blocked overdue reminders don’t count toward the overdue limit: once the country is allowed they go', async () => {
    const w = world();
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    w.state.superUrgentAt = new Date('2026-12-01T06:00:00Z');
    w.state.task.dueDay = '2026-12-10';
    w.state.task.deadline = deadlineOf('2026-12-10', '17:00', TZ);
    w.set('2026-12-13T05:00:00Z'); // Sunday 09:00 Muscat
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ kind: 'OVERDUE', status: 'BLOCKED' });
    expect(await w.store.overdueCounts(['t1'])).toEqual(new Map());
    // The administrator adds the UAE: the next day's reminder goes at once (no hourly wait from the blocked one).
    w.state.allowed = ['OM', 'AE'];
    w.set('2026-12-14T05:00:00Z');
    await w.service.run();
    expect(w.sent).toEqual([expect.objectContaining({ phone: UAE })]);
    expect(w.store.rows[1]).toMatchObject({ kind: 'OVERDUE', status: 'SENT' });
  });

  it('a blocked message doesn’t make the next allowed one wait for the hour', async () => {
    const w = world();
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    await w.service.run(); // blocked at 06:00Z
    // The person puts in an Oman number, and is assigned again ten minutes later: a new first message goes at once.
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: '+96891234567' });
    w.state.assignedAt.set('u1', new Date('2026-12-13T06:10:00Z'));
    w.set('2026-12-13T06:10:30Z');
    await w.service.run();
    expect(w.sent).toEqual([expect.objectContaining({ phone: '+96891234567' })]);
    expect(w.store.rows[1]).toMatchObject({ kind: 'ASSIGNED', status: 'SENT' });
  });

  it('a waiting message whose country was taken off the list before it went: not sent, logged', async () => {
    const w = world({ allowed: ['OM', 'AE'] });
    w.state.people.set('u1', { active: true, smsUrgent: true, phone: UAE });
    w.state.superUrgentAt = new Date('2026-12-10T06:00:00Z');
    w.state.task.dueDay = '2026-12-14';
    w.state.task.deadline = deadlineOf('2026-12-14', '17:00', TZ);
    w.set('2026-12-13T14:30:00Z'); // quiet: held
    await w.service.run();
    expect(w.store.rows[0]).toMatchObject({ status: 'HELD' });
    w.state.allowed = ['OM'];
    w.set('2026-12-14T04:00:00Z');
    await w.service.run();
    expect(w.sent).toEqual([]);
    expect(w.store.rows[0]).toMatchObject({ status: 'BLOCKED', reason: SMS_WORDS.countryBlocked('971'), attempts: 0 });
  });

  it('a test SMS to a number whose country isn’t allowed: no gateway call, logged, answered as blocked', async () => {
    const w = world({ on: false });
    const r = await w.service.sendTest(UAE);
    expect(r).toMatchObject({ ok: false, blocked: true, reason: SMS_WORDS.countryBlocked('971') });
    expect(w.sent).toEqual([]);
    expect(w.store.rows[0]).toMatchObject({ kind: 'TEST', status: 'BLOCKED', reason: SMS_WORDS.countryBlocked('971') });
    expect(await w.service.sendTest('+96891234567')).toMatchObject({ ok: true, blocked: false });
  });
});
