import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuditService } from '../audit/audit-service';
import type { AuthGuard } from '../auth/auth-guard';
import { ConflictError, HttpError, ValidationError } from '../../lib/http-errors';
import { shiftDay, zonedDay, zonedInstant } from '../../lib/working-days';
import { isValidE164, maskPhone } from '../sms/phone';
import type { SmsStore } from '../sms/sms-store';
import { monthRange, usageCounts } from '../sms/sms-usage';
import type { WhatsAppConfig } from './whatsapp-config';
import { statusEvents, subscribeChallenge, verifyMetaSignature, type WaStatusEvent } from './whatsapp-webhook';

/**
 * WhatsApp notifications (owner, 15 Dec 2026): System Settings → WhatsApp (administrators) and Meta's delivery reports
 * (public; the subscribe check needs the verify token, a report the app secret's signature). Every change is audited —
 * never the token or app secret, only which details changed.
 */

export interface WhatsAppRouteDeps {
  guard: AuthGuard;
  config: WhatsAppConfig;
  service: {
    sendWhatsAppTest(phone: string): Promise<{ ok: boolean; blocked: boolean; id: string; reason: string | null }>;
    applyWhatsAppStatus(events: WaStatusEvent[]): Promise<number>;
  };
  store: Pick<SmsStore, 'usageRows'>;
  /** The administrator's own mobile number (Settings → Notifications), +E.164 or null. */
  ownPhone(userId: string): Promise<string | null>;
  timeZone: string;
  audit?: AuditService;
  /** Wake the sweep (WhatsApp switched on, kinds changed). */
  kick?: () => void;
  now?: () => Date;
  testsPerMinute?: number;
}

export const WA_ROUTE_WORDS = {
  tooManyTests: 'Too many test messages. Please wait a minute and try again.',
  noOwnPhone: 'Add your mobile number in Settings → Notifications first: the test goes to your own number.',
  notSaved: 'Save the WhatsApp details first.',
  testCountry: 'Your number’s country isn’t allowed. Add it in System Settings → SMS → Allowed countries first.',
  testSent: (masked: string) => `WhatsApp accepted the test to your number (${masked}). Check WhatsApp on your phone.`,
  testFailed: (reason: string) => `The test didn’t go: ${reason}`,
  webhookBad: 'The delivery report’s signature doesn’t match.',
  webhookMissing: 'The delivery report isn’t signed.',
} as const;

const detailsBody = z
  .object({ phoneNumberId: z.string().max(40), businessAccountId: z.string().max(40), token: z.string().max(2000).optional(), appSecret: z.string().max(200).nullable().optional() })
  .strict();

