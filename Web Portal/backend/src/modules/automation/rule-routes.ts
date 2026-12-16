import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthGuard } from '../auth/auth-guard';
import { formatDateTime, formatDay, wallClock } from '../../lib/export-format';
import { zonedStartOfDay } from '../../lib/due-date';
import { shiftDay } from '../../lib/working-days';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { requestLang, words } from '../../lib/export-i18n';
import { RUNS_KEPT } from './rule-definition';
import type { RunResult } from './rule-engine';
import type { RuleService } from './rule-service';
import type { RunFilter } from './rule-store';
import type { Lang } from '../../lib/i18n-core';
import { readerLang } from '../../lib/reader-sentences';
import { runsIn, testResultIn } from './rule-words-lang';

/**
 * What the rule form offers: the companies, their open projects, the active staff, the tags in use, and (16 Dec 2026)
 * the custom fields and categories of those projects — by name, as rules name them.
 */
export interface RuleOptions {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string; code: string; companyIds: string[] }[];
  people: { id: string; name: string; companyIds: string[] }[];
  tags: string[];
  fields: { name: string; type: string; options: string[]; projectIds: string[] }[];
  categories: { name: string; projectIds: string[] }[];
  /** Send SMS / WhatsApp (16 Dec 2026): texts from rules can go (SMS or WhatsApp on, and the kind on); the form offers the action only then. */
  textsOn?: boolean;
}

export interface RuleRouteDeps {
  guard: AuthGuard;
  rules: RuleService;
  /** The form's choices, limited to these companies (null = every company). */
  options: (companyIds: string[] | null) => Promise<RuleOptions>;
  /** The company's time zone (the run history's filter days and the export). */
  timeZone: string;
  now?: () => Date;
  /** Arabic version (Dec 2026): a person's own language, when the page doesn't say (X-Lang); absent: English. */
  langOf?: (userId: string) => Promise<Lang>;
}

