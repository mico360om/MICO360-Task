import { z } from 'zod';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { OnlyOrExcept, ReportFilter, ReportService } from './report-service';
import { departmentReportPdf, departmentReportXlsx, type DepartmentReportRow } from './report-departments';
import { parseDepartmentFilter } from '../departments/department-rules';
import type { AuthGuard } from '../auth/auth-guard';
import { toCsv } from '../../lib/csv';
import { COLUMN_WORDS, toSpreadsheetXml } from '../../lib/xlsx';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { BRAND } from '../../lib/export-format';
import { requestLang, words, type Lang } from '../../lib/export-i18n';
import { categoryLabel } from '../../lib/export-format';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { isCompanyManagerRoles } from '../auth/company-manager';
import { ALL_SECTIONS, loadReportBundle, reportFileName, reportPdf, reportSheets, type ReportMeta, type ReportSection } from './report-export';
import { shiftDayKey, todayKey } from '../../lib/due-date';
import { calendarDay, idString, queryBoolean } from '../tasks/validation';
import { defaultCompanyTimeZone } from '../tasks/task-status';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import type { PdfBrand } from '../companies/company-branding';

/** Names for the exported documents: the filters' project and member, and who generated it. */
export interface ReportNames {
  project(id: string): Promise<string | null>;
  user(id: string): Promise<string | null>;
}

export interface ReportRouteDeps {
  reportService: ReportService;
  guard: AuthGuard;
  names?: ReportNames;
  /** companies: the request's picked company (X-Company-Id); every report and export follows it. Absent: no pick. */
  pickOf?: PickOf;
  /** companies: the project ids an administrator's pick covers (that company's projects). */
  accessibleProjectIds?: (userId: string, roles: string[], pick?: string | null) => Promise<string[] | null>;
  /** 1.22: does this administrator list like a team member ("Show my projects only")? Then the workload shows who has tasks there. */
  myProjectsOnly?: (viewer: { id: string; roles: string[] }) => Promise<boolean>;
  /** companies: a company's people (its active members) — the workload rows with a pick. */
  companyPeople?: (companyId: string) => Promise<string[]>;
  /**
   * Companies: the PDF's company brand — the filtered project's main company, else the picked
   * company, else the reader's primary company; absent: the site's.
   */
  pdfBrand?: (req: FastifyRequest, projectId: string | null) => Promise<PdfBrand>;
  /**
   * Manager role (10 Dec 2026): do they share an active company (a company Manager's ?userId= must be one of their
   * companies' people). Absent: a company Manager's ?userId= is refused.
   */
  isColleague?: (viewer: { id: string; roles: string[] }, otherId: string) => Promise<boolean>;
  /**
   * Department Management (20 Dec 2026): ?departmentIds= on every report (a list of ids, 'none' for No department) and
   * the Departments tab. Absent: the parameter is ignored and the tab answers no rows.
   */
  departments?: {
    targets(filter: { ids: string[]; none: boolean }): Promise<{ projects: OnlyOrExcept; people: OnlyOrExcept }>;
    groups(
      viewer: { id: string; roles: string[] },
      pick: string | null,
      includeInactive: boolean,
    ): Promise<Array<{ id: string; name: string; code: string | null; active: boolean; companyName: string | null; heads: Array<{ name: string }>; projectIds: string[]; people: number }>>;
  };
}

interface ReportDef {
  key: string; // url segment
  title: string; // human title / sheet name
  file: string; // base filename
  /** The section the branded .xlsx / .pdf export shows. */
  section: ReportSection;
  columns: string[];
  load: (svc: ReportService, filter: ReportFilter) => Promise<Record<string, unknown>[]>;
  /** The rows as the CSV says them, where a value is a code. */
  csv?: (rows: Record<string, unknown>[], lang: Lang) => Record<string, unknown>[];
}

