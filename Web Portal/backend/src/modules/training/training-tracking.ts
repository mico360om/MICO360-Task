import { z } from 'zod';
import { daysBetween } from '../../lib/working-days';
import { chunks } from './prisma-training-store';
import { NotFoundError } from '../../lib/http-errors';
import { words, type Lang } from '../../lib/export-i18n';
import { XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { canLearn, isManager } from './training-access';
import { courseFacts, idOf, type TrainingContext } from './training-context';
import { finishedUnsettled } from './training-finish';
import { OTHER_UNIT } from './training-modules';
import { pairKey, type PairState } from './training-read';
import { moduleSeenBy, parseReportQuery, quizCourseVisible, reportFilterLines, reportFilterNames, reportPeople, reportStates, reportViewer, statusMatches, type ReportQuery, type ReportScope } from './training-report-service';
import { buildTrackingPdf, buildTrackingXlsx, trackingFileName } from './training-tracking-export';
import { starterText } from './starter/starter-locale';
import type { PersonRecord } from './prisma-training-store';
import { TRACK_SORT, type RemindSkip, type TrackList, type TrackOptions, type TrackPerson, type TrackRow, type TrackTotals, type TrackUnit } from './training-types';

/**
 * Learning Hub tracking (owner, approved 28 Dec 2026): one row per person and course they have — where they stand,
 * what is left, when they last did something and when they were last reminded. The same people as the reports (R5):
 * administrators everyone, Training managers their companies, project managers their teams (reading only).
 */
export const TRACK_PAGE = 50;

const blank = (v: unknown) => (v === '' || v === null ? undefined : v);
const listSchema = z.object({
  q: z.preprocess(blank, z.string().max(100).optional()),
  sort: z.preprocess(blank, z.enum(TRACK_SORT).default('attention')),
  dir: z.preprocess(blank, z.enum(['asc', 'desc']).default('asc')),
  page: z.preprocess(blank, z.coerce.number().int().min(1).max(100_000).default(1)),
});
export type TrackQuery = ReportQuery & z.output<typeof listSchema>;

export function parseTrackQuery(raw: unknown): TrackQuery {
  const report = parseReportQuery({ ...((raw ?? {}) as object), by: undefined });
  return { ...report, ...listSchema.parse(raw ?? {}) };
}

export function trackStatus(status: PairState['state']['status']): Pick<TrackRow, 'status' | 'again'> {
  if (status === 'COMPLETED' || status === 'NOT_STARTED') return { status, again: null };
  return { status: 'IN_PROGRESS', again: status === 'REVIEW' || status === 'RETAKE' ? status : null };
}

/** Why this row can't be reminded by hand now; null: it can. */
export function remindSkip(i: { client: boolean; active: boolean; finished: boolean; assigned: boolean; open: boolean; self: boolean; today: boolean }): RemindSkip | null {
  if (i.finished) return 'completed';
  if (i.client) return 'client';
  if (!i.active) return 'inactive';
  if (!i.assigned) return 'notAssigned';
  if (!i.open) return 'courseOff';
  if (i.self) return 'self';
  return i.today ? 'today' : null;
}

export function trackTotals(rows: readonly TrackRow[]): TrackTotals {
  const count = (f: (r: TrackRow) => boolean) => rows.filter(f).length;
  const completed = count((r) => r.status === 'COMPLETED');
  return {
    rows: rows.length,
    people: new Set(rows.map((r) => r.userId)).size,
    assigned: count((r) => r.assigned),
    selfStarted: count((r) => !r.assigned),
    notStarted: count((r) => r.status === 'NOT_STARTED'),
    inProgress: count((r) => r.status === 'IN_PROGRESS'),
    completed,
    overdue: count((r) => r.overdue),
    completionRate: rows.length ? Math.round((completed / rows.length) * 100) : null,
  };
}

const STATUS_ORDER: Record<TrackRow['status'], number> = { NOT_STARTED: 0, IN_PROGRESS: 1, COMPLETED: 2 };
// One collator: a new one for every comparison held the server up for half a second at 10,000 rows.
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const text = (a: string | null | undefined, b: string | null | undefined) => collator.compare(a ?? '', b ?? '');
const dayOrder = (a: string | null, b: string | null) => (a === b ? 0 : (a ?? '9999') < (b ?? '9999') ? -1 : 1);

/** Sorted rows; empty values always last. 'attention': overdue first (latest first), then what is due soonest, finished last. */
export function sortTrackRows(rows: readonly TrackRow[], sort: TrackQuery['sort'], dir: TrackQuery['dir']): TrackRow[] {
  const sign = dir === 'desc' ? -1 : 1;
  const tie = (a: TrackRow, b: TrackRow) => text(a.name, b.name) || text(a.courseTitle, b.courseTitle) || (pairKey(a.userId, a.courseId) < pairKey(b.userId, b.courseId) ? -1 : 1);
  if (sort === 'attention') {
    const done = (r: TrackRow) => (r.status === 'COMPLETED' ? 1 : 0);
    return [...rows].sort((a, b) => done(a) - done(b) || b.daysLate - a.daysLate || Number(b.overdue) - Number(a.overdue) || dayOrder(a.dueDay, b.dueDay) || tie(a, b));
  }
  const value = (r: TrackRow): string | number | null => {
    switch (sort) {
      case 'name': return r.name;
      case 'company': return r.companies.join(', ') || null;
      case 'department': return r.department;
      case 'course': return r.courseTitle;
      case 'status': return STATUS_ORDER[r.status];
      case 'progress': return r.progressPct;
      case 'lessonsLeft': return r.lessonsLeft;
      case 'due': return r.dueDay;
      case 'lastActivity': return r.lastActivityAt;
      default: return r.lastReminded?.at ?? null;
    }
  };
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? tie(a, b) : x === null ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : text(String(x), String(y));
    return c ? c * sign : tie(a, b);
  });
}

