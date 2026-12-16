import { describe, expect, it } from 'vitest';
import type { NotificationPolicy } from '../notify-policy/policy';
import type { PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient } from '../sms/gateway-client';
import { createMemorySmsStore } from '../sms/memory-sms-store';
import { DEFAULT_SMS_REMINDERS } from '../sms/sms-config';
import { deadlineOf, type PlanTask } from '../sms/sms-plan';
import { createSmsService, SMS_WORDS, type SmsPersonFacts, type SmsTaskFacts, type UrgentChannel } from '../sms/sms-service';
import { createSmsSignIn } from '../sms/sms-signin';
import type { SmsKind } from '../sms/sms-text';
import { WA_WORDS } from './whatsapp-client';
import { WA_SEND_WORDS, type WaAttempt, type WhatsAppSender } from './whatsapp-sender';

const TZ = 'Asia/Muscat';

/** One Super Urgent task, one person (u1), a fake SMS gateway and a fake WhatsApp sender. */
function world(o: { channel?: UrgentChannel; fallback?: boolean; smsOn?: boolean; waOn?: boolean; waResults?: WaAttempt[]; waKinds?: SmsKind[]; prefs?: PersonDeliveryPrefs } = {}) {
  let clock = new Date('2026-12-13T06:00:00Z'); // Sunday 10:00 Muscat
  const now = () => clock;
  const store = createMemorySmsStore(now);
  const sms: { id: string; phone: string; text: string }[] = [];
  const wa: { kind: SmsKind; phone: string; text: string }[] = [];
  const state = { smsOn: o.smsOn ?? true, waOn: o.waOn ?? true, prefs: o.prefs ?? ({ muted: [] } as PersonDeliveryPrefs) };
  const results = [...(o.waResults ?? [])];
  let n = 0;
  const person: SmsPersonFacts = { active: true, smsUrgent: true, phone: '+96891234567', channel: o.channel ?? 'WHATSAPP', waFallback: o.fallback ?? true };
  const gateway: GatewayClient = {
    async health() {
      return { ok: true, online: true, lastSeen: null, reason: null };
    },
    async send(_cfg, msg) {
      sms.push({ id: msg.id, phone: msg.phone, text: msg.text });
      return { ok: true, state: 'Pending' };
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
  const whatsapp: WhatsAppSender = {
    isOn: async () => state.waOn,
    kindOn: async (k) => state.waOn && (o.waKinds ?? ['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE']).includes(k),
    async sendAlert(kind, phone, text) {
      if (!(await whatsapp.kindOn(kind))) return { ok: false, reason: WA_SEND_WORDS.unavailable, recipient: false, code: null, unavailable: true };
      wa.push({ kind, phone, text });
      return results.shift() ?? { ok: true, id: `wamid.${++n}` };
    },
    async sendTest() {
      return { ok: true, id: 'wamid.test' };
    },
    async sendCode() {
      return results.shift() ?? { ok: true, id: 'wamid.code' };
    },
  };
  const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
  const task: SmsTaskFacts = { key: 'PMP-482', title: 'Pump check', deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: true, dueDay: '2026-12-15', deadline: deadlineOf('2026-12-15', '17:00', TZ), assigneeIds: ['u1'] };
  const service = createSmsService({
    store,
    gateway,
    whatsapp,
    timeZone: TZ,
    appUrl: 'https://task.example.com',
    now,
    config: { isOn: async () => state.smsOn, gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }), reminders: async () => DEFAULT_SMS_REMINDERS, allowedCountries: async () => ['OM'] },
    person: async (_u, at) => ({ prefs: state.prefs, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
    facts: {
      async stampSuperUrgent() {},
      async superUrgentTasks(): Promise<PlanTask[]> {
        return [{ id: 't1', dueDay: task.dueDay, deadline: task.deadline, superUrgentAt: new Date('2026-12-13T05:59:00Z'), superUrgentById: 'boss', assignees: [{ userId: 'u1', assignedAt: new Date('2026-12-01T06:00:00Z'), assignedById: 'boss' }] }];
      },
      async tasks(ids) {
        return new Map(ids.filter((i) => i === 't1').map((i) => [i, { ...task }]));
      },
      async people(ids) {
        return new Map(ids.filter((i) => i === 'u1').map((i) => [i, { ...person }]));
      },
    },
  });
  return { store, sms, wa, service, state, set: (iso: string) => (clock = new Date(iso)) };
}

const ALERT = 'MICO360 SUPER URGENT: #PMP-482 Pump check - due 15 Dec. https://task.example.com/tasks/t1';

describe('WhatsApp alerts through the outbox', () => {
  it('SMS chosen: by SMS as before, nothing by WhatsApp', async () => {
    const w = world({ channel: 'SMS' });
    await w.service.run();
    expect(w.sms).toHaveLength(1);
    expect(w.wa).toHaveLength(0);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', channel: 'SMS' });
  });

  it('WhatsApp chosen: by WhatsApp only; Meta’s id is kept; never polled; no duplicate on the next run', async () => {
    const w = world();
    await w.service.run();
    await w.service.run();
    expect(w.wa).toEqual([{ kind: 'BECAME', phone: '+96891234567', text: ALERT }]);
    expect(w.sms).toHaveLength(0);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', channel: 'WHATSAPP', providerMessageId: 'wamid.1', gatewayName: 'WhatsApp', checkAfter: null });
  });

  it('Both: WhatsApp and an SMS (the SMS isn’t held by the one-an-hour rule)', async () => {
    const w = world({ channel: 'BOTH' });
    await w.service.run();
    expect(w.wa).toHaveLength(1);
    expect(w.sms).toHaveLength(1);
    expect(w.store.rows.map((r) => [r.channel, r.status])).toEqual([
      ['WHATSAPP', 'SENT'],
      ['SMS', 'SENT'],
    ]);
    expect(w.store.rows[1]!.dedupeKey).toBe(`wf:${w.store.rows[0]!.id}`);
  });

  it('WhatsApp fails (number not on WhatsApp): an SMS instead, when the person allows it', async () => {
    const w = world({ waResults: [{ ok: false, reason: WA_WORDS.notOnWhatsApp, recipient: true, code: 131026 }] });
    await w.service.run();
    expect(w.sms).toHaveLength(1);
    const [waRow, smsRow] = w.store.rows;
    expect(waRow).toMatchObject({ channel: 'WHATSAPP', status: 'FAILED', reason: SMS_WORDS.waFallback(WA_WORDS.notOnWhatsApp) });
    // The SMS carries the alert: the WhatsApp row is never reported as "not delivered".
    expect(waRow!.notDeliveredAt).not.toBeNull();
    expect(smsRow).toMatchObject({ channel: 'SMS', status: 'SENT' });
  });

  it('WhatsApp fails and the person said no SMS: Failed, nothing else', async () => {
    const w = world({ fallback: false, waResults: [{ ok: false, reason: WA_WORDS.token, recipient: false, code: 190 }] });
    await w.service.run();
    expect(w.sms).toHaveLength(0);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ channel: 'WHATSAPP', status: 'FAILED', reason: SMS_WORDS.waFailed(WA_WORDS.token), notDeliveredAt: null });
  });

  it('WhatsApp can’t take the kind (switched off): the same message goes by SMS', async () => {
    const w = world({ waKinds: [] });
    await w.service.run();
    expect(w.wa).toHaveLength(0);
    expect(w.sms).toHaveLength(1);
    expect(w.store.rows).toHaveLength(1);
    expect(w.store.rows[0]).toMatchObject({ channel: 'SMS', status: 'SENT' });
  });

  it('WhatsApp on and SMS off: WhatsApp people get theirs; an SMS person’s message is cancelled', async () => {
    const w = world({ smsOn: false });
    await w.service.run();
    expect(w.wa).toHaveLength(1);
    const s = world({ smsOn: false, channel: 'SMS' });
    await s.service.run();
    expect(s.sms).toHaveLength(0);
    expect(s.store.rows[0]).toMatchObject({ status: 'CANCELLED', reason: SMS_WORDS.waSmsOff });
  });

  it('automatic rules’ texts (16 Dec 2026): by WhatsApp when the person chose it and WhatsApp takes the kind, even with SMS off', async () => {
    const w = world({ smsOn: false, waKinds: ['RULE'] });
    expect(await w.service.textsOn('RULE')).toBe(true);
    const r = await w.service.queueExtras([{ dedupeKey: 'rt:r1:run-1:u1', kind: 'RULE', userId: 'u1', taskId: 't1', refId: 'rule:r1', refAt: null, dueDay: null, text: 'MICO360: #PMP-482 Pump check needs you https://task.example.com/tasks/t1' }]);
    expect(r.queued).toEqual(['u1']);
    await w.service.run();
    expect(w.wa.filter((m) => m.kind === 'RULE')).toEqual([{ kind: 'RULE', phone: '+96891234567', text: 'MICO360: #PMP-482 Pump check needs you https://task.example.com/tasks/t1' }]);
    expect(w.sms).toHaveLength(0);
    // Neither SMS (off) nor WhatsApp (kind off) takes it: texts are off.
    expect(await world({ smsOn: false, waKinds: [] }).service.textsOn('RULE')).toBe(false);
  });

  it('quiet hours and Pause hold WhatsApp exactly like SMS', async () => {
    const w = world({ prefs: { muted: [], pauseUntil: '2026-12-13T08:00:00.000Z' } });
    await w.service.run();
    expect(w.wa).toHaveLength(0);
    expect(w.store.rows[0]).toMatchObject({ status: 'HELD', reason: SMS_WORDS.heldPaused });
    w.set('2026-12-13T08:00:00Z');
    w.state.prefs = { muted: [] };
    await w.service.run();
    expect(w.wa).toHaveLength(1);
  });

  it('a delivery report: delivered → Delivered; failed later → Failed and an SMS instead (once)', async () => {
    const w = world();
    await w.service.run();
    await w.service.applyWhatsAppStatus([{ id: 'wamid.1', status: 'sent', errorCode: null, error: null }]);
    expect(w.store.rows[0]!.sentAt).not.toBeNull();
    const v = world();
    await v.service.run();
    await v.service.applyWhatsAppStatus([{ id: 'wamid.1', status: 'delivered', errorCode: null, error: null }]);
    expect(v.store.rows[0]).toMatchObject({ status: 'DELIVERED' });
    await w.service.applyWhatsAppStatus([{ id: 'wamid.1', status: 'failed', errorCode: 131026, error: 'Undeliverable' }]);
    await w.service.applyWhatsAppStatus([{ id: 'wamid.1', status: 'failed', errorCode: 131026, error: 'Undeliverable' }]);
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED', reason: SMS_WORDS.waFallback(WA_WORDS.notOnWhatsApp) });
    expect(w.sms).toHaveLength(1);
    expect(await w.service.applyWhatsAppStatus([{ id: 'wamid.unknown', status: 'delivered', errorCode: null, error: null }])).toBe(0);
  });

  it('test messages and sign-in codes are logged as WhatsApp; the code itself is never stored', async () => {
    const w = world();
    expect(await w.service.sendWhatsAppTest('+96891234567')).toMatchObject({ ok: true, blocked: false });
    expect(await w.service.sendWhatsAppTest('+971501234567')).toMatchObject({ ok: false, blocked: true });
    const code = await w.service.sendSignInCodeWhatsApp('u1', '+96891234567', '482913');
    expect(code.ok).toBe(true);
    expect(w.store.rows.map((r) => [r.kind, r.channel, r.status])).toEqual([
      ['TEST', 'WHATSAPP', 'SENT'],
      ['TEST', 'WHATSAPP', 'BLOCKED'],
      ['SIGNIN', 'WHATSAPP', 'SENT'],
    ]);
    expect(JSON.stringify(w.store.rows)).not.toContain('482913');
  });
});

