import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuditService } from '../audit/audit-service';
import type { AuthGuard } from '../auth/auth-guard';
import { ConflictError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { zonedInstant } from '../../lib/working-days';
import { formatDay, formatDateTime, wallClock } from '../../lib/export-format';
import { XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import type { GatewayClient } from './gateway-client';
import { countryNames, DEFAULT_SMS_DIAL, maskPhone, normalizePhone, phoneAllowed } from './phone';
import type { SmsConfig } from './sms-config';
import type { SmsGateways } from './sms-gateways';
import type { SmsHealth } from './sms-health';
import type { SmsService } from './sms-service';
import type { SmsLogFilter, SmsRow, SmsStatus, SmsStore } from './sms-store';
import { smsKindWords, smsLogXlsx, smsStatusWords } from './sms-log-export';
import { requestLang, words, type Lang } from '../../lib/export-i18n';
import { monthRange, summarizeUsage, usageCounts } from './sms-usage';
import { shiftDay, zonedDay } from '../../lib/working-days';
import { testSmsText, type SmsKind } from './sms-text';
import { saidLang } from '../../lib/request-lang';
import { verifyWebhookSignature } from './webhook-signature';
import { DEFAULT_PERSON_KINDS, type PersonKindSwitches } from './sms-kinds';


/** A person's own SMS details: the mobile number (E.164) and the "SMS for Super Urgent tasks" switch. */
export interface SmsPersonSettings {
  smsPhone: string | null;
  smsUrgent: boolean;
  /** More SMS (12 Dec 2026): the person's own switch per new kind (left out when saving: unchanged). */
  kinds?: PersonKindSwitches;
  /** WhatsApp (15 Dec 2026): how urgent alerts come while WhatsApp is on (left out when saving: unchanged). */
  urgentChannel?: 'SMS' | 'WHATSAPP' | 'BOTH';
  /** With WHATSAPP: send an SMS when WhatsApp fails. */
  whatsappFallback?: boolean;
}

export interface SmsPeoplePort {
  get(userId: string): Promise<SmsPersonSettings | null>;
  set(userId: string, value: SmsPersonSettings): Promise<void>;
  /** Complete your profile (21 Dec 2026): the number alone — no switch or channel is read or written. */
  setPhone?(userId: string, e164: string): Promise<void>;
}

/** Names for the SMS log: people, tasks, and the tasks matching what was typed in its Task filter. */
export interface SmsLookupPort {
  userNames(ids: string[]): Promise<Map<string, string>>;
  taskRefs(ids: string[]): Promise<Map<string, { key: string; title: string }>>;
  findTasks(text: string): Promise<string[]>;
  /** Each task's project (SMS usage by project). */
  taskProjects(ids: string[]): Promise<Map<string, { id: string; name: string }>>;
}

export interface SmsRouteDeps {
  guard: AuthGuard;
  config: SmsConfig;
  service: Pick<SmsService, 'sendTest' | 'applyWebhook'>;
  /** Several gateways (owner, 12 Dec 2026): System Settings → SMS → Gateways. `config` is then the Default's. */
  gateways?: SmsGateways;
  gateway: Pick<GatewayClient, 'listWebhooks' | 'registerWebhook'>;
  store: Pick<SmsStore, 'list' | 'usageRows'>;
  people: SmsPeoplePort;
  lookup: SmsLookupPort;
  timeZone: string;
  audit?: AuditService;
  /** Wake the sweep (SMS switched on, a person's number changed). */
  kick?: () => void;
  now?: () => Date;
  /** Test SMS per administrator per minute (default 5). */
  testsPerMinute?: number;
  /** Is the gateway phone online? (12 Dec 2026) */
  health?: Pick<SmsHealth, 'view' | 'check'>;
  /** WhatsApp (15 Dec 2026): WhatsApp is on — people may then choose it for their urgent alerts. */
  whatsappOn?: () => Promise<boolean>;
  /** Automatic rules (16 Dec 2026): texts from rules go out (SMS or WhatsApp takes them); left out: the SMS switch. */
  ruleTextsOn?: () => Promise<boolean>;
}

export const SMS_ROUTE_WORDS = {
  urgentNeedsPhone: 'Add a mobile number first to get SMS for Super Urgent tasks.',
  tooManyTests: 'Too many test messages. Please wait a minute and try again.',
  tooManyChecks: 'Too many checks. Please wait a minute and try again.',
  webhookBad: 'The delivery report’s signature doesn’t match.',
  webhookOld: 'The delivery report is too old.',
  webhookMissing: 'The delivery report isn’t signed.',
  gatewayNotSaved: 'Save the gateway details first.',
  testCountry: 'This number’s country isn’t allowed for SMS. Add it in Allowed countries first.',
  /** A saved number whose country isn't allowed (owner: still saved, with this note). */
  countryNote: (names: string) => `SMS is only sent to numbers in: ${names}. Ask an administrator to add your country.`,
  /** The same, to an administrator editing someone (Edit user). */
  adminCountryNote: (names: string) => `SMS is only sent to numbers in: ${names}. To text this person, add their country in System Settings → SMS → Allowed countries.`,
  /** An administrator's own number (12 Dec 2026): they can add the country themselves. */
  adminSelfCountryNote: (names: string) => `SMS is only sent to numbers in: ${names}. To get SMS on your number, add its country in System Settings → SMS → Allowed countries.`,
  testOwn: (masked: string) => `Test sent to your own number (${masked}). Check your phone.`,
  testAccepted: (masked: string) => `The gateway accepted the test to ${masked}. Check the phone.`,
} as const;

/** Delivery reports the gateway posts here (owner: Sent, Delivered and Failed are registered). */
export const SMS_WEBHOOK_EVENTS = ['sms:sent', 'sms:delivered', 'sms:failed'] as const;
export const SMS_LOG_PAGE = 50;
/** Export to Excel: rows read a thousand at a time, at most this many in one file (newest first). */
export const SMS_EXPORT_MAX = 50_000;
const EXPORT_CHUNK = 1000;
const STATUSES: SmsStatus[] = ['WAITING', 'HELD', 'SENDING', 'SENT', 'DELIVERED', 'FAILED', 'CANCELLED', 'BLOCKED'];
const KINDS: SmsKind[] = ['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE', 'TEST', 'MEETING', 'SIGNIN', 'APPROVAL', 'URGENT_OVERDUE', 'SYSTEM', 'RULE', 'REMIND'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const detailsBody = z
  .object({
    serverUrl: z.string().max(300),
    username: z.string().max(200),
    password: z.string().max(200).optional(),
    signingKey: z.string().max(200).nullable().optional(),
  })
  .strict();
const personBody = z.object({ smsPhone: z.string().max(40).nullable(), smsUrgent: z.boolean(), dial: z.string().regex(/^\d{1,4}$/).optional() }).strict();
/** The person's own page also saves their switch per new kind (system alerts: administrators only). */
const kindsBody = z.object({ smsMeeting: z.boolean(), smsApproval: z.boolean(), smsUrgentOverdue: z.boolean(), smsSystem: z.boolean().optional(), smsRule: z.boolean().optional() }).strict();
const meBody = personBody.extend({ kinds: kindsBody.optional(), urgentChannel: z.enum(['SMS', 'WHATSAPP', 'BOTH']).optional(), whatsappFallback: z.boolean().optional() }).strict();

const phoneBody = z.object({ phone: z.string().max(40), dial: z.string().regex(/^\d{1,4}$/).optional() }).strict();

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** A person's number from the form: empty clears it; otherwise checked and kept as E.164. */
function cleanPerson(body: z.infer<typeof personBody>): SmsPersonSettings {
  const raw = body.smsPhone?.trim() ?? '';
  let smsPhone: string | null = null;
  if (raw) {
    // 12 Dec 2026: the country must be said — picked in the form (dial) or typed with + and its code.
    const r = normalizePhone(raw, body.dial ?? null);
    if (!r.ok) throw new ValidationError(r.reason);
    smsPhone = r.e164;
  }
  if (body.smsUrgent && !smsPhone) throw new ValidationError(SMS_ROUTE_WORDS.urgentNeedsPhone);
  return { smsPhone, smsUrgent: body.smsUrgent };
}

/** The person's settings as shown, with a note when SMS can't go to their number's country (null: it can, or no number). */
function personView(p: SmsPersonSettings | null, allowed: readonly string[], reader: 'self' | 'admin' | 'admin-self', whatsappAvailable = false) {
  const smsPhone = p?.smsPhone ?? null;
  const note = reader === 'admin' ? SMS_ROUTE_WORDS.adminCountryNote : reader === 'admin-self' ? SMS_ROUTE_WORDS.adminSelfCountryNote : SMS_ROUTE_WORDS.countryNote;
  return { smsPhone, smsUrgent: p?.smsUrgent ?? false, countryNote: smsPhone && !phoneAllowed(smsPhone, allowed) ? note(countryNames(allowed)) : null, kinds: { ...DEFAULT_PERSON_KINDS, ...(p?.kinds ?? {}) }, urgentChannel: p?.urgentChannel ?? 'SMS', whatsappFallback: p?.whatsappFallback ?? true, whatsappAvailable };
}

export async function registerSmsRoutes(api: FastifyInstance, deps: SmsRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };
  const own = { preHandler: deps.guard.authenticate };
  const now = deps.now ?? (() => new Date());
  /** Test SMS (and "Check now") times per administrator, the last minute. */
  const testTimes = new Map<string, number[]>();
  const checkTimes = new Map<string, number[]>();
  /** Per signed-in administrator (the rate-limit plugin runs before sign-in is read, so it would count per address). */
  const limit = (times: Map<string, number[]>, userId: string, message: string = SMS_ROUTE_WORDS.tooManyTests) => {
    const t = now().getTime();
    const recent = (times.get(userId) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= (deps.testsPerMinute ?? 5)) throw new HttpError(message, 'RATE_LIMITED', 429);
    times.set(userId, [...recent, t]);
  };
  const waOn = async () => (deps.whatsappOn ? deps.whatsappOn() : false);
  const record = (req: FastifyRequest, action: string, newValue: unknown = null, oldValue: unknown = null) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'sms', action, entityId: null, oldValue, newValue });

  // ---- System Settings → SMS (administrators) ----
  api.get('/sms/config', admin, async () => ({ data: await deps.config.view() }));

  api.put('/sms/config', admin, async (req) => {
    const body = detailsBody.parse(req.body);
    const result = await deps.config.save(body, req.user!.id);
    // Never the password or signing key: only which details changed.
    if (result.changed.length) await record(req, 'sms.config.update', { changed: result.changed, turnedOff: result.turnedOff });
    return { data: result.view, meta: { changed: result.changed, turnedOff: result.turnedOff } };
  });

  api.post(
    '/sms/config/test',
    admin,
    async (req) => {
      limit(testTimes, req.user!.id);
      const body = z.object({ phone: z.string().max(40), dial: z.string().regex(/^\d{1,4}$/).optional() }).strict().parse(req.body);
      const n = normalizePhone(body.phone, body.dial ?? DEFAULT_SMS_DIAL);
      if (!n.ok) throw new ValidationError(n.reason);
      if (!(await deps.config.gatewayConfig())) throw new ConflictError(SMS_ROUTE_WORDS.gatewayNotSaved, 'SMS_NOT_CONFIGURED');
      const masked = maskPhone(n.e164);
      // The details this test is sent with (a save while it is on its way doesn't count as tested).
      const forDetails = await deps.config.detailsId();
      // The service checks the allowed countries (it logs a blocked test, never giving it to the gateway).
      // Arabic version (Dec 2026): the test message in the language the administrator is using (English: as before).
      const r = saidLang(req) === 'ar' ? await deps.service.sendTest(n.e164, undefined, testSmsText('ar')) : await deps.service.sendTest(n.e164);
      await deps.config.recordTest(r.ok, masked, forDetails);
      await record(req, 'sms.test', { to: masked, ok: r.ok, reason: r.reason });
      if (r.blocked) throw new ValidationError(SMS_ROUTE_WORDS.testCountry);
      const ownNumber = (await deps.people.get(req.user!.id))?.smsPhone === n.e164;
      const message = r.ok ? (ownNumber ? SMS_ROUTE_WORDS.testOwn(masked) : SMS_ROUTE_WORDS.testAccepted(masked)) : null;
      return { data: { ok: r.ok, reason: r.reason, to: masked, id: r.id, ownNumber, message, view: await deps.config.view() } };
    },
  );

  api.put('/sms/config/enabled', admin, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const before = (await deps.config.view()).enabled;
    const view = await deps.config.setEnabled(enabled);
    if (before !== view.enabled) await record(req, enabled ? 'sms.enable' : 'sms.disable', { enabled: view.enabled }, { enabled: before });
    if (view.enabled) deps.kick?.();
    return { data: view };
  });

  // "Register delivery reports": asks the gateway to post Sent, Delivered and Failed here (skips ones it has already).
  // "Register delivery reports" with a gateway (the main one, or the backup phone's).
  const registerWebhooks = async (req: FastifyRequest, config: SmsConfig, action: string) => {
    const cfg = await config.gatewayConfig();
    if (!cfg) throw new ConflictError(SMS_ROUTE_WORDS.gatewayNotSaved, 'SMS_NOT_CONFIGURED');
    const url = (await config.view()).webhookUrl;
    const existing = await deps.gateway.listWebhooks(cfg);
    if (!existing.ok) throw new ConflictError(existing.reason, 'SMS_GATEWAY_ERROR');
    const at = now().toISOString();
    const list: { id: string; event: string; url: string; registeredAt: string }[] = [];
    for (const event of SMS_WEBHOOK_EVENTS) {
      const have = existing.hooks.find((h) => h.event === event && h.url === url);
      if (have) {
        list.push({ id: have.id, event, url, registeredAt: at });
        continue;
      }
      const r = await deps.gateway.registerWebhook(cfg, { url, event });
      if (!r.ok) throw new ConflictError(r.reason, 'SMS_GATEWAY_ERROR');
      list.push({ id: r.id, event, url, registeredAt: at });
    }
    await config.setWebhooks(list);
    await record(req, action, { events: list.map((h) => h.event), url });
    return { data: await config.view() };
  };
  api.post('/sms/config/webhooks', admin, (req) => registerWebhooks(req, deps.config, 'sms.webhooks'));

  // ---- Gateways (owner, 12 Dec 2026: "Admin can add/configure multiple Gateway details. one default and remaining
  // considered as backup"). Up to 5; each has the single gateway's rules (sms-config) plus a name and a switch. Every
  // change is audited — never a password or signing key, only which details changed. ----
  const gatewaysOf = () => {
    if (!deps.gateways) throw new NotFoundError('Not found.');
    return deps.gateways;
  };
  const gatewayList = async () => {
    const list = await gatewaysOf().list();
    const health = deps.health ? await deps.health.view() : null;
    return list.map((g) => ({ ...g, health: health?.gateways.find((h) => h.id === g.id) ?? null }));
  };
  const nameOf = async (id: string) => (await gatewaysOf().list()).find((g) => g.id === id)?.name ?? null;
  api.get('/sms/gateways', admin, async () => ({ data: await gatewayList() }));
  api.post('/sms/gateways', admin, async (req) => {
    const body = detailsBody.extend({ name: z.string().max(100) }).strict().parse(req.body);
    const g = await gatewaysOf().add(body, req.user!.id);
    await record(req, 'sms.gateway.add', { id: g.id, name: g.name });
    return { data: g };
  });
  api.put('/sms/gateways/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    const body = detailsBody.partial().extend({ name: z.string().max(100).optional() }).strict().parse(req.body);
    const r = await gatewaysOf().edit(id, body, req.user!.id);
    if (r.changed.length) await record(req, 'sms.gateway.update', { id, name: r.gateway.name, changed: r.changed, turnedOff: r.turnedOff });
    return { data: r.gateway, meta: { changed: r.changed, turnedOff: r.turnedOff } };
  });
  api.put('/sms/gateways/:id/active', admin, async (req) => {
    const { id } = req.params as { id: string };
    const { active } = z.object({ active: z.boolean() }).strict().parse(req.body);
    const r = await gatewaysOf().setActive(id, active);
    if (r.before !== r.after) await record(req, active ? 'sms.gateway.on' : 'sms.gateway.off', { id, name: await nameOf(id) });
    return { data: await gatewayList() };
  });
  api.post('/sms/gateways/:id/default', admin, async (req) => {
    const { id } = req.params as { id: string };
    const r = await gatewaysOf().makeDefault(id);
    if (r.from !== null) await record(req, 'sms.gateway.default', { id, name: await nameOf(id), from: r.from, turnedOff: r.turnedOff });
    return { data: await gatewayList(), meta: { turnedOff: r.turnedOff } };
  });
  api.post('/sms/gateways/:id/move', admin, async (req) => {
    const { id } = req.params as { id: string };
    const { direction } = z.object({ direction: z.enum(['up', 'down']) }).strict().parse(req.body);
    await gatewaysOf().move(id, direction);
    await record(req, 'sms.gateway.move', { id, name: await nameOf(id), direction });
    return { data: await gatewayList() };
  });
  api.delete('/sms/gateways/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    const name = await gatewaysOf().remove(id);
    await record(req, 'sms.gateway.remove', { id, name });
    return { data: await gatewayList() };
  });
  api.post('/sms/gateways/:id/test', admin, async (req) => {
    const { id } = req.params as { id: string };
    const g = await gatewaysOf().configOf(id);
    limit(testTimes, req.user!.id);
    const body = z.object({ phone: z.string().max(40), dial: z.string().regex(/^\d{1,4}$/).optional() }).strict().parse(req.body);
    const n = normalizePhone(body.phone, body.dial ?? DEFAULT_SMS_DIAL);
    if (!n.ok) throw new ValidationError(n.reason);
    if (!(await g.gatewayConfig())) throw new ConflictError(SMS_ROUTE_WORDS.gatewayNotSaved, 'SMS_NOT_CONFIGURED');
    const masked = maskPhone(n.e164);
    const forDetails = await g.detailsId();
    const r = saidLang(req) === 'ar' ? await deps.service.sendTest(n.e164, id, testSmsText('ar')) : await deps.service.sendTest(n.e164, id);
    await g.recordTest(r.ok, masked, forDetails);
    await record(req, 'sms.gateway.test', { id, name: await nameOf(id), to: masked, ok: r.ok, reason: r.reason });
    if (r.blocked) throw new ValidationError(SMS_ROUTE_WORDS.testCountry);
    const ownNumber = (await deps.people.get(req.user!.id))?.smsPhone === n.e164;
    const message = r.ok ? (ownNumber ? SMS_ROUTE_WORDS.testOwn(masked) : SMS_ROUTE_WORDS.testAccepted(masked)) : null;
    return { data: { ok: r.ok, reason: r.reason, to: masked, id: r.id, ownNumber, message, gateways: await gatewayList() } };
  });
  api.post('/sms/gateways/:id/webhooks', admin, async (req) => {
    const { id } = req.params as { id: string };
    await registerWebhooks(req, await gatewaysOf().configOf(id), 'sms.gateway.webhooks');
    return { data: await gatewayList() };
  });

  api.get('/sms/reminders', admin, async () => ({ data: await deps.config.reminders() }));
  api.put('/sms/reminders', admin, async (req) => {
    const before = await deps.config.reminders();
    const saved = await deps.config.saveReminders(req.body);
    await record(req, 'sms.reminders.update', saved, before);
    return { data: saved };
  });

  // More SMS (owner, 12 Dec 2026): "What sends an SMS" — one switch per kind, and the approval reminder's hours.
  api.get('/sms/kinds', admin, async () => ({ data: await deps.config.kinds() }));
  api.put('/sms/kinds', admin, async (req) => {
    const before = await deps.config.kinds();
    const saved = await deps.config.saveKinds(req.body);
    if (JSON.stringify(before) !== JSON.stringify(saved)) await record(req, 'sms.kinds.update', saved, before);
    deps.kick?.();
    return { data: saved };
  });

  // Owner (11 Dec 2026): "Send SMS only to these countries" — Oman alone at first; at least one.
  api.get('/sms/countries', admin, async () => ({ data: { countries: await deps.config.allowedCountries() } }));
  api.put('/sms/countries', admin, async (req) => {
    const before = await deps.config.allowedCountries();
    const countries = await deps.config.saveAllowedCountries(req.body);
    if (before.join(',') !== countries.join(',')) await record(req, 'sms.countries.update', { countries }, { countries: before });
    return { data: { countries } };
  });

  // ---- Is the gateway phone online? (12 Dec 2026): the last check, and "Check now" ----
  const noHealth = { gateways: [], main: { online: null, since: null, lastSeen: null, reason: null, checkedAt: null }, stuck: 0, checkedAt: null };
  api.get('/sms/health', admin, async () => ({ data: deps.health ? await deps.health.view() : noHealth }));
  api.post('/sms/health/check', admin, async (req) => {
    limit(checkTimes, req.user!.id, SMS_ROUTE_WORDS.tooManyChecks);
    if (!deps.health) return { data: noHealth };
    const v = await deps.health.check();
    await record(req, 'sms.health.check', { gateways: v.gateways.map((g) => ({ name: g.name, online: g.online })), stuck: v.stuck });
    return { data: v };
  });

  // ---- SMS usage (12 Dec 2026): today, this month, last month, and a chosen month by day, person and project ----
  api.get('/sms/usage', admin, async (req) => {
    const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).parse(req.query);
    const at = now();
    const today = zonedDay(at, deps.timeZone);
    const thisMonth = today.slice(0, 7);
    const lastMonth = shiftDay(`${thisMonth}-01`, -1).slice(0, 7);
    const month = q.month ?? thisMonth;
    const span = { from: monthRange(lastMonth, deps.timeZone).from, to: monthRange(thisMonth, deps.timeZone).to };
    // WhatsApp (15 Dec 2026): SMS usage counts SMS only (WhatsApp has its own usage in System Settings → WhatsApp).
    const smsOnly = (rows: SmsRow[]) => rows.filter((r) => r.channel !== 'WHATSAPP');
    const recent = smsOnly(await deps.store.usageRows(span.from, span.to));
    const dayStart = zonedInstant(today, '00:00', deps.timeZone);
    const dayEnd = zonedInstant(shiftDay(today, 1), '00:00', deps.timeZone);
    const totals = {
      today: usageCounts(recent, dayStart, dayEnd),
      thisMonth: usageCounts(recent, monthRange(thisMonth, deps.timeZone).from, monthRange(thisMonth, deps.timeZone).to),
      lastMonth: usageCounts(recent, monthRange(lastMonth, deps.timeZone).from, monthRange(lastMonth, deps.timeZone).to),
    };
    const range = monthRange(month, deps.timeZone);
    const rows = month === thisMonth || month === lastMonth ? recent : smsOnly(await deps.store.usageRows(range.from, range.to));
    const names = await deps.lookup.userNames([...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))]);
    const projects = await deps.lookup.taskProjects([...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))]);
    return { data: { totals, ...summarizeUsage({ rows, month, timeZone: deps.timeZone, names, projects }) } };
  });

  // ---- SMS log (administrators): masked numbers, never the text's link of another site ----
  // Every SMS ever made is kept (owner, 12 Dec 2026): no date range unless one is chosen; always a page at a time.
  const logQuery = z.object({
    status: z.string().max(80).optional(),
    kind: z.string().max(80).optional(),
    from: z.string().regex(DAY).optional(),
    to: z.string().regex(DAY).optional(),
    userId: z.string().max(191).optional(),
    task: z.string().max(200).optional(),
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    channel: z.enum(['SMS', 'WHATSAPP']).optional(),
  });
  type LogQuery = z.infer<typeof logQuery>;
  /** The filter for these query words; null when the Task words match no task (nothing to list). */
  const logFilter = async (q: LogQuery): Promise<SmsLogFilter | null> => {
    const filter: SmsLogFilter = {};
    const statuses = q.status?.split(',').filter((s): s is SmsStatus => STATUSES.includes(s as SmsStatus));
    if (statuses?.length) filter.statuses = statuses;
    const kinds = q.kind?.split(',').filter((k): k is SmsKind => KINDS.includes(k as SmsKind));
    if (kinds?.length) filter.kinds = kinds;
    if (q.from) filter.from = zonedInstant(q.from, '00:00', deps.timeZone);
    if (q.to) filter.to = zonedInstant(nextDay(q.to), '00:00', deps.timeZone);
    if (q.userId) filter.userId = q.userId;
    if (q.channel) filter.channel = q.channel;
    if (q.task?.trim()) {
      filter.taskIds = await deps.lookup.findTasks(q.task.trim());
      if (filter.taskIds.length === 0) return null;
    }
    return filter;
  };
  const namesOf = async (rows: SmsRow[]) => ({
    names: await deps.lookup.userNames([...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))]),
    tasks: await deps.lookup.taskRefs([...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))]),
  });

  api.get('/sms/log', admin, async (req) => {
    const q = logQuery.parse(req.query);
    const page = q.page ?? 1;
    const filter = await logFilter(q);
    if (!filter) return { data: [], meta: { total: 0, page, pageSize: SMS_LOG_PAGE } };
    const { rows, total } = await deps.store.list(filter, { skip: (page - 1) * SMS_LOG_PAGE, take: SMS_LOG_PAGE });
    const { names, tasks } = await namesOf(rows);
    return { data: rows.map((r) => logRow(r, names, tasks)), meta: { total, page, pageSize: SMS_LOG_PAGE } };
  });

  // Export to Excel: the log with the same filters (all pages), numbers masked; audited.
  api.get('/sms/log/export.xlsx', admin, async (req, reply) => {
    const q = logQuery.omit({ page: true }).parse(req.query);
    const filter = await logFilter(q);
    const rows: SmsRow[] = [];
    let total = 0;
    if (filter) {
      while (rows.length < SMS_EXPORT_MAX) {
        const take = Math.min(EXPORT_CHUNK, SMS_EXPORT_MAX - rows.length);
        const part = await deps.store.list(filter, { skip: rows.length, take });
        total = part.total;
        rows.push(...part.rows);
        if (part.rows.length < take) break;
      }
    }
    const { names, tasks } = await namesOf(rows);
    const at = now();
    const person = q.userId ? (names.get(q.userId) ?? (await deps.lookup.userNames([q.userId])).get(q.userId)) : undefined;
    const lang = await requestLang(req);
    const { t } = words(lang);
    const notes = [...exportFilterWords(q, person, lang), t('Made {when}', { when: formatDateTime(at, deps.timeZone, lang) })];
    if (total > rows.length) notes.push(t('The newest {count} of {total} messages. Choose dates to export the rest.', { count: rows.length.toLocaleString('en-GB'), total: total.toLocaleString('en-GB') }));
    const body = smsLogXlsx({ rows, names, tasks, timeZone: deps.timeZone, notes, now: at, lang });
    const filters = Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== ''));
    await record(req, 'sms.log.export', { rows: rows.length, filters });
    return reply
      .header('Content-Type', XLSX_CONTENT_TYPE)
      .header('Content-Disposition', `attachment; filename="SMS log ${formatDay(wallClock(at, deps.timeZone).slice(0, 10))}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(body);
  });

  // ---- A person's mobile number: their own (Settings → Notifications) and administrators' (Edit user) ----
  const selfReader = (req: FastifyRequest) => (req.user?.roles?.includes('ADMIN') ? 'admin-self' : 'self');
  // My settings v2 (Dec 2026): a person's own page shows SMS only when it goes out, and only the kinds turned on.
  const siteFacts = async () => {
    const k = await deps.config.kinds();
    return { smsAvailable: await deps.config.isOn(), kindsOn: { meeting: k.meeting, approval: k.approval, urgentOverdue: k.urgentOverdue, rule: deps.ruleTextsOn ? await deps.ruleTextsOn() : k.rule } };
  };
  api.get('/sms/me', own, async (req) => ({ data: { ...personView(await deps.people.get(req.user!.id), await deps.config.allowedCountries(), selfReader(req), await waOn()), ...(await siteFacts()) } }));
  api.put('/sms/me', own, async (req) => {
    const body = meBody.parse(req.body);
    const { kinds, urgentChannel, whatsappFallback, ...rest } = body;
    const before = await deps.people.get(req.user!.id);
    const isAdmin = req.user?.roles?.includes('ADMIN') ?? false;
    // System alerts are for administrators: anyone else's switch stays as it was.
    // WhatsApp (15 Dec 2026): the channel is kept as it was unless sent (the form shows it only while WhatsApp is on).
    const value: SmsPersonSettings = { ...cleanPerson(rest), ...(urgentChannel ? { urgentChannel } : {}), ...(whatsappFallback !== undefined ? { whatsappFallback } : {}), ...(kinds ? { kinds: { ...kinds, smsSystem: isAdmin ? (kinds.smsSystem ?? before?.kinds?.smsSystem ?? true) : (before?.kinds?.smsSystem ?? true), smsRule: kinds.smsRule ?? before?.kinds?.smsRule ?? true } } : {}) };
    await deps.people.set(req.user!.id, value);
    deps.kick?.();
    return { data: { ...personView({ ...value, kinds: value.kinds ?? before?.kinds, urgentChannel: value.urgentChannel ?? before?.urgentChannel, whatsappFallback: value.whatsappFallback ?? before?.whatsappFallback }, await deps.config.allowedCountries(), selfReader(req), await waOn()), ...(await siteFacts()) } };
  });

  // Complete your profile (21 Dec 2026): the person's mobile number alone (checked as above). Their SMS and WhatsApp
  // switches stay exactly as they are; an empty number is refused (it is removed in Settings → Notifications).
  api.put('/sms/me/phone', own, async (req) => {
    if (!deps.people.setPhone) throw new NotFoundError('Not found.');
    const body = phoneBody.parse(req.body);
    const n = normalizePhone(body.phone, body.dial ?? null);
    if (!n.ok) throw new ValidationError(n.reason);
    await deps.people.setPhone(req.user!.id, n.e164);
    deps.kick?.();
    return { data: { ...personView(await deps.people.get(req.user!.id), await deps.config.allowedCountries(), selfReader(req), await waOn()), ...(await siteFacts()) } };
  });

  api.get('/sms/users/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    const p = await deps.people.get(id);
    if (!p) throw new NotFoundError('Person not found.');
    return { data: personView(p, await deps.config.allowedCountries(), id === req.user!.id ? 'admin-self' : 'admin') };
  });
  api.put('/sms/users/:id', admin, async (req) => {
    const { id } = req.params as { id: string };
    const before = await deps.people.get(id);
    if (!before) throw new NotFoundError('Person not found.');
    const value = cleanPerson(personBody.parse(req.body));
    await deps.people.set(id, value);
    if (before.smsPhone !== value.smsPhone || before.smsUrgent !== value.smsUrgent) {
      await deps.audit?.record({
        userId: req.user!.id,
        ip: req.ip ?? null,
        module: 'sms',
        action: 'sms.person.update',
        entityId: id,
        oldValue: { phone: maskPhone(before.smsPhone), smsUrgent: before.smsUrgent },
        newValue: { phone: maskPhone(value.smsPhone), smsUrgent: value.smsUrgent },
      });
    }
    deps.kick?.();
    return { data: personView(value, await deps.config.allowedCountries(), id === req.user!.id ? 'admin-self' : 'admin') };
  });

  // ---- Delivery reports from the gateway (public; the body is read raw for its signature) ----
  await api.register(async (app) => {
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_req, body, done) => done(null, body));
    app.post('/sms/webhook', async (req, reply) => {
      const raw = typeof req.body === 'string' ? req.body : '';
      let event: { event?: unknown; payload?: { messageId?: unknown; reason?: unknown } };
      try {
        event = JSON.parse(raw);
      } catch {
        return reply.status(400).send({ error: { code: 'VALIDATION', message: 'Invalid JSON.' } });
      }
      // Every saved gateway's signing key (12 Dec 2026): a report signed with any is taken as it is. While one saved
      // gateway has no key, its reports can't be signed: an unsigned report is then only a hint.
      const keys: (string | null)[] = deps.gateways ? [...(await deps.gateways.configs()).values()].map((g) => g.signingKey) : [await deps.config.signingKey()];
      const signing = keys.filter((k): k is string => !!k);
      let verified = false;
      if (signing.length) {
        const checks = signing.map((key) =>
          verifyWebhookSignature({ key, body: raw, timestamp: String(req.headers['x-timestamp'] ?? ''), signature: String(req.headers['x-signature'] ?? ''), now: now() }),
        );
        verified = checks.includes('ok');
        const someUnsigned = keys.some((k) => !k);
        if (!verified && !someUnsigned) {
          const check = checks[0];
          const message = check === 'old' ? SMS_ROUTE_WORDS.webhookOld : check === 'missing' ? SMS_ROUTE_WORDS.webhookMissing : SMS_ROUTE_WORDS.webhookBad;
          return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message } });
        }
      }
      // Without a signing key a report is only a hint: a known message is checked with the gateway (GET status).
      await deps.service.applyWebhook(event && typeof event === 'object' ? event : {}, verified);
      // One answer whatever happened (nothing to learn about our messages by guessing ids).
      return reply.send({ data: { received: true } });
    });
  });
}

function logRow(r: SmsRow, names: Map<string, string>, tasks: Map<string, { key: string; title: string }>) {
  const t = r.taskId ? tasks.get(r.taskId) : undefined;
  return {
    id: r.id,
    kind: r.kind,
    beforeMinutes: r.beforeMinutes,
    dueDay: r.dueDay,
    phone: maskPhone(r.phone),
    userId: r.userId,
    userName: r.userId ? (names.get(r.userId) ?? null) : null,
    taskId: r.taskId,
    taskKey: t?.key ?? null,
    taskTitle: t?.title ?? null,
    text: r.text,
    status: r.status,
    reason: r.reason,
    attempts: r.attempts,
    createdAt: r.createdAt.toISOString(),
    nextAttemptAt: r.status === 'WAITING' || r.status === 'HELD' ? r.nextAttemptAt.toISOString() : null,
    acceptedAt: r.acceptedAt?.toISOString() ?? null,
    deliveredAt: r.deliveredAt?.toISOString() ?? null,
    failedAt: r.failedAt?.toISOString() ?? null,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    gateway: r.gateway,
    gatewayName: r.gatewayName,
    channel: r.channel,
    notDeliveredAt: r.notDeliveredAt?.toISOString() ?? null,
    managersTold: r.managersTold,
    emailSentAt: r.emailSentAt?.toISOString() ?? null,
  };
}


/** The export's filter lines, in the page's words ("Status: Delivered", "From 1 Dec 2026", "All messages"). */
function exportFilterWords(q: { status?: string; kind?: string; from?: string; to?: string; userId?: string; task?: string; channel?: string }, person: string | undefined, lang: Lang = 'en'): string[] {
  const out: string[] = [];
  const { t } = words(lang);
  const list = lang === 'ar' ? '، ' : ', ';
  const day = (key: string) => formatDay(key, {}, lang);
  const statuses = q.status?.split(',').filter((s): s is SmsStatus => STATUSES.includes(s as SmsStatus)) ?? [];
  if (statuses.length) out.push(t('Status: {list}', { list: statuses.map((s) => smsStatusWords(s, lang)).join(list) }));
  const kinds = q.kind?.split(',').filter((k): k is SmsKind => KINDS.includes(k as SmsKind)) ?? [];
  if (kinds.length) out.push(t('What: {list}', { list: kinds.map((kind) => smsKindWords({ kind, beforeMinutes: null }, lang)).join(list) }));
  if (q.from && q.to) out.push(t('From {from} to {to}', { from: day(q.from), to: day(q.to) }));
  else if (q.from) out.push(t('From {day}', { day: day(q.from) }));
  else if (q.to) out.push(t('Up to {day}', { day: day(q.to) }));
  if (q.userId) out.push(t('Person: {name}', { name: person ?? t('Unknown person') }));
  if (q.task?.trim()) out.push(t('Task: {task}', { task: q.task.trim() }));
  if (q.channel) out.push(t('Channel: {channel}', { channel: q.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS' }));
  return out.length ? out : [t('All messages')];
}
