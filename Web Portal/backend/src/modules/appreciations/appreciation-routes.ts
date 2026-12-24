import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import { NotFoundError } from '../../lib/http-errors';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { wallClock } from '../../lib/export-format';
import { requestLang, words, type Lang } from '../../lib/export-i18n';
import { localeTag } from '../../lib/i18n-core';
import { APPRECIATION_ANIMATIONS, APPRECIATION_ICONS, APPRECIATION_STATUSES, APPRECIATION_THEMES, LIMITS, PEER_LIMITS, PEER_WORDS, dayWords, normaliseTheme } from './appreciation-rules';
import type { AppreciationService, ListFilters, ManagedRow } from './appreciation-service';

/**
 * Employee Appreciation over HTTP (staff only: a client account's session is refused by the route table).
 *
 *   /appreciations/me…             the person's own: today's (Dashboard theme, banner, popup), accept, close the
 *                                  popup, My appreciations
 *   /appreciations/give…           colleague appreciations (15 Dec 2026): any active staff member thanks a colleague
 *                                  in a company they share (the service checks who, the limits and the words)
 *   /appreciations/manage/…        administrators and Appreciation managers (the service checks): templates,
 *                                  people and companies to pick, send, history (+ Excel), edit and cancel
 */
export interface AppreciationRouteDeps {
  service: AppreciationService;
  guard: AuthGuard;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const text = (max: number) => z.string().trim().min(1, 'Required.').max(max, `At most ${max} characters.`);
const content = {
  title: text(LIMITS.title),
  message: text(LIMITS.message),
  // A theme's name, or (1.24.4) a custom colour #rrggbb, kept in lower case.
  theme: z.string().transform((v, ctx) => {
    const t = normaliseTheme(v);
    if (t) return t;
    ctx.addIssue({ code: 'custom', message: `Choose a colour theme (${APPRECIATION_THEMES.join(', ')}) or a colour like #1e6091.` });
    return z.NEVER;
  }),
  icon: z.enum(APPRECIATION_ICONS),
  animation: z.enum(APPRECIATION_ANIMATIONS),
};
const templateBody = z.object({ name: text(LIMITS.name), ...content }).strict();
const scheduleBody = z
  .object({
    recipientIds: z.array(z.string().regex(ID)).min(1, 'Choose at least one person.').max(LIMITS.recipients, `At most ${LIMITS.recipients} people at once.`),
    templateId: z.string().regex(ID).nullable().optional(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day.'),
    ...content,
  })
  .strict();
const editBody = z
  .object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day.'), ...content })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to change.');

// 1.24.1: Accept may carry an optional note for the manager (plain text, trimmed, up to 500 characters).
const acceptBody = z
  .object({ note: z.string().trim().max(LIMITS.note, `A note can be at most ${LIMITS.note} characters.`).nullable().optional() })
  .nullable()
  .optional();

// 15 Dec 2026: a colleague appreciation — a template, an own message (plain text, cleaned by the service), or both.
// 16 Dec 2026: with the Send form's fields (title, theme, icon, animation; the service checks and cleans them like the
// Send form's) and up to PEER_LIMITS.perSend colleagues at once (recipientIds) — one colleague (recipientId) as before.
const giveBody = z
  .object({
    recipientId: z.string().regex(ID, PEER_WORDS.noColleague).optional(),
    recipientIds: z.array(z.string().regex(ID, PEER_WORDS.noColleague)).min(1, PEER_WORDS.noColleague).max(PEER_LIMITS.perSend, PEER_WORDS.tooMany).optional(),
    templateId: z.string().regex(ID).nullable().optional(),
    title: z.string().max(PEER_LIMITS.title * 2, PEER_WORDS.titleTooLong).nullable().optional(),
    message: z.string().max(PEER_LIMITS.message * 2, PEER_WORDS.tooLong).nullable().optional(),
    theme: z.string().max(20, PEER_WORDS.badTheme).nullable().optional(),
    icon: z.enum(APPRECIATION_ICONS, { message: PEER_WORDS.badIcon }).nullable().optional(),
    animation: z.enum(APPRECIATION_ANIMATIONS, { message: PEER_WORDS.badAnimation }).nullable().optional(),
  })
  .strict()
  .refine((b) => (b.recipientId === undefined) !== (b.recipientIds === undefined), PEER_WORDS.noColleague);

const listQuery = z.object({
  id: z.string().regex(ID).optional(),
  personId: z.string().regex(ID).optional(),
  status: z.enum(APPRECIATION_STATUSES).optional(),
  templateId: z.string().regex(ID).optional(),
  kind: z.enum(['colleague', 'manager']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

const STATUS_WORDS: Record<string, string> = { SCHEDULED: 'Scheduled', ACTIVE: 'Active', ACCEPTED: 'Accepted', EXPIRED: 'Expired', CANCELLED: 'Cancelled' };

/**
 * The history as a workbook: one row per person appreciated. Arabic version (Dec 2026): in the language of the person
 * who downloads it (the titles and messages people wrote stay as written).
 */
export function appreciationXlsx(rows: ManagedRow[], timeZone: string, now: Date = new Date(), lang: Lang = 'en'): Buffer {
  const { t } = words(lang);
  const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString(lang === 'ar' ? localeTag(lang) : 'en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  return buildXlsx(
    [
      {
        name: t('Appreciations'),
        title: t('Employee appreciations'),
        notes: [t('Generated {when}', { when: at(now.toISOString()) })],
        columns: [
          { header: t('Day'), kind: 'date' },
          { header: t('Person') },
          { header: t('Company') },
          { header: t('Title') },
          { header: t('Message'), wrap: true },
          { header: t('Template') },
          { header: t('Status') },
          { header: t('Accepted at'), kind: 'datetime' },
          { header: t('Note'), wrap: true },
          { header: t('Sent by') },
          { header: t('From a colleague') },
        ],
        rows: rows.map((r) => [{ date: r.day }, r.recipient.name, r.company.name, r.title, r.message, r.templateName ?? '', STATUS_WORDS[r.status] ? t(STATUS_WORDS[r.status]!, undefined, 'appreciation') : r.status, r.acceptedAt ? { date: wallClock(new Date(r.acceptedAt), timeZone) } : null, r.acceptNote ?? '', r.sender.name, r.colleague ? t('Yes') : '']),
      },
    ],
    { title: t('Employee appreciations'), brand: '#B91C1C', ...(lang === 'ar' ? { lang } : {}) },
    now,
  );
}

export async function registerAppreciationRoutes(app: FastifyInstance, deps: AppreciationRouteDeps & { timeZone: string }): Promise<void> {
  const { service, guard } = deps;
  const auth = { preHandler: guard.authenticate };
  const me = (req: FastifyRequest) => req.user!.id;
  const idOf = (req: FastifyRequest) => {
    const { id } = req.params as { id?: string };
    if (typeof id !== 'string' || !ID.test(id)) throw new NotFoundError('That appreciation was not found.');
    return id;
  };
  const filters = (req: FastifyRequest): ListFilters => listQuery.parse(req.query ?? {}) as ListFilters;

  // ── The person's own ────────────────────────────────────────────────────────
  app.get('/appreciations/me', auth, async (req) => ({ data: await service.me(me(req)) }));
  app.get('/appreciations/me/history', auth, async (req) => ({ data: await service.mine(me(req)) }));
  app.post('/appreciations/me/:id/accept', auth, async (req) => {
    const id = idOf(req);
    const note = acceptBody.parse(req.body ?? undefined)?.note || null;
    return { data: await service.accept(me(req), id, note, req.ip) };
  });
  app.post('/appreciations/me/:id/close', auth, async (req) => ({ data: await service.closePopup(me(req), idOf(req)) }));

  // ── Colleague appreciations (15 Dec 2026) ───────────────────────────────────
  app.get('/appreciations/give', auth, async (req) => ({ data: await service.giveStatus(me(req)) }));
  app.get('/appreciations/give/colleagues', auth, async (req) => {
    const q = z.object({ search: z.string().max(80).optional() }).parse(req.query ?? {});
    return { data: await service.colleagues(me(req), q.search ?? '') };
  });
  app.get('/appreciations/give/templates', auth, async (req) => ({ data: await service.giveTemplates(me(req)) }));
  app.post('/appreciations/give', auth, async (req, reply) => {
    const { recipientId, recipientIds, templateId, message, ...look } = giveBody.parse(req.body);
    if (recipientIds) {
      const out = await service.giveMany(me(req), { recipientIds, templateId: templateId ?? null, message: message ?? null, ...look }, req.ip);
      // Partly sent is still sent (201); none sent says why for each person (200, nothing made).
      return reply.code(out.sent > 0 ? 201 : 200).send({ data: out });
    }
    return reply.code(201).send({ data: await service.give(me(req), { recipientId: recipientId!, templateId: templateId ?? null, message: message ?? null, ...look }, req.ip) });
  });

  // ── Managing ────────────────────────────────────────────────────────────────
  app.get('/appreciations/manage/templates', auth, async (req) => {
    const archived = (req.query as Record<string, unknown> | undefined)?.archived === '1';
    return { data: await service.templates(me(req), { archived }) };
  });
  app.post('/appreciations/manage/templates', auth, async (req, reply) => reply.code(201).send({ data: await service.createTemplate(me(req), templateBody.parse(req.body), req.ip) }));
  app.put('/appreciations/manage/templates/:id', auth, async (req) => ({ data: await service.updateTemplate(me(req), idOf(req), templateBody.partial().parse(req.body), req.ip) }));
  app.post('/appreciations/manage/templates/:id/copy', auth, async (req, reply) => reply.code(201).send({ data: await service.duplicateTemplate(me(req), idOf(req), req.ip) }));
  app.post('/appreciations/manage/templates/:id/archive', auth, async (req) => ({ data: await service.archiveTemplate(me(req), idOf(req), true, req.ip) }));
  app.post('/appreciations/manage/templates/:id/unarchive', auth, async (req) => ({ data: await service.archiveTemplate(me(req), idOf(req), false, req.ip) }));

  app.get('/appreciations/manage/companies', auth, async (req) => ({ data: await service.companies(me(req)) }));
  app.get('/appreciations/manage/people', auth, async (req) => {
    const q = z.object({ search: z.string().max(80).optional(), companyId: z.string().regex(ID).optional() }).parse(req.query ?? {});
    return { data: await service.people(me(req), q) };
  });

  app.post('/appreciations/manage', auth, async (req, reply) => {
    const body = scheduleBody.parse(req.body);
    return reply.code(201).send({ data: await service.schedule(me(req), { ...body, templateId: body.templateId ?? null }, req.ip) });
  });
  app.get('/appreciations/manage', auth, async (req) => ({ data: await service.list(me(req), filters(req)) }));
  app.get('/appreciations/manage/export.xlsx', auth, async (req, reply) => {
    const rows = await service.exportRows(me(req), filters(req));
    const day = service.today();
    const lang = await requestLang(req);
    return reply
      .header('Content-Type', XLSX_CONTENT_TYPE)
      .header('Content-Disposition', `attachment; filename="Appreciations ${dayWords(day)}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(appreciationXlsx(rows, deps.timeZone, new Date(), lang));
  });
  app.patch('/appreciations/manage/:id', auth, async (req) => ({ data: await service.update(me(req), idOf(req), editBody.parse(req.body), req.ip) }));
  app.post('/appreciations/manage/:id/cancel', auth, async (req) => ({ data: await service.cancel(me(req), idOf(req), req.ip) }));
}