describe('Sign-in code by WhatsApp', () => {
  const signIn = (o: { wa?: boolean; waOk?: boolean; sms?: boolean; codeBy?: 'EMAIL' | 'SMS' | 'WHATSAPP' }) => {
    const sent: string[] = [];
    let choice = o.codeBy ?? 'WHATSAPP';
    const s = createSmsSignIn({
      isOn: async () => o.sms ?? true,
      kinds: async () => ({ meeting: false, signIn: true, approval: false, urgentOverdue: false, system: false, rule: false, approvalHours: 24 }),
      anyPhoneOnline: async () => true,
      person: async () => ({ phone: '+96891234567', codeBy: choice }),
      saveChoice: async (_u, by) => void (choice = by),
      send: async () => (sent.push('sms'), { ok: true, blocked: false }),
      whatsapp: { available: async () => o.wa ?? true, send: async () => (sent.push('wa'), { ok: o.waOk ?? true, blocked: false }) },
    });
    return { s, sent };
  };

  it('offers WhatsApp only while it can take codes; saves the choice', async () => {
    expect(await signIn({}).s.offer('u1')).toMatchObject({ whatsappShown: true, whatsappAllowed: true, choice: 'WHATSAPP' });
    expect((await signIn({ wa: false }).s.offer('u1')).whatsappShown).toBe(false);
    await expect(signIn({ wa: false, codeBy: 'EMAIL' }).s.choose('u1', 'WHATSAPP')).rejects.toThrow();
    expect((await signIn({ codeBy: 'EMAIL' }).s.choose('u1', 'WHATSAPP')).choice).toBe('WHATSAPP');
  });

  it('sends by WhatsApp; if that fails, by SMS; if SMS can’t, by email', async () => {
    const a = signIn({});
    expect(await a.s.deliver('u1', '123456', 10)).toEqual({ by: 'sms', to: '+968 ••••4567 on WhatsApp' });
    expect(a.sent).toEqual(['wa']);
    const b = signIn({ waOk: false });
    expect((await b.s.deliver('u1', '123456', 10)).by).toBe('sms');
    expect(b.sent).toEqual(['wa', 'sms']);
    const c = signIn({ waOk: false, sms: false });
    expect(await c.s.deliver('u1', '123456', 10)).toEqual({ by: 'email', fallback: true });
  });
});
