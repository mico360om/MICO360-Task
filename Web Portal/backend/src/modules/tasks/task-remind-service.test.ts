import { describe, expect, it } from 'vitest';
import { createTaskRemindService, type RemindPerson, type RemindTaskFacts, type TaskRemindDeps } from './task-remind-service';
import { DOUBLE_CLICK_MS, REMIND_CODES, REMIND_WORDS, REMINDER_SENT, TASK_REMINDER_MANUAL } from './task-remind';
import type { RemindSmsResult } from '../sms/sms-service';
import { HttpError } from '../../lib/http-errors';
import { dueDayWords } from '../sms/sms-text';

/**
 * Send reminder (owner, 20 Dec 2026): the service — who may send, who is reminded, what each person got, and what is
 * recorded. Every outside piece is a fake here; the routes and the database are tested beside (task-remind-routes,
 * tests/integration/task-remind.test.ts) and the whole thing end to end in e2e/remind-e2e.mjs.
 */

const T0 = new Date('2026-12-20T17:00:00Z');

function world(over: Partial<{ emailOn: boolean; smsOn: boolean; smsResults: Record<string, RemindSmsResult>; emailThrows: string[]; suppressed: string[]; queued: string[]; recent: { channels: string[] }[] }> = {}) {
  let clock = T0.getTime();
  const task: RemindTaskFacts = {
    id: 't1',
    key: 'ACME-12',
    title: 'Pour the slab',
    projectId: 'p1',
    projectName: 'Contoso Tower',
    dueDate: new Date('2026-12-22T00:00:00Z'),
    createdById: 'creator',
    assigneeIds: ['omar', 'hana', 'nophone', 'gone', 'abroad', 'sara'],
    watcherIds: ['watcher'],
    deleted: false,
    merged: false,
    archived: false,
    projectArchived: false,
  };
  const people = new Map<string, RemindPerson>([
    ['sara', { id: 'sara', name: 'Sara Ali', email: 'sara@contoso.test', phone: '+96890000001', active: true, avatarUrl: null }],
    ['omar', { id: 'omar', name: 'Omar Said', email: 'omar@contoso.test', phone: '+96890000002', active: true, avatarUrl: null }],
    ['hana', { id: 'hana', name: 'Hana Noor', email: null, phone: '+96890000003', active: true, avatarUrl: '/uploads/h.png' }],
    ['nophone', { id: 'nophone', name: 'Nadia Fabrikam', email: 'nadia@fabrikam.test', phone: null, active: true, avatarUrl: null }],
    ['gone', { id: 'gone', name: 'Old Account', email: 'old@contoso.test', phone: '+96890000004', active: false, avatarUrl: null }],
    ['abroad', { id: 'abroad', name: 'Ali Northwind', email: 'ali@northwind.test', phone: '+971501234567', active: true, avatarUrl: null }],
    ['creator', { id: 'creator', name: 'Cara Creator', email: 'cara@contoso.test', phone: null, active: true, avatarUrl: null }],
  ]);
  const log = {
    emails: [] as { to: string; params: Record<string, unknown>; taskId: string }[],
    sms: [] as { userId: string; phone: string; text: string }[],
    notices: [] as { userId: string; type: string; title: string; body: string | null }[],
    activity: [] as { action: string; userId: string; meta?: Record<string, unknown> }[],
  };
  const state = { emailOn: over.emailOn ?? true, smsOn: over.smsOn ?? true, canView: new Set(['sara', 'omar', 'creator', 'watcher', 'pm', 'admin', 'stranger-who-sees', 'client']), runs: new Set(['pm']), recent: over.recent ?? [] };
  const deps: TaskRemindDeps = {
    task: async (id) => (id === 't1' ? task : null),
    canView: async (v) => state.canView.has(v.id),
    runsProject: async (v) => state.runs.has(v.id),
    people: async (ids) => new Map(ids.filter((i) => people.has(i)).map((i) => [i, people.get(i)!])),
    email: {
      isConfigured: () => state.emailOn,
      async send(to, params, taskId) {
        if (over.emailThrows?.includes(to)) throw new Error('provider down');
        log.emails.push({ to, params: params as unknown as Record<string, unknown>, taskId });
        if (over.suppressed?.includes(to)) return 'suppressed';
        return over.queued?.includes(to) ? 'queued' : 'sent';
      },
    },
    sms: {
      isOn: async () => state.smsOn,
      allowedCountries: async () => ['OM'],
      async send(input) {
        log.sms.push({ userId: input.userId, phone: input.phone, text: input.text });
        return over.smsResults?.[input.userId] ?? (input.phone.startsWith('+971') ? { status: 'blocked', reason: 'Not sent: country not allowed (+971)' } : { status: 'sent', reason: null });
      },
    },
    langOf: async (id) => (id === 'hana' ? 'ar' : 'en'),
    timeZone: async () => 'Asia/Muscat',
    notify: async (n) => {
      log.notices.push({ userId: n.userId, type: n.type, title: n.title, body: n.body ?? null });
    },
    recordActivity: async (e) => {
      log.activity.push({ action: e.action, userId: e.userId, meta: e.meta });
    },
    recentlySent: async () => state.recent.map((r) => ({ meta: r })),
    appUrl: 'https://task.example.com/',
    now: () => new Date(clock),
  };
  return { service: createTaskRemindService(deps), log, state, task, people, tick: (ms: number) => (clock += ms) };
}