/** The CSV's header row in words, not the program's names, in the reader's language. */
const csvWords = (lang: Lang) => ({ header: (c: string) => (c === 'completionPct' ? words(lang).t('Completion rate (%)') : words(lang).t(COLUMN_WORDS[c] ?? c)) });

const REPORTS: ReportDef[] = [
  {
    key: 'status',
    title: 'Status Breakdown',
    file: 'status-breakdown',
    section: 'status',
    columns: ['category', 'count'],
    load: async (svc, filter) => Object.entries(await svc.taskStatusReport(filter)).map(([category, count]) => ({ category, count })),
    csv: (rows, lang) => rows.map((r) => ({ ...r, category: categoryLabel(String(r.category), lang) })),
  },
  {
    key: 'projects',
    title: 'Project Performance',
    file: 'project-performance',
    section: 'projects',
    columns: ['projectId', 'projectName', 'total', 'completed', 'overdue', 'completionPct', 'activity'],
    load: async (svc, filter) => (await svc.projectPerformanceReport(filter)) as unknown as Record<string, unknown>[],
  },
  {
    key: 'workload',
    title: 'Employee Workload',
    file: 'user-workload',
    section: 'workload',
    columns: ['userId', 'username', 'name', 'assigned', 'completed', 'overdue', 'activity'],
    load: async (svc, filter) => (await svc.workloadReport(filter)) as unknown as Record<string, unknown>[],
  },
];

/** 'Project Performance' → 'Project performance' (sentence case, like the apps' headings). */
const titleCase = (t: string): string => t.charAt(0) + t.slice(1).toLowerCase();

const DAY_MS = 86_400_000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;

/**
 * The on-screen filters, accepted by every report endpoint and export: ?projectId & ?userId (team member),
 * ?includeArchived (task archive: archived tasks are left out unless it is true), and the period ?from & ?to.
 */
const filterQuery = z.object({ projectId: idString.optional(), userId: idString.optional(), includeArchived: queryBoolean.optional(), from: calendarDay.optional(), to: calendarDay.optional() });

/**
 * Reports date range (owner, 16 Dec 2026): the period asked for, if any — ?from and/or ?to (a missing end: today; a
 * missing start: 30 days before the end). Without either: null (all time, for older callers).
 */
function askedPeriod(query: unknown, timeZone: string): { from: string; to: string } | null {
  const { from, to } = filterQuery.parse(query ?? {});
  if (!from && !to) return null;
  const toKey = to ?? todayKey(timeZone);
  const fromKey = from ?? shiftDayKey(toKey, -(DEFAULT_WINDOW_DAYS - 1));
  if (fromKey > toKey) throw new ValidationError('`from` must be on or before `to`.');
  return { from: fromKey, to: toKey };
}

/** The filters, with the period when one is asked for: every report counts the work in it. */
function resolveFilter(query: unknown, timeZone: string): ReportFilter {
  const { projectId, userId, includeArchived } = filterQuery.parse(query ?? {});
  const period = askedPeriod(query, timeZone);
  return { ...(projectId ? { projectId } : {}), ...(userId ? { userId } : {}), ...(includeArchived ? { includeArchived: true } : {}), ...(period ?? {}) };
}

/** Parse ?from/?to plus the filters for the time series, defaulting to the last 30 company-time days and clamping the span. */
function resolveRange(query: unknown, timeZone: string): { from: string; to: string; asked: boolean } & ReportFilter {
  const asked = askedPeriod(query, timeZone);
  const toKey = asked?.to ?? todayKey(timeZone);
  const fromKey = asked?.from ?? shiftDayKey(toKey, -(DEFAULT_WINDOW_DAYS - 1));
  // Clamp overly wide windows so a series never grows unbounded.
  const span = Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS);
  const clampedFrom = span > MAX_WINDOW_DAYS - 1 ? shiftDayKey(toKey, -(MAX_WINDOW_DAYS - 1)) : fromKey;
  return { ...resolveFilter(query, timeZone), from: clampedFrom, to: toKey, asked: asked !== null };
}