const idParam = z.object({ id: z.string().min(1).max(191) });
const RESULTS = ['DONE', 'PARTLY', 'NOTHING', 'FAILED'] as const;
export const RUN_RESULT_WORDS: Record<RunResult, string> = { DONE: 'Done', PARTLY: 'Partly done', NOTHING: 'Nothing to do', FAILED: 'Failed' };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-16.');
const runQuery = z
  .object({
    result: z.enum(RESULTS).optional(),
    q: z.string().trim().max(60).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict();
type RunQuery = z.infer<typeof runQuery>;

/** The filter for the database: days are company days (from the start of `from` to the end of `to`). */
function filterOf(q: RunQuery, timeZone: string): RunFilter {
  return {
    result: q.result ?? null,
    q: q.q || null,
    from: q.from ? zonedStartOfDay(q.from, timeZone) : null,
    to: q.to ? new Date(zonedStartOfDay(shiftDay(q.to, 1), timeZone).getTime() - 1) : null,
  };
}

/**
 * System Settings → Automatic rules (15 Dec 2026). Every route is `admin` in companies/route-classes.ts and reviewed
 * into COMPANY_MANAGER_OPEN (auth/company-manager.ts): administrators see every company's rules; a company Manager
 * (owner, 15 Dec 2026) only their own companies' — the service checks each rule's company (403 otherwise).
 * 16 Dec 2026: put the rules in order, filter the run history and export it to Excel.
 */
export async function registerRuleRoutes(api: FastifyInstance, deps: RuleRouteDeps): Promise<void> {
  const admin = { preHandler: deps.guard.requireRoles('ADMIN', 'MANAGER') };
  const viewer = (req: { user?: { id: string; roles: string[] } }) => ({ id: req.user!.id, roles: req.user!.roles });
  const now = deps.now ?? (() => new Date());

  api.get('/automation-rules', admin, async (req) => {
    const { companyId } = z.object({ companyId: z.string().min(1).max(191).optional() }).parse(req.query);
    return { data: await deps.rules.list(companyId ?? null, viewer(req)) };
  });

  api.get('/automation-rules/options', admin, async (req) => ({ data: await deps.options(await deps.rules.scope(viewer(req))) }));

  api.post('/automation-rules', admin, async (req, reply) => {
    const rule = await deps.rules.create(req.body, viewer(req));
    return reply.status(201).send({ data: rule });
  });

  // A rule's reach (owner, 17 Dec 2026): the rule as the form has it — how many projects it covers, how many people it
  // may tell and outside contacts it may email, and a real task to preview its messages with. And each rule's reach
  // for the rules list (one company).
  api.post('/automation-rules/reach', admin, async (req) => ({ data: await deps.rules.reach(req.body, viewer(req)) }));
  api.get('/automation-rules/reach', admin, async (req) => {
    const { companyId } = z.object({ companyId: z.string().min(1, 'Pick a company.').max(191) }).parse(req.query);
    return { data: await deps.rules.reachAll(companyId, viewer(req)) };
  });

  // The company's rules in a new order (each rule once): they run in this order.
  api.post('/automation-rules/order', admin, async (req) => {
    const body = z.object({ companyId: z.string().min(1).max(191), ids: z.array(z.string().min(1).max(191)).max(200) }).strict().parse(req.body);
    return { data: await deps.rules.reorder(body.companyId, body.ids, viewer(req)) };
  });

  api.patch('/automation-rules/:id', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    return { data: await deps.rules.update(id, req.body, viewer(req)) };
  });

  api.delete('/automation-rules/:id', admin, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    await deps.rules.remove(id, viewer(req));
    return reply.status(204).send();
  });

  api.get('/automation-rules/:id/runs', admin, async (req) => {
    const { id } = idParam.parse(req.params);
    const q = runQuery.parse(req.query ?? {});
    return { data: runsIn(await deps.rules.runs(id, viewer(req), filterOf(q, deps.timeZone)), await readerLang(req, deps.langOf)) };
  });

  // The run history (with its filters) as an Excel file: every run kept, newest first, times in company time.
  api.get('/automation-rules/:id/runs/export.xlsx', admin, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const q = runQuery.parse(req.query ?? {});
    const rule = await deps.rules.one(id, viewer(req));
    const rows = await deps.rules.runs(id, viewer(req), filterOf(q, deps.timeZone), RUNS_KEPT);
    const at = now();
    // Arabic version (Dec 2026): in the language of the person who downloads it (what each run did is the rule's own
    // record, kept as written).
    const lang = await requestLang(req);
    const ar = lang === 'ar';
    const { t } = words(lang);
    /** A run's result ("Done": the rule did its work), context 'rule-run' first. */
    const result = (w: string) => (t(w, undefined, 'rule-run') !== w ? t(w, undefined, 'rule-run') : t(w));
    const notes = ar
      ? [
          ...(q.result ? [t('Result: {result}', { result: result(RUN_RESULT_WORDS[q.result]) })] : []),
          ...(q.q ? [t('Words: {words}', { words: q.q })] : []),
          ...(q.from || q.to ? [t('Dates: {from} to {to}', { from: q.from ? formatDay(q.from, {}, lang) : t('the first'), to: q.to ? formatDay(q.to, {}, lang) : t('today') })] : []),
          t('Made {when}', { when: formatDateTime(at, deps.timeZone, lang) }),
        ]
      : [
          ...(q.result ? [`Result: ${RUN_RESULT_WORDS[q.result]}`] : []),
          ...(q.q ? [`Words: ${q.q}`] : []),
          ...(q.from || q.to ? [`Dates: ${q.from ? formatDay(q.from) : 'the first'} to ${q.to ? formatDay(q.to) : 'today'}`] : []),
          `Made ${formatDateTime(at, deps.timeZone)}`,
        ];
    const body = buildXlsx(
      [
        {
          name: t('Runs'),
          title: ar ? t('Automatic rule: {name}', { name: rule.name }) : `Automatic rule: ${rule.name}`,
          notes,
          columns: [{ header: t('When'), kind: 'datetime' }, { header: t('Task') }, { header: t('Result') }, { header: t('What it did'), wrap: true }],
          rows: rows.map((r) => [{ date: wallClock(r.createdAt, deps.timeZone) }, r.taskKey ?? '', result(RUN_RESULT_WORDS[r.result]), r.summary]),
        },
      ],
      { title: ar ? t('Automatic rule runs — {name}', { name: rule.name }) : `Automatic rule runs — ${rule.name}`, ...(ar ? { lang } : {}) },
      at,
    );
    const safe = rule.name.replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'rule';
    return reply
      .header('Content-Type', XLSX_CONTENT_TYPE)
      .header('Content-Disposition', `attachment; filename="Rule runs ${safe} ${formatDay(wallClock(at, deps.timeZone).slice(0, 10))}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(body);
  });

  // "Test on a task": the rule as the form has it, on one task — nothing is changed.
  api.post('/automation-rules/test', admin, async (req) => {
    const body = z.object({ rule: z.unknown(), task: z.string().trim().min(1, 'Type a task number.').max(40) }).strict().parse(req.body);
    return { data: testResultIn(await deps.rules.test(body.rule, body.task, viewer(req)), await readerLang(req, deps.langOf)) };
  });
}