const sara = { id: 'sara', roles: ['EMPLOYEE'] };
const body = (b: Record<string, unknown>) => ({ channels: ['email', 'sms'], userIds: ['omar'], ...b });

async function refused(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('the bell notice', () => {
  it('its due day is in the recipient’s language (as the email and SMS)', async () => {
    const w = world();
    await w.service.send(sara, 't1', body({ channels: ['email'], userIds: ['hana', 'omar'] }));
    const hana = w.log.notices.find((n) => n.userId === 'hana')!;
    const omar = w.log.notices.find((n) => n.userId === 'omar')!;
    expect(hana.body).toContain(dueDayWords('2026-12-22', T0, 'Asia/Muscat', 'ar'));
    expect(hana.body).not.toContain(dueDayWords('2026-12-22', T0, 'Asia/Muscat', 'en'));
    expect(omar.body).toContain(dueDayWords('2026-12-22', T0, 'Asia/Muscat', 'en'));
  });
});

describe('who may send a reminder', () => {
  it('anyone on the task: creator, assignee, watcher, whoever runs the project (project or company Manager), admin', async () => {
    const w = world();
    for (const v of [sara, { id: 'creator', roles: ['EMPLOYEE'] }, { id: 'watcher', roles: ['EMPLOYEE'] }, { id: 'pm', roles: ['EMPLOYEE'] }, { id: 'admin', roles: ['ADMIN'] }]) {
      w.state.canView.add(v.id);
      const o = await w.service.options(v, 't1');
      expect(o.canSend, v.id).toBe(true);
    }
  });

  it('not someone who only sees it, nor a client, nor someone who can’t see it (404)', async () => {
    const w = world();
    expect((await w.service.options({ id: 'stranger-who-sees', roles: ['EMPLOYEE'] }, 't1')).reason).toBe(REMIND_WORDS.notOnTask);
    expect((await refused(w.service.send({ id: 'stranger-who-sees', roles: ['EMPLOYEE'] }, 't1', body({})))).status).toBe(403);
    expect((await refused(w.service.send({ id: 'client', roles: ['CLIENT'] }, 't1', body({})))).status).toBe(403);
    expect((await refused(w.service.send({ id: 'nobody', roles: ['EMPLOYEE'] }, 't1', body({})))).status).toBe(404);
    expect((await refused(w.service.options({ id: 'nobody', roles: ['ADMIN'] }, 'missing'))).status).toBe(404);
    expect(w.log.emails).toHaveLength(0);
  });

  it('a task in the Recycle Bin, merged, archived or in an archived project is refused', async () => {
    for (const [k, code] of [['deleted', 404], ['merged', 409], ['archived', 409], ['projectArchived', 409]] as const) {
      const w = world();
      (w.task as unknown as Record<string, boolean>)[k] = true;
      expect((await refused(w.service.send(sara, 't1', body({})))).status, k).toBe(code);
    }
  });
});

describe('what the dialog is offered', () => {
  it('the assignees but never the sender, each with what they can get; a channel that isn’t set up is unavailable with why', async () => {
    const w = world({ smsOn: false });
    const o = await w.service.options(sara, 't1');
    expect(o.recipients.map((r) => r.id)).toEqual(['omar', 'hana', 'nophone', 'gone', 'abroad']);
    expect(o.recipients.find((r) => r.id === 'hana')).toMatchObject({ hasEmail: false, hasPhone: true, active: true, avatarUrl: '/uploads/h.png' });
    expect(o.recipients.find((r) => r.id === 'nophone')).toMatchObject({ hasEmail: true, hasPhone: false });
    expect(o.recipients.find((r) => r.id === 'abroad')).toMatchObject({ hasPhone: true, phoneAllowed: false });
    expect(o.recipients.find((r) => r.id === 'gone')).toMatchObject({ active: false });
    expect(o.channels).toEqual({ email: { available: true, reason: null }, sms: { available: false, reason: REMIND_WORDS.smsOff } });
    expect(o.noteMax).toBe(300);
  });

  it('email not set up: unavailable, and sending by email is refused (400)', async () => {
    const w = world({ emailOn: false });
    expect((await w.service.options(sara, 't1')).channels.email).toEqual({ available: false, reason: REMIND_WORDS.emailOff });
    expect((await refused(w.service.send(sara, 't1', body({ channels: ['email'] })))).message).toBe(REMIND_WORDS.emailOff);
  });
});

describe('sending', () => {
  it('each person gets what they can — results per person; the bell, one activity line', async () => {
    const w = world({ smsResults: { omar: { status: 'retrying', reason: 'Will try again: busy' } } });
    const r = await w.service.send(sara, 't1', body({ userIds: ['omar', 'hana', 'nophone', 'gone', 'abroad'], note: '  Please send the photos.  ' }));
    const by = Object.fromEntries(r.results.map((x) => [x.userId, x]));
    expect(by.omar).toMatchObject({ name: 'Omar Said', email: { status: 'sent' }, sms: { status: 'retrying', text: REMIND_WORDS.smsRetry } });
    expect(by.hana).toMatchObject({ email: { status: 'noEmail', text: REMIND_WORDS.noEmail }, sms: { status: 'sent' } });
    expect(by.nophone).toMatchObject({ email: { status: 'sent' }, sms: { status: 'noPhone', text: REMIND_WORDS.noPhone } });
    expect(by.gone).toMatchObject({ email: { status: 'inactive' }, sms: { status: 'inactive' } });
    expect(by.abroad).toMatchObject({ email: { status: 'sent' }, sms: { status: 'country', text: REMIND_WORDS.countryBlocked } });
    // The email: the sender, the task, its due date and the note, with the task's link.
    expect(w.log.emails.find((e) => e.to === 'omar@contoso.test')).toMatchObject({ taskId: 't1', params: { senderName: 'Sara Ali', taskTitle: 'Pour the slab', taskKey: 'ACME-12', projectName: 'Contoso Tower', note: 'Please send the photos.', link: 'https://task.example.com/tasks/t1' } });
    // The SMS: in the person's language (Hana reads Arabic).
    expect(w.log.sms.find((s) => s.userId === 'omar')!.text).toBe('MICO360 reminder from Sara Ali: #ACME-12 Pour the slab - due 22 Dec. Please send the photos. https://task.example.com/tasks/t1');
    expect(w.log.sms.find((s) => s.userId === 'hana')!.text).toMatch(/[؀-ۿ]/);
    expect(w.log.sms.map((s) => s.userId)).not.toContain('nophone');
    expect(w.log.sms.map((s) => s.userId)).not.toContain('gone');
    // The bell: every active recipient.
    expect(w.log.notices.map((n) => n.userId).sort()).toEqual(['abroad', 'hana', 'nophone', 'omar']);
    expect(w.log.notices[0]).toMatchObject({ type: TASK_REMINDER_MANUAL, title: 'Reminder from Sara Ali: ACME-12 Pour the slab', body: 'Due 22 Dec. Note: Please send the photos.' });
    // One activity line.
    expect(w.log.activity).toEqual([{ action: REMINDER_SENT, userId: 'sara', meta: { channels: ['email', 'sms'], recipients: ['Omar Said', 'Hana Noor', 'Nadia Fabrikam', 'Old Account', 'Ali Northwind'], recipientIds: ['omar', 'hana', 'nophone', 'gone', 'abroad'], reached: 4, note: 'Please send the photos.' } }]);
  });

  it('email only: no SMS at all, and the result has no SMS part', async () => {
    const w = world();
    const r = await w.service.send(sara, 't1', body({ channels: ['email'] }));
    expect(r.results[0]).toEqual({ userId: 'omar', name: 'Omar Said', email: { status: 'sent', text: 'Sent' } });
    expect(w.log.sms).toHaveLength(0);
  });

  it('a failed email is "failed"; one queued for the retry is "will retry"; a blocked address is said so', async () => {
    const w = world({ emailThrows: ['omar@contoso.test'], queued: ['nadia@fabrikam.test'], suppressed: ['ali@northwind.test'] });
    const r = await w.service.send(sara, 't1', body({ channels: ['email'], userIds: ['omar', 'nophone', 'abroad'] }));
    expect(r.results.map((x) => x.email!.status)).toEqual(['failed', 'queued', 'blocked']);
    expect(r.results[1]!.email!.text).toBe(REMIND_WORDS.emailQueued);
  });

  it('SMS limit reached is said per person', async () => {
    const w = world({ smsResults: { omar: { status: 'limit', reason: 'Not sent: one SMS per task per person per hour.' } } });
    const r = await w.service.send(sara, 't1', body({ channels: ['sms'] }));
    expect(r.results[0]!.sms).toEqual({ status: 'limit', text: REMIND_WORDS.smsLimit });
  });

  it('never the sender, never someone not assigned (400), at least one channel', async () => {
    const w = world();
    expect((await refused(w.service.send(sara, 't1', body({ userIds: ['sara'] })))).message).toBe(REMIND_WORDS.self);
    expect((await refused(w.service.send(sara, 't1', body({ userIds: ['creator'] })))).message).toBe(REMIND_WORDS.notAssignee);
    expect((await refused(w.service.send(sara, 't1', body({ channels: [] })))).status).toBe(400);
    expect((await refused(w.service.send(sara, 't1', body({ note: 'x'.repeat(301) })))).status).toBe(400);
    expect(w.log.emails).toHaveLength(0);
  });

  it('SMS chosen while SMS is off is refused (400)', async () => {
    const w = world({ smsOn: false });
    expect((await refused(w.service.send(sara, 't1', body({ channels: ['sms'] })))).message).toBe(REMIND_WORDS.smsOff);
  });
});

describe('a double click (same sender, task and channels within 10 seconds) answers 409', () => {
  it('in memory: the second of two at once, and one 5 s later; 10 s later it goes; other channels go at once', async () => {
    const w = world();
    const [a, b] = await Promise.allSettled([w.service.send(sara, 't1', body({})), w.service.send(sara, 't1', body({}))]);
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected']);
    const err = (a.status === 'rejected' ? a.reason : (b as PromiseRejectedResult).reason) as HttpError;
    expect(err.status).toBe(409);
    expect(err.code).toBe(REMIND_CODES.justSent);
    w.tick(5_000);
    expect((await refused(w.service.send(sara, 't1', body({ channels: ['sms', 'email'] })))).status).toBe(409);
    await w.service.send(sara, 't1', body({ channels: ['email'] }));
    w.tick(DOUBLE_CLICK_MS);
    await w.service.send(sara, 't1', body({}));
    expect(w.log.activity).toHaveLength(3);
  });

  it('a refused request doesn’t count (fix it and send at once)', async () => {
    const w = world();
    await refused(w.service.send(sara, 't1', body({ userIds: ['creator'] })));
    await w.service.send(sara, 't1', body({}));
    expect(w.log.activity).toHaveLength(1);
  });

  it('within the 10 s, a request that is refused anyway says why (not "just sent")', async () => {
    const w = world();
    await w.service.send(sara, 't1', body({}));
    const err = await refused(w.service.send(sara, 't1', body({ userIds: ['creator'] })));
    expect(err.status).toBe(400);
    expect((await refused(w.service.send(sara, 't1', body({})))).status).toBe(409);
  });

  it('one sent by another server within 10 s (its activity line) counts too', async () => {
    const w = world({ recent: [{ channels: ['sms', 'email'] }] });
    expect((await refused(w.service.send(sara, 't1', body({})))).status).toBe(409);
    await w.service.send(sara, 't1', body({ channels: ['email'] }));
  });
});