export async function registerWhatsAppRoutes(api: FastifyInstance, deps: WhatsAppRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN') };
  const now = deps.now ?? (() => new Date());
  const testTimes = new Map<string, number[]>();
  const limit = (userId: string) => {
    const t = now().getTime();
    const recent = (testTimes.get(userId) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= (deps.testsPerMinute ?? 5)) throw new HttpError(WA_ROUTE_WORDS.tooManyTests, 'RATE_LIMITED', 429);
    testTimes.set(userId, [...recent, t]);
  };
  const record = (req: FastifyRequest, action: string, newValue: unknown = null, oldValue: unknown = null) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'whatsapp', action, entityId: null, oldValue, newValue });

  api.get('/whatsapp/config', admin, async () => ({ data: await deps.config.view() }));

  api.put('/whatsapp/config', admin, async (req) => {
    const body = detailsBody.parse(req.body);
    const r = await deps.config.save(body, req.user!.id);
    if (r.changed.length) await record(req, 'whatsapp.config.update', { changed: r.changed, turnedOff: r.turnedOff });
    return { data: r.view, meta: { changed: r.changed, turnedOff: r.turnedOff } };
  });

  api.put('/whatsapp/config/enabled', admin, async (req) => {
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const before = (await deps.config.view()).enabled;
    const view = await deps.config.setEnabled(enabled);
    if (before !== view.enabled) await record(req, enabled ? 'whatsapp.enable' : 'whatsapp.disable', { enabled: view.enabled }, { enabled: before });
    if (view.enabled) deps.kick?.();
    return { data: view };
  });

  api.put('/whatsapp/templates', admin, async (req) => {
    const before = (await deps.config.view()).templates;
    const view = await deps.config.saveTemplates(req.body);
    if (JSON.stringify(before) !== JSON.stringify(view.templates)) await record(req, 'whatsapp.templates.update', view.templates, before);
    deps.kick?.();
    return { data: view };
  });

  api.put('/whatsapp/kinds', admin, async (req) => {
    const before = (await deps.config.view()).kinds;
    const view = await deps.config.saveKinds(req.body);
    if (JSON.stringify(before) !== JSON.stringify(view.kinds)) await record(req, 'whatsapp.kinds.update', view.kinds, before);
    deps.kick?.();
    return { data: view };
  });

  // "Send test message": the test template to the administrator's own number (works before WhatsApp is switched on).
  api.post('/whatsapp/config/test', admin, async (req) => {
    z.object({}).strict().parse(req.body ?? {});
    limit(req.user!.id);
    if (!(await deps.config.credentials())) throw new ConflictError(WA_ROUTE_WORDS.notSaved, 'WHATSAPP_NOT_CONFIGURED');
    const phone = await deps.ownPhone(req.user!.id);
    if (!phone || !isValidE164(phone)) throw new ValidationError(WA_ROUTE_WORDS.noOwnPhone);
    const masked = maskPhone(phone);
    const forDetails = await deps.config.detailsId();
    const r = await deps.service.sendWhatsAppTest(phone);
    await deps.config.recordTest(r.ok, masked, forDetails);
    await record(req, 'whatsapp.test', { to: masked, ok: r.ok, reason: r.reason });
    if (r.blocked) throw new ValidationError(WA_ROUTE_WORDS.testCountry);
    const message = r.ok ? WA_ROUTE_WORDS.testSent(masked) : WA_ROUTE_WORDS.testFailed(r.reason ?? 'unknown error');
    return { data: { ok: r.ok, reason: r.reason, to: masked, id: r.id, message, view: await deps.config.view() } };
  });

  // Usage: WhatsApp messages today, this month and last month (company time).
  api.get('/whatsapp/usage', admin, async () => {
    const at = now();
    const today = zonedDay(at, deps.timeZone);
    const thisMonth = today.slice(0, 7);
    const lastMonth = shiftDay(`${thisMonth}-01`, -1).slice(0, 7);
    const span = { from: monthRange(lastMonth, deps.timeZone).from, to: monthRange(thisMonth, deps.timeZone).to };
    const rows = (await deps.store.usageRows(span.from, span.to)).filter((r) => r.channel === 'WHATSAPP');
    const day = { from: zonedInstant(today, '00:00', deps.timeZone), to: zonedInstant(shiftDay(today, 1), '00:00', deps.timeZone) };
    const m = (month: string) => monthRange(month, deps.timeZone);
    return {
      data: {
        today: usageCounts(rows, day.from, day.to),
        thisMonth: usageCounts(rows, m(thisMonth).from, m(thisMonth).to),
        lastMonth: usageCounts(rows, m(lastMonth).from, m(lastMonth).to),
      },
    };
  });

  // ---- Meta's webhook (public): the subscribe check, and delivery reports read raw for their signature ----
  await api.register(async (app) => {
    app.get('/whatsapp/webhook', async (req, reply) => {
      const challenge = subscribeChallenge((req.query ?? {}) as Record<string, unknown>, await deps.config.verifyToken());
      if (!challenge) return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Not allowed.' } });
      return reply.header('Content-Type', 'text/plain; charset=utf-8').send(challenge);
    });
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
    app.post('/whatsapp/webhook', async (req, reply) => {
      const raw = typeof req.body === 'string' ? req.body : '';
      const secret = await deps.config.appSecret();
      // Without an app secret nothing can be checked: the report is ignored (Meta still gets its 200).
      if (!secret) return reply.send({ data: { received: true } });
      const check = verifyMetaSignature(secret, raw, req.headers['x-hub-signature-256'] as string | undefined);
      if (check !== 'ok') return reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: check === 'missing' ? WA_ROUTE_WORDS.webhookMissing : WA_ROUTE_WORDS.webhookBad } });
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        return reply.status(400).send({ error: { code: 'VALIDATION', message: 'Invalid JSON.' } });
      }
      await deps.service.applyWhatsAppStatus(statusEvents(body));
      return reply.send({ data: { received: true } });
    });
  });
}
