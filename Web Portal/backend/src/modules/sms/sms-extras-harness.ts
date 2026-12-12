import type { NotificationPolicy } from '../notify-policy/policy';
import type { PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { GatewayClient, SendResult } from './gateway-client';
import { createMemorySmsStore } from './memory-sms-store';
import { DEFAULT_SMS_REMINDERS } from './sms-config';
import { DEFAULT_SMS_KIND_SETTINGS, type SmsExtraSource, type SmsKindSettings } from './sms-kinds';
import { createSmsService, type SmsPersonFacts, type SmsTaskFacts } from './sms-service';

/**
 * More SMS (12 Dec 2026): a small world for the new kinds' unit tests — the memory outbox, a fake gateway, people and the
 * kinds' sources (each test gives its own). Not a test file itself (vitest only runs *.test.ts).
 */
export const TZ = 'Asia/Muscat';
export const MIN = 60_000;

export function extrasWorld(opts: { sources?: (w: { now: () => Date }) => SmsExtraSource[]; kinds?: Partial<SmsKindSettings>; prefs?: PersonDeliveryPrefs; sendResults?: SendResult[]; on?: boolean; start?: string; allowed?: string[]; tasks?: Map<string, SmsTaskFacts>; backup?: { usable: boolean; mainOffline: boolean } } = {}) {
  let clock = new Date(opts.start ?? '2026-12-13T06:00:00Z'); // Sunday 10:00 Muscat (a working day)
  const now = () => clock;
  const store = createMemorySmsStore(now);
  const sent: { id: string; phone: string; text: string; server: string }[] = [];
  const results = [...(opts.sendResults ?? [])];
  const gateway: GatewayClient = {
    async health() {
      return { ok: true, online: true, lastSeen: null, reason: null };
    },
    async send(cfg, msg) {
      sent.push({ id: msg.id, phone: msg.phone, text: msg.text, server: cfg.serverUrl });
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
    allowed: opts.allowed ?? ['OM'],
    kinds: { ...DEFAULT_SMS_KIND_SETTINGS, ...(opts.kinds ?? {}) } as SmsKindSettings,
    prefs: opts.prefs ?? ({ muted: [] } as PersonDeliveryPrefs),
    tasks: opts.tasks ?? new Map<string, SmsTaskFacts>(),
    mainOffline: opts.backup?.mainOffline ?? false,
    people: new Map<string, SmsPersonFacts>([
      ['u1', { active: true, smsUrgent: true, phone: '+96891234567' }],
      ['u2', { active: true, smsUrgent: true, phone: '+96871234567' }],
      ['boss', { active: true, smsUrgent: true, phone: '+96899998888', admin: true }],
      ['uae', { active: true, smsUrgent: true, phone: '+971501234567' }],
    ]),
  };
  const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
  const logs: string[] = [];
  const service = createSmsService({
    store,
    gateway,
    timeZone: TZ,
    appUrl: 'https://task.example.com/',
    now,
    extras: opts.sources ? opts.sources({ now }) : [],
    ...(opts.backup
      ? {
          backup: {
            gatewayConfig: async () => ({ serverUrl: 'https://backup', username: 'b', password: 'p' }),
            usable: async () => opts.backup!.usable,
            mainOffline: async () => state.mainOffline,
          },
        }
      : {}),
    config: {
      isOn: async () => state.on,
      gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }),
      reminders: async () => DEFAULT_SMS_REMINDERS,
      allowedCountries: async () => [...state.allowed],
      kinds: async () => ({ ...state.kinds }),
    },
    person: async (_u, at) => ({ prefs: state.prefs, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
    facts: {
      async stampSuperUrgent() {},
      async superUrgentTasks() {
        return [];
      },
      async tasks(ids) {
        return new Map(ids.filter((i) => state.tasks.has(i)).map((i) => [i, { ...state.tasks.get(i)! }]));
      },
      async people(ids) {
        return new Map(ids.filter((i) => state.people.has(i)).map((i) => [i, { ...state.people.get(i)! }]));
      },
    },
    logger: { info: (m) => void logs.push(m), warn: (m) => void logs.push(m) },
  });
  return {
    store,
    sent,
    service,
    state,
    logs,
    at: () => clock,
    tick(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
    set(iso: string) {
      clock = new Date(iso);
    },
  };
}