const TIME_SERIES_COLUMNS = ['date', 'created', 'completed', 'overdue', 'remaining', 'ideal'];

/** ?sections=summary,tasks — which parts of the full report to include (default: all). */
const sectionsQuery = z.object({
  sections: z
    .string()
    .max(200)
    .optional()
    .transform((v, ctx) => {
      if (!v) return ALL_SECTIONS;
      const picked = v.split(',').map((x) => x.trim()).filter(Boolean);
      if (picked.length === 0 || picked.some((x) => !ALL_SECTIONS.includes(x as ReportSection))) {
        ctx.addIssue({ code: 'custom', message: `sections: choose from ${ALL_SECTIONS.join(', ')}` });
        return z.NEVER;
      }
      return ALL_SECTIONS.filter((x) => picked.includes(x));
    }),
});

function download(reply: FastifyReply, contentType: string, filename: string, body: string | Buffer): FastifyReply {
  return reply
    .header('Content-Type', contentType)
    .header('Content-Disposition', `attachment; filename="${filename}"`)
    .header('Cache-Control', 'no-store')
    .send(body);
}

export async function registerReportRoutes(app: FastifyInstance, deps: ReportRouteDeps): Promise<void> {
  const { reportService, guard } = deps;
  // Manager role (owner, 10 Dec 2026): administrators and company Managers — a Manager's every report is their
  // companies' projects only (pickScopeOf: their visible projects; a project or person outside them answers 404).
  const adminOnly = { preHandler: guard.requireRoles('ADMIN', 'MANAGER') };
  const timeZone = reportService.timeZone ?? defaultCompanyTimeZone();
  const names = deps.names;

  /** A company Manager's ?projectId= / ?userId= must be theirs to see: otherwise 404, as for any project they can't open. */
  async function assertNamedInScope(req: FastifyRequest, scope: Pick<ReportFilter, 'projectIds'>): Promise<void> {
    const viewer = { id: req.user!.id, roles: req.user!.roles ?? [] };
    if (!isCompanyManagerRoles(viewer.roles)) return;
    const q = (req.query ?? {}) as { projectId?: unknown; userId?: unknown };
    if (typeof q.projectId === 'string' && q.projectId && !(scope.projectIds ?? []).includes(q.projectId)) {
      // Theirs to see, only left out by their "Show my projects only": an empty report (as an administrator's), not a 404.
      const leftOut =
        !!deps.accessibleProjectIds && !!deps.myProjectsOnly && (await deps.myProjectsOnly(viewer)) && ((await deps.accessibleProjectIds(viewer.id, viewer.roles)) ?? []).includes(q.projectId);
      if (!leftOut) throw new NotFoundError('Project not found.');
    }
    if (typeof q.userId === 'string' && q.userId && q.userId !== viewer.id && !(deps.isColleague && (await deps.isColleague(viewer, q.userId)))) {
      throw new NotFoundError('User not found.');
    }
  }

  /**
   * companies: what a picked company limits every report to — its projects' tasks, and on the
   * workload its people plus whoever has a task there. Without a pick: everything, as before —
   * 1.22: unless the administrator turned on "Show my projects only": their projects' tasks, and the
   * people with tasks there (a list call: the pick named, null).
   */
  async function pickScopeOf(req: FastifyRequest): Promise<Pick<ReportFilter, 'projectIds' | 'peopleIds'>> {
    const scope = await pickScopeOnly(req);
    await assertNamedInScope(req, scope);
    return scope;
  }
  async function pickScopeOnly(req: FastifyRequest): Promise<Pick<ReportFilter, 'projectIds' | 'peopleIds'>> {
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    // Manager role: never "everything" — without the access lookup, nothing (fails closed).
    if (isCompanyManagerRoles(req.user!.roles) && !deps.accessibleProjectIds) return { projectIds: [], peopleIds: [] };
    if (!pick) {
      const mine = deps.accessibleProjectIds ? await deps.accessibleProjectIds(req.user!.id, req.user!.roles ?? [], null) : null;
      return mine ? { projectIds: mine, peopleIds: [] } : {};
    }
    const viewer = { id: req.user!.id, roles: req.user!.roles ?? [] };
    const mineOnly = deps.myProjectsOnly ? await deps.myProjectsOnly(viewer) : false;
    const [projectIds, peopleIds] = await Promise.all([
      deps.accessibleProjectIds ? deps.accessibleProjectIds(viewer.id, viewer.roles, pick) : Promise.resolve([]),
      deps.companyPeople && !mineOnly ? deps.companyPeople(pick) : Promise.resolve([]),
    ]);
    return { projectIds: projectIds ?? [], peopleIds };
  }
  /** Department Management: the request's Department filter (?departmentIds=a,b or 'none'), on top of its scope. */
  async function departmentOf(req: FastifyRequest): Promise<Pick<ReportFilter, 'departmentProjects' | 'departmentPeople'>> {
    const raw = ((req.query ?? {}) as { departmentIds?: unknown }).departmentIds;
    if (raw === undefined || raw === '') return {};
    const parsed = typeof raw === 'string' ? parseDepartmentFilter(raw) : null;
    if (!parsed) throw new ValidationError('Choose departments from the list.', { field: 'departmentIds' });
    if (!deps.departments) return {};
    const t = await deps.departments.targets(parsed);
    return { departmentProjects: t.projects, departmentPeople: t.people };
  }
  const filterOf = async (req: FastifyRequest): Promise<ReportFilter> => ({ ...resolveFilter(req.query, timeZone), ...(await pickScopeOf(req)), ...(await departmentOf(req)) });
  const rangeOf = async (req: FastifyRequest) => ({ ...resolveRange(req.query, timeZone), ...(await pickScopeOf(req)), ...(await departmentOf(req)) });

  /** What a branded export says about itself: the filters by name, the period, who and when. */
  async function metaFor(req: FastifyRequest, title: string, lang: Lang = 'en'): Promise<{ meta: ReportMeta; range: ReturnType<typeof resolveRange> }> {
    const { t } = words(lang);
    const range = resolveRange(req.query, timeZone);
    const [projectName, memberName, generatedBy] = await Promise.all([
      range.projectId ? (names?.project(range.projectId) ?? null) : null,
      range.userId ? (names?.user(range.userId) ?? null) : null,
      req.user ? (names?.user(req.user.id) ?? null) : null,
    ]);
    return {
      range,
      meta: {
        title,
        generatedAt: new Date(),
        timeZone,
        generatedBy,
        projectName: range.projectId ? (projectName ?? t('Selected project')) : null,
        memberName: range.userId ? (memberName ?? t('Selected member')) : null,
        from: range.from,
        to: range.to,
        // Reports date range: a period asked for is the whole report's (named in its header and file name).
        ...(range.asked ? { period: true } : {}),
        ...(range.includeArchived ? { includeArchived: true } : {}),
      },
    };
  }

  async function exportReport(req: FastifyRequest, reply: FastifyReply, opts: { title: string; file: string; sections: ReportSection[]; format: 'xlsx' | 'pdf' }) {
    // Arabic version (Dec 2026): the file is in the language of the person who downloads it.
    const lang = await requestLang(req);
    const { meta, range } = await metaFor(req, words(lang).t(opts.title), lang);
    const filter = {
      ...(range.projectId ? { projectId: range.projectId } : {}),
      ...(range.userId ? { userId: range.userId } : {}),
      ...(range.includeArchived ? { includeArchived: true } : {}),
      // Reports date range: every section counts the period asked for (none asked: all time, the trend its 30 days).
      ...(range.asked ? { from: range.from, to: range.to } : {}),
      ...(await pickScopeOf(req)),
      ...(await departmentOf(req)),
    };
    const bundle = await loadReportBundle(reportService, { filter, from: range.from, to: range.to });
    if (opts.format === 'xlsx') {
      const body = buildXlsx(reportSheets(bundle, meta, opts.sections, lang), { title: meta.title, brand: BRAND, ...(lang === 'ar' ? { lang } : {}) }, meta.generatedAt);
      return download(reply, XLSX_CONTENT_TYPE, reportFileName(opts.file, meta, 'xlsx'), body);
    }
    const company = deps.pdfBrand ? await deps.pdfBrand(req, range.projectId ?? null).catch(() => null) : null;
    return download(reply, 'application/pdf', reportFileName(opts.file, meta, 'pdf'), reportPdf(bundle, meta, opts.sections, company, lang));
  }

  /** A CSV / .xls download's name, like the other exports: report + filters + the company day. */
  const fileName = async (req: FastifyRequest, file: string, ext: string) => reportFileName(file, (await metaFor(req, file)).meta, ext);

  // The full report (every section, or ?sections=…), with the on-screen filters and trend period.
  for (const format of ['xlsx', 'pdf'] as const) {
    app.get(`/reports/export.${format}`, adminOnly, async (req, reply) => {
      const { sections } = sectionsQuery.parse(req.query ?? {});
      return exportReport(req, reply, { title: 'Tasks report', file: 'tasks-report', sections, format });
    });
  }

  /** Reports → Departments: one row per department the viewer sees (with the pick), figures over the report's filter. */
  async function departmentRows(req: FastifyRequest): Promise<DepartmentReportRow[]> {
    if (!deps.departments) return [];
    const viewer = { id: req.user!.id, roles: req.user!.roles ?? [] };
    const q = (req.query ?? {}) as { inactive?: unknown; departmentIds?: unknown };
    const pick = await (deps.pickOf ?? NO_PICK)(req);
    const chosen = typeof q.departmentIds === 'string' && q.departmentIds ? parseDepartmentFilter(q.departmentIds) : null;
    const [groups, filter] = await Promise.all([
      deps.departments.groups(viewer, pick, q.inactive === '1' || q.inactive === 'true'),
      (async () => ({ ...resolveFilter(req.query, timeZone), ...(await pickScopeOf(req)) }))(),
    ]);
    const shown = chosen ? groups.filter((g) => chosen.ids.includes(g.id)) : groups;
    const figures = await reportService.groupFigures(filter, new Map(shown.map((g) => [g.id, new Set(g.projectIds)])));
    return shown.map((g) => ({
      id: g.id,
      name: g.name,
      code: g.code,
      active: g.active,
      companyName: g.companyName,
      heads: g.heads.map((h) => h.name),
      people: g.people,
      projects: g.projectIds.length,
      ...figures.get(g.id)!,
    }));
  }
  app.get('/reports/departments', adminOnly, async (req) => ({ data: await departmentRows(req) }));
  for (const format of ['xlsx', 'pdf'] as const) {
    app.get(`/reports/departments.${format}`, adminOnly, async (req, reply) => {
      const lang = await requestLang(req);
      const { meta, range } = await metaFor(req, words(lang).t('Departments report'), lang);
      const rows = await departmentRows(req);
      const m = { generatedAt: meta.generatedAt, timeZone, generatedBy: meta.generatedBy ?? null, from: range.asked ? range.from : null, to: range.asked ? range.to : null };
      if (format === 'xlsx') return download(reply, XLSX_CONTENT_TYPE, reportFileName('departments-report', meta, 'xlsx'), departmentReportXlsx(rows, m, lang));
      const company = deps.pdfBrand ? await deps.pdfBrand(req, null).catch(() => null) : null;
      return download(reply, 'application/pdf', reportFileName('departments-report', meta, 'pdf'), departmentReportPdf(rows, m, company, lang));
    });
  }

  app.get('/reports/status', adminOnly, async (req) => ({ data: await reportService.taskStatusReport(await filterOf(req)) }));
  app.get('/reports/projects', adminOnly, async (req) => ({ data: await reportService.projectPerformanceReport(await filterOf(req)) }));
  app.get('/reports/workload', adminOnly, async (req) => ({ data: await reportService.workloadReport(await filterOf(req)) }));
  app.get('/reports/completion', adminOnly, async (req) => ({ data: await reportService.completionReport(await filterOf(req)) }));

  // Activity count (owner, 21 Dec 2026): how many changes the Activity page has for these filters and period.
  app.get('/reports/activity', adminOnly, async (req) => ({ data: await reportService.activityReport(await filterOf(req)) }));

  // Time series (completion / overdue trend, burndown, velocity) over a ?from&to[&projectId&userId] range.
  app.get('/reports/timeseries', adminOnly, async (req) => ({ data: await reportService.timeSeriesReport(await rangeOf(req)) }));

  // Time-series exports honour the same range and filter params; rows are the daily points.
  const timeSeriesRows = async (req: FastifyRequest): Promise<Record<string, unknown>[]> =>
    (await reportService.timeSeriesReport(await rangeOf(req))).points as unknown as Record<string, unknown>[];
  app.get('/reports/timeseries.csv', adminOnly, async (req, reply) =>
    download(reply, 'text/csv; charset=utf-8', await fileName(req, 'completion-trend', 'csv'), toCsv(await timeSeriesRows(req), TIME_SERIES_COLUMNS, csvWords(await requestLang(req)))),
  );
  app.get('/reports/timeseries.xls', adminOnly, async (req, reply) => {
    const lang = await requestLang(req);
    return download(reply, 'application/vnd.ms-excel; charset=utf-8', await fileName(req, 'completion-trend', 'xls'), toSpreadsheetXml(words(lang).t('Completion Trend'), TIME_SERIES_COLUMNS, await timeSeriesRows(req), { lang }));
  });
  app.get('/reports/timeseries.pdf', adminOnly, async (req, reply) =>
    exportReport(req, reply, { title: 'Completion trend', file: 'completion-trend', sections: ['trend'], format: 'pdf' }),
  );
  app.get('/reports/timeseries.xlsx', adminOnly, async (req, reply) =>
    exportReport(req, reply, { title: 'Completion trend', file: 'completion-trend', sections: ['trend'], format: 'xlsx' }),
  );

  // Export each report as CSV, Excel (.xlsx; .xls is the older SpreadsheetML kept for old links) or a
  // branded PDF (T12.2), with the same filters as on screen.
  for (const def of REPORTS) {
    app.get(`/reports/${def.key}.csv`, adminOnly, async (req, reply) => {
      const rows = await def.load(reportService, await filterOf(req));
      const lang = await requestLang(req);
      return download(reply, 'text/csv; charset=utf-8', await fileName(req, def.file, 'csv'), toCsv(def.csv ? def.csv(rows, lang) : rows, def.columns, csvWords(lang)));
    });
    app.get(`/reports/${def.key}.xls`, adminOnly, async (req, reply) => {
      const rows = await def.load(reportService, await filterOf(req));
      const lang = await requestLang(req);
      return download(reply, 'application/vnd.ms-excel; charset=utf-8', await fileName(req, def.file, 'xls'), toSpreadsheetXml(words(lang).t(def.title), def.columns, rows, { lang }));
    });
    app.get(`/reports/${def.key}.pdf`, adminOnly, async (req, reply) =>
      exportReport(req, reply, { title: titleCase(def.title), file: def.file, sections: [def.section], format: 'pdf' }),
    );
    app.get(`/reports/${def.key}.xlsx`, adminOnly, async (req, reply) =>
      exportReport(req, reply, { title: titleCase(def.title), file: def.file, sections: [def.section], format: 'xlsx' }),
    );
  }
}