export interface Loaded {
  viewer: PersonRecord;
  scope: ReportScope;
  canRemind: boolean;
  people: Map<string, PersonRecord>;
  courses: Awaited<ReturnType<typeof reportStates>>['courses'];
  states: Map<string, PairState>;
  /** Every row the filters but Status and the search leave. */
  rows: TrackRow[];
}

export function createTrainingTracking(ctx: TrainingContext) {
  const { prisma } = ctx;

  /** The reminders sent: the last of each person and course, and who was reminded by hand today. */
  async function reminders(userIds: readonly string[]): Promise<{ last: Map<string, { at: Date; automatic: boolean }>; today: Set<string> }> {
    const last = new Map<string, { at: Date; automatic: boolean }>();
    const today = new Set<string>();
    const day = ctx.today();
    for (const part of chunks(userIds)) {
      const where = { userId: { in: part } };
      const [latest, now] = await Promise.all([
        prisma.trainingCourseReminder.groupBy({ by: ['userId', 'courseId', 'kind'], where: { ...where, state: 'SENT' }, _max: { createdAt: true } }),
        prisma.trainingCourseReminder.findMany({ where: { ...where, day, kind: 'MANUAL', state: { in: ['QUEUED', 'SENDING', 'SENT'] } }, select: { userId: true, courseId: true } }),
      ]);
      for (const r of latest) {
        const at = r._max.createdAt;
        const key = pairKey(r.userId, r.courseId);
        if (at && !(last.get(key) && last.get(key)!.at >= at)) last.set(key, { at, automatic: r.kind === 'AUTO' });
      }
      for (const r of now) today.add(pairKey(r.userId, r.courseId));
    }
    return { last, today };
  }

  async function load(viewerId: string, q: ReportQuery, lang: Lang): Promise<Loaded> {
    const { viewer, scope } = await reportViewer(ctx, viewerId);
    const people = await reportPeople(ctx, viewer, scope, q);
    const { courses, states } = await reportStates(ctx, scope, people, q);
    const userIds = [...new Set([...states.values()].map((s) => s.userId))];
    const [{ last, today: remindedToday }, companies, departments] = await Promise.all([
      reminders(userIds),
      prisma.company.findMany({ select: { id: true, name: true } }),
      prisma.department.findMany({ select: { id: true, name: true } }),
    ]);
    const companyName = new Map(companies.map((c) => [c.id, c.name]));
    const departmentName = new Map(departments.map((d) => [d.id, d.name]));
    const courseOf = new Map(courses.map((c) => [c.id, { title: starterText(c.title, lang), facts: courseFacts(c) }]));
    const today = ctx.today();
    const rows: TrackRow[] = [];
    for (const [key, s] of states) {
      const p = people.get(s.userId);
      const course = courseOf.get(s.courseId);
      if (!p || !course) continue;
      const { status, again } = trackStatus(s.state.status);
      const done = status === 'COMPLETED' ? s.lessons.length : s.lessons.filter((l) => s.doneIds.has(l.id)).length;
      const reminded = last.get(key);
      const overdue = s.state.overdue && status !== 'COMPLETED';
      const dueDay = status === 'COMPLETED' ? null : s.state.dueDay;
      rows.push({
        userId: p.id,
        name: p.name,
        client: p.client,
        active: p.active,
        // M6: only the companies this reader may see by name.
        companies: p.companyIds.filter((id) => scope === 'ALL' || viewer.companyIds.includes(id)).map((id) => companyName.get(id)).filter((n): n is string => !!n).sort((a, b) => text(a, b)),
        department: p.departmentId ? (departmentName.get(p.departmentId) ?? null) : null,
        courseId: s.courseId,
        courseTitle: course.title,
        assigned: s.state.assigned,
        mandatory: s.state.mandatory,
        status,
        again,
        overdue,
        // By lessons, so it agrees with the lessons done and left beside it (the course's own percentage counts whole modules).
        progressPct: status === 'COMPLETED' ? 100 : s.lessons.length ? Math.min(99, Math.floor((done / s.lessons.length) * 100)) : 0,
        lessonsDone: done,
        lessonsLeft: s.lessons.length - done,
        dueDay,
        daysLate: overdue && dueDay ? Math.max(0, daysBetween(dueDay, today)) : 0,
        lastActivityAt: s.enrolment?.lastActivityAt ? s.enrolment.lastActivityAt.toISOString() : null,
        lastReminded: reminded ? { at: reminded.at.toISOString(), automatic: reminded.automatic } : null,
        skip: remindSkip({ client: p.client, active: p.active, finished: status === 'COMPLETED' || finishedUnsettled(s), assigned: s.state.assigned, open: canLearn(course.facts, p), self: p.id === viewer.id, today: remindedToday.has(key) }),
      });
    }
    return { viewer, scope, canRemind: isManager(viewer), people, courses, states, rows };
  }

  const searched = (rows: readonly TrackRow[], q: string | undefined) => {
    const words = (q ?? '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? rows.filter((r) => words.every((w) => `${r.name} ${r.courseTitle}`.toLocaleLowerCase().includes(w))) : [...rows];
  };
  /** The rows of a query on every page, sorted, and the totals the tiles show (before Status). */
  async function rowsOf(viewerId: string, raw: unknown, lang: Lang) {
    const q = parseTrackQuery(raw);
    const loaded = await load(viewerId, q, lang);
    const base = searched(loaded.rows, q.q);
    const filtered = base.filter((r) => statusMatches(r, q.status));
    return { q, loaded, totals: trackTotals(base), rows: sortTrackRows(filtered, q.sort, q.dir) };
  }

  async function list(viewerId: string, raw: unknown, lang: Lang = 'en'): Promise<TrackList> {
    const { q, loaded, totals, rows } = await rowsOf(viewerId, raw, lang);
    const page = Math.min(q.page, Math.max(1, Math.ceil(rows.length / TRACK_PAGE)));
    return { scope: loaded.scope, canRemind: loaded.canRemind, totals, total: rows.length, page, pageSize: TRACK_PAGE, rows: rows.slice((page - 1) * TRACK_PAGE, page * TRACK_PAGE) };
  }

  /** The filters' choices: only people with a course, and only what this reader may already see. */
  async function options(viewerId: string, lang: Lang = 'en'): Promise<TrackOptions> {
    const { viewer, scope } = await reportViewer(ctx, viewerId);
    const everyone = await reportPeople(ctx, viewer, scope);
    const titles = new Map((await prisma.trainingCourse.findMany({ where: { status: { in: ['PUBLISHED', 'ARCHIVED'] } }, select: { id: true, title: true } })).map((c) => [c.id, starterText(c.title, lang)]));
    const pairs = await prisma.trainingEnrolment.findMany({ where: { withdrawnAt: null, courseId: { in: [...titles.keys()] } }, select: { userId: true, courseId: true } });
    const people = new Map<string, PersonRecord>();
    const courses = new Map<string, string>();
    for (const e of pairs) {
      const p = everyone.get(e.userId);
      if (!p) continue;
      people.set(p.id, p);
      courses.set(e.courseId, titles.get(e.courseId)!);
    }
    const list = [...people.values()];
    const companyIds = [...new Set(list.flatMap((p) => p.companyIds))].filter((id) => scope === 'ALL' || viewer.companyIds.includes(id));
    const departmentIds = [...new Set(list.map((p) => p.departmentId).filter((id): id is string => !!id))];
    const [companyRows, departmentRows] = await Promise.all([
      companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
      departmentIds.length ? prisma.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true } }) : [],
    ]);
    return {
      companies: companyRows.sort((a, b) => text(a.name, b.name)),
      departments: departmentRows.sort((a, b) => text(a.name, b.name)),
      people: list.map((p) => ({ id: p.id, name: p.name, client: p.client })).sort((a, b) => text(a.name, b.name)),
      courses: [...courses].map(([id, title]) => ({ id, title })).sort((a, b) => text(a.title, b.title)),
    };
  }

  /** Lessons done and left by module, as this reader may see them (a module not shown to them has no name here). */
  async function unitsOf(loaded: Loaded, rows: readonly TrackRow[], lang: Lang): Promise<Map<string, TrackUnit[]>> {
    const out = new Map<string, TrackUnit[]>();
    const courseIds = [...new Set(rows.map((r) => r.courseId))];
    const modules = new Map((courseIds.length ? await prisma.trainingModule.findMany({ where: { courseId: { in: courseIds } }, select: { id: true, title: true, moduleKey: true, roleKeys: true, companyIds: true, enabled: true } }) : []).map((m) => [m.id, m]));
    const visible = new Map(loaded.courses.map((c) => [c.id, quizCourseVisible(loaded.viewer, c)]));
    for (const r of rows) {
      const key = pairKey(r.userId, r.courseId);
      const s = loaded.states.get(key);
      if (!s) continue;
      const lessonOf = new Map(s.lessons.map((l) => [l.id, l]));
      const isDone = (id: string) => r.status === 'COMPLETED' || s.doneIds.has(id);
      const unit = (moduleTitle: string | null, ids: readonly string[], named: boolean): TrackUnit => ({
        moduleTitle,
        done: ids.filter(isDone).length,
        left: ids.filter((id) => !isDone(id)).length,
        lessons: named ? ids.map((id) => ({ id, lessonTitle: starterText(lessonOf.get(id)?.title ?? '', lang), done: isDone(id) })) : null,
      });
      const open = visible.get(r.courseId) === true;
      if (!s.units.length) {
        out.set(key, [unit(null, s.lessons.map((l) => l.id), open)]);
        continue;
      }
      const shown: TrackUnit[] = [];
      const hidden: string[] = [];
      for (const u of s.units) {
        const m = modules.get(u.unit.id);
        if (u.unit.id === OTHER_UNIT) shown.push(unit(words(lang).t('Other lessons'), u.unit.lessonIds, open));
        else if (m && moduleSeenBy(loaded.viewer, m)) shown.push(unit(starterText(m.title, lang), u.unit.lessonIds, open));
        else hidden.push(...u.unit.lessonIds);
      }
      if (hidden.length) shown.push(unit(words(lang).t('Other modules'), hidden, false));
      out.set(key, shown);
    }
    return out;
  }

  /** One person's courses with their modules (404 outside the reader's people). */
  async function person(viewerId: string, rawId: unknown, lang: Lang = 'en'): Promise<TrackPerson> {
    const userId = idOf(rawId, 'Person');
    const loaded = await load(viewerId, { by: 'person', dates: 'got', userId }, lang);
    const p = loaded.people.get(userId);
    if (!p) throw new NotFoundError('Person not found.');
    const rows = sortTrackRows(loaded.rows, 'attention', 'asc');
    const units = await unitsOf(loaded, rows, lang);
    const companies = rows[0]?.companies ?? (await prisma.company.findMany({ where: { id: { in: p.companyIds.filter((id) => loaded.scope === 'ALL' || loaded.viewer.companyIds.includes(id)) } }, select: { name: true } })).map((c) => c.name);
    const department = rows[0]?.department ?? (p.departmentId ? ((await prisma.department.findUnique({ where: { id: p.departmentId }, select: { name: true } }))?.name ?? null) : null);
    return {
      person: { id: p.id, name: p.name, client: p.client, active: p.active, companies, department },
      canRemind: loaded.canRemind,
      courses: rows.map((r) => ({ ...r, units: units.get(pairKey(r.userId, r.courseId)) ?? [] })),
    };
  }

  /** The list as a file: the same filters, every page; one person or one course adds the lessons by module. */
  async function exportFile(viewerId: string, raw: unknown, format: 'xlsx' | 'pdf', generatedBy: string | null, lang: Lang = 'en'): Promise<{ body: Buffer; fileName: string; contentType: string }> {
    const { q, loaded, totals, rows } = await rowsOf(viewerId, raw, lang);
    const courseTitle = q.courseId ? starterText(loaded.courses.find((c) => c.id === q.courseId)?.title ?? '', lang) || null : null;
    const filters = reportFilterLines(q, courseTitle, lang, await reportFilterNames(ctx, loaded.viewer, loaded.scope, q));
    if (q.q) filters.push(words(lang).t('Search: {text}', { text: q.q }));
    const company = format === 'pdf' && ctx.pdfBrand ? await ctx.pdfBrand(loaded.viewer.primaryCompanyId).catch(() => null) : null;
    const units = q.userId || q.courseId ? await unitsOf(loaded, rows, lang) : null;
    const input = { scope: loaded.scope, dates: q.dates, totals, rows, units };
    const meta = { generatedBy, timeZone: ctx.timeZone, now: ctx.clock(), filters, company, lang };
    return format === 'xlsx'
      ? { body: buildTrackingXlsx(input, meta), fileName: trackingFileName('xlsx', ctx.today()), contentType: XLSX_CONTENT_TYPE }
      : { body: buildTrackingPdf(input, meta), fileName: trackingFileName('pdf', ctx.today()), contentType: 'application/pdf' };
  }

  return { list, options, person, exportFile, load, rowsOf };
}

export type TrainingTracking = ReturnType<typeof createTrainingTracking>;
