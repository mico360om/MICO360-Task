/**
 * AI for projects (lane B, Dec 2026) — the project page's Team update, Early warnings, Workload suggestions and Plan
 * from a sentence (design: docs/superpowers/specs/2026-12-16-ai-projects-design.md).
 *
 * Who: the Team update for anyone who can see the project; the rest for whoever runs it (its managers, company
 * Managers of its companies, administrators — canManageProject). A project the person can't see is a 404.
 *
 * Facts are read as the person: the project page's own routes (health, Next actions, the project, working time) are
 * asked with their session (app.inject), so they see exactly what the page shows them. Every change — a plan's tasks,
 * a new project, a review meeting, a handover — goes through the normal routes the same way, after the person's click.
 */
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { PdfBrand } from '../companies/company-branding';
import { COMPANY_HEADER } from '../companies/company-pick';
import type { AiJobRecord, NewAiJob } from '../ai-jobs/ai-job-store';
import { ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { dueDayKey, todayKey, zonedStartOfDay } from '../../lib/due-date';
import { shiftDay, zonedInstant, type WorkCalendar } from '../../lib/working-days';
import { pagePdfFileName, type PdfMeta } from '../page-pdfs/page-pdf-kit';
import type { AiProjectsSource } from './ai-projects-source';
import type { AiProjectSwitches } from './ai-projects-settings';
import { earlyWarnings, LOAD_WORKING_DAYS, type Warning } from './early-warnings';
import { balanceWorkload, type BalancePerson } from './workload-balance';
import { checkedReport, DONE_DAYS, DONE_LISTED, LATE_LISTED, NEXT_LISTED, plainStatus, statusText, type StatusFacts, type StatusReport } from './status-report';
import { plainPlan, planFrame, MAX_ITEMS } from './plan';
import { buildStatusPdf } from './status-pdf';
import { nudgeNotice, type Lang } from './lang';
import { referencedTaskRefs, workloadFirst } from './brief-answers';

export const NUDGE_TYPE = 'PROJECT_UPDATE_REQUEST';

export interface AiProjectsRouteDeps {
  guard: AuthGuard;
  source: AiProjectsSource;
  canViewProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  canManageProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  /** May plan a new project: administrators, company Managers, and anyone who runs a project. */
  mayPlanNew(userId: string, roles: string[]): Promise<boolean>;
  switches(): Promise<AiProjectSwitches>;
  /** The Workload page's daily limit. */
  dailyLimit(): Promise<number>;
  ai: {
    /** Is a chat model set up? */
    ready(): Promise<boolean>;
    /** Throws (429) when the person is over their AI limits. */
    checkLimits(userId: string): Promise<void>;
  };
  jobs: {
    enqueue(job: NewAiJob): Promise<{ job: AiJobRecord }>;
    get(id: string): Promise<AiJobRecord | null>;
    watch(kind: AiJobRecord['kind'], subjectId: string): Promise<void>;
  };
  notify(n: { userId: string; type: string; title: string; body?: string | null; entityType?: string | null; entityId?: string | null; projectId?: string | null }): Promise<unknown>;
  audit?: Pick<AuditService, 'record'>;
  pdfBrand?: (req: FastifyRequest, projectId: string | null) => Promise<PdfBrand>;
  userName?: (id: string) => Promise<string | null>;
  timeZone: string;
  now?: () => Date;
}

const id = z.string().min(1).max(191);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const line = z.string().max(400);
const reportSchema = z.object({ headline: line, progress: z.string().max(1200), risks: z.array(line).max(10), late: z.array(line).max(10), nextSteps: z.array(line).max(10) });
const nudgeSchema = z.object({ userIds: z.array(id).min(1).max(50), taskIds: z.array(id).max(200) });
const meetingSchema = z.object({ title: z.string().trim().min(1).max(200), date: day, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), minutes: z.number().int().min(15).max(240), attendeeIds: z.array(id).max(100) });
const moveSchema = z.object({ taskId: id, from: id, to: id, version: z.number().int().optional() });
const planSchema = z.object({ text: z.string().trim().min(3).max(1000), projectId: id.optional() });
const planItem = z.object({
  kind: z.enum(['milestone', 'task']),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(1000).nullable().optional(),
  start: day.nullable().optional(),
  due: day.nullable().optional(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
});
const saveSchema = z
  .object({
    projectId: id.optional(),
    newProject: z.object({ name: z.string().trim().min(1).max(200), code: z.string().trim().min(1).max(40) }).optional(),
    items: z.array(planItem).min(1).max(MAX_ITEMS),
  })
  .refine((b) => !!b.projectId !== !!b.newProject, 'Pick a project, or name a new one.');

const WHY: Record<string, string> = {
  overdue: 'late',
  approval: 'waiting for approval',
  blocking: 'others wait on it',
  'due-today': 'due today',
  urgent: 'urgent',
  'team-overdue': 'late',
  'team-blocked': 'blocked',
  unassigned: 'no one assigned',
  'blocked-status': 'blocked',
  'blocked-by': 'waiting on another task',
  'due-soon': 'due soon',
};

interface HealthWire {
  rag: 'GREEN' | 'AMBER' | 'RED';
  reasons: { text: string }[];
  completion: { mode: 'COUNT' | 'WEIGHT'; pct: number; total: number; done: number };
  timeUsedPct: number | null;
  risks: { level: 'RED' | 'AMBER'; title: string; detail: string }[];
  counts?: { open: number; overdue: number };
}
interface NextWire {
  items: { kind: string; reason: { code: string; days?: number }; task?: { id: string; key: string; title: string; dueDate: string | null; assignees: { id: string; name: string }[] } }[];
}
interface ProjectWire {
  id: string;
  name: string;
  code: string;
  number?: string | null;
  status: string;
  startDate?: string | null;
  targetDate?: string | null;
  archived?: boolean;
}

export async function registerAiProjectRoutes(app: FastifyInstance, deps: AiProjectsRouteDeps): Promise<void> {
  const { guard, source } = deps;
  const auth = { preHandler: guard.authenticate };
  const prefix = app.prefix;
  const now = () => deps.now?.() ?? new Date();
  const tz = deps.timeZone;
  const viewer = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });

  /** One of the server's own routes, asked as this person (their session and picked company); its refusal is ours. */
  async function ask<T>(req: FastifyRequest, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (typeof req.headers.authorization === 'string') headers.authorization = req.headers.authorization;
    if (typeof req.headers.cookie === 'string') headers.cookie = req.headers.cookie;
    const pick = req.headers[COMPANY_HEADER];
    if (typeof pick === 'string') headers[COMPANY_HEADER] = pick;
    const res = await app.inject({ method, url: `${prefix}${path}`, headers, ...(body !== undefined ? { payload: body as object } : {}) });
    let parsed: { data?: T; error?: { code?: string; message?: string } } | null = null;
    try {
      parsed = res.json();
    } catch {
      parsed = null;
    }
    if (res.statusCode >= 300 || !parsed || !('data' in parsed)) {
      throw new HttpError(parsed?.error?.message ?? 'That couldn’t be done.', parsed?.error?.code ?? 'REFUSED', res.statusCode >= 400 ? res.statusCode : 500);
    }
    return parsed.data as T;
  }

  const feature = async (name: keyof AiProjectSwitches) => {
    if (!(await deps.switches())[name]) throw new ForbiddenError('This AI feature is turned off in System Settings.');
  };
  async function visible(req: FastifyRequest): Promise<string> {
    const { id: projectId } = req.params as { id: string };
    const v = viewer(req);
    if (typeof projectId !== 'string' || !projectId || !(await deps.canViewProject(v.id, v.roles, projectId))) throw new NotFoundError('Project not found.');
    return projectId;
  }
  async function managed(req: FastifyRequest): Promise<string> {
    const projectId = await visible(req);
    const v = viewer(req);
    if (!(await deps.canManageProject(v.id, v.roles, projectId))) throw new ForbiddenError('Only the people who run this project can use this.');
    return projectId;
  }
  const langFor = async (userId: string): Promise<Lang> => (await source.people([userId]).catch(() => []))[0]?.lang ?? 'en';
  const record = (req: FastifyRequest, action: string, entityId: string, newValue: unknown) =>
    deps.audit?.record({ userId: req.user!.id, ip: req.ip ?? null, module: 'ai-projects', action, entityId, oldValue: null, newValue: newValue as never }).catch(() => undefined);

  /** Is the AI there for this person now? 'queued' (a job was added), 'off' (no model) or 'limit' (over their limits). */
  async function startJob(req: FastifyRequest, job: Omit<NewAiJob, 'requestedById'>): Promise<{ ai: 'queued' | 'off' | 'limit'; jobId: string | null }> {
    if (!(await deps.ai.ready().catch(() => false))) return { ai: 'off', jobId: null };
    try {
      await deps.ai.checkLimits(req.user!.id);
    } catch {
      return { ai: 'limit', jobId: null };
    }
    const { job: added } = await deps.jobs.enqueue({ ...job, requestedById: req.user!.id, watched: true });
    return { ai: 'queued', jobId: added.id };
  }

  async function calendarFor(req: FastifyRequest, projectId: string | null): Promise<WorkCalendar> {
    const today = todayKey(tz, now());
    const y = Number(today.slice(0, 4));
    const q = `from=${y - 1}-01-01&to=${y + 2}-12-31${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`;
    const wt = await ask<{ workingDays: number[]; daysOff: { day: string; name: string }[] }>(req, 'GET', `/working-time?${q}`).catch(() => null);
    return wt && Array.isArray(wt.workingDays) ? { workingDays: wt.workingDays, holidays: (wt.daysOff ?? []).map((d) => ({ day: d.day, name: d.name })) } : { workingDays: [0, 1, 2, 3, 4], holidays: [] };
  }

  // ── Who may use what, on this project ─────────────────────────────────────
  app.get('/projects/:id/ai/abilities', auth, async (req) => {
    const projectId = await visible(req);
    const v = viewer(req);
    const [sw, manage, ready] = await Promise.all([deps.switches(), deps.canManageProject(v.id, v.roles, projectId), deps.ai.ready().catch(() => false)]);
    return { data: { status: sw.status, warnings: sw.warnings && manage, workload: sw.workload && manage, plan: sw.plan && manage, ai: ready, manage } };
  });

  app.get('/ai-projects/abilities', auth, async (req) => {
    const v = viewer(req);
    const [sw, may, ready] = await Promise.all([deps.switches(), deps.mayPlanNew(v.id, v.roles), deps.ai.ready().catch(() => false)]);
    return { data: { plan: sw.plan && may, ai: ready } };
  });

  // ── 5 · Team update ───────────────────────────────────────────────────────
  async function statusFacts(req: FastifyRequest, projectId: string): Promise<StatusFacts> {
    const enc = encodeURIComponent(projectId);
    const at = now();
    const [project, health, next, done] = await Promise.all([
      ask<ProjectWire>(req, 'GET', `/projects/${enc}`),
      ask<HealthWire>(req, 'GET', `/projects/${enc}/health`),
      ask<NextWire>(req, 'GET', `/projects/${enc}/next-actions`),
      source.doneLately(projectId, new Date(at.getTime() - DONE_DAYS * 86_400_000)),
    ]);
    const tasks = next.items.filter((i) => i.kind === 'task' && i.task);
    const late = tasks
      .filter((i) => i.reason.code === 'overdue')
      .map((i) => ({ key: i.task!.key, title: i.task!.title, daysLate: i.reason.days ?? 0, people: i.task!.assignees.map((a) => a.name) }))
      .sort((a, b) => b.daysLate - a.daysLate);
    return {
      today: todayKey(tz, at),
      project: { id: project.id, name: project.name, code: project.code, number: project.number ?? null, status: project.status, startDate: dueDayKey(project.startDate ?? null, tz), targetDate: dueDayKey(project.targetDate ?? null, tz) },
      rag: health.rag,
      reasons: health.reasons.map((r) => r.text),
      completion: { pct: health.completion.pct, done: health.completion.done, total: health.completion.total, mode: health.completion.mode },
      open: health.counts?.open ?? health.completion.total - health.completion.done,
      overdue: health.counts?.overdue ?? late.length,
      timeUsedPct: health.timeUsedPct,
      risks: health.risks.map((r) => ({ level: r.level, title: r.title, detail: r.detail })),
      late: late.slice(0, LATE_LISTED),
      next: tasks
        .filter((i) => i.reason.code !== 'overdue')
        .slice(0, NEXT_LISTED)
        .map((i) => ({ key: i.task!.key, title: i.task!.title, due: i.task!.dueDate ? i.task!.dueDate.slice(0, 10) : null, why: WHY[i.reason.code] ?? 'next' })),
      doneLately: done.slice(0, DONE_LISTED),
    };
  }

  app.post('/projects/:id/ai/status', auth, async (req) => {
    await feature('status');
    const projectId = await visible(req);
    const lang = await langFor(req.user!.id);
    const facts = await statusFacts(req, projectId);
    const report = plainStatus(facts, lang);
    const started = await startJob(req, { kind: 'project-status', subjectId: `${projectId}:${req.user!.id}`, input: { facts, lang } as unknown as Record<string, unknown> });
    return { data: { facts, report, text: statusText(report, facts, lang), lang, aiParts: 0, ...started } };
  });

  app.get('/ai-projects/jobs/:jobId', auth, async (req) => {
    const { jobId } = req.params as { jobId: string };
    const job = await deps.jobs.get(jobId);
    if (!job || job.requestedById !== req.user!.id || (job.kind !== 'project-status' && job.kind !== 'project-plan')) throw new NotFoundError('Not found.');
    if (job.status === 'QUEUED' || job.status === 'RUNNING') await deps.jobs.watch(job.kind, job.subjectId).catch(() => undefined);
    const base = { id: job.id, status: job.status, error: job.status === 'FAILED' ? job.error : null };
    if (job.status !== 'DONE') return { data: base };
    if (job.kind === 'project-status') {
      const input = job.input as unknown as { facts: StatusFacts; lang: Lang };
      const result = job.result as { report: StatusReport; aiParts: number };
      return { data: { ...base, report: result.report, aiParts: result.aiParts, text: statusText(result.report, input.facts, input.lang) } };
    }
    return { data: { ...base, draft: (job.result as { draft: unknown }).draft } };
  });

  app.post('/projects/:id/ai/status.pdf', auth, async (req, reply) => {
    await feature('status');
    const projectId = await visible(req);
    const { report, ai } = z.object({ report: reportSchema, ai: z.boolean().optional() }).parse(req.body);
    const lang = await langFor(req.user!.id);
    // The figures are read again: whatever the page sends, the PDF says only numbers the project holds now.
    const facts = await statusFacts(req, projectId);
    const checked = checkedReport(report, facts, lang);
    const meta: PdfMeta = {
      generatedAt: now(),
      timeZone: tz,
      generatedBy: (await deps.userName?.(req.user!.id).catch(() => null)) ?? null,
      company: deps.pdfBrand ? await deps.pdfBrand(req, projectId).catch(() => null) : null,
    };
    const pdf = buildStatusPdf(checked, facts, meta, { lang, ai: !!ai });
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${pagePdfFileName(`Team update ${facts.project.code}`, facts.today)}"`)
      .header('Cache-Control', 'no-store')
      .send(pdf);
  });

  // ── 6 · Early warnings ────────────────────────────────────────────────────
  async function loadsOf(people: { id: string; name: string }[]): Promise<BalancePerson[]> {
    const at = now();
    const today = todayKey(tz, at);
    const end = shiftDay(today, Math.ceil((LOAD_WORKING_DAYS * 7) / 5));
    const counts = await source.openDueCounts(people.map((p) => p.id), zonedStartOfDay(today, tz), zonedStartOfDay(end, tz));
    const limit = (await deps.dailyLimit()) * LOAD_WORKING_DAYS;
    return people.map((p) => ({ id: p.id, name: p.name, due: counts.get(p.id) ?? 0, limit }));
  }

  async function projectView(projectId: string) {
    const facts = await source.project(projectId, now(), tz);
    if (!facts) throw new NotFoundError('Project not found.');
    const ids = [...new Set([...facts.teamIds, ...facts.managerIds, ...facts.tasks.flatMap((t) => t.assigneeIds)])];
    const people = await source.people(ids);
    const names = new Map(people.map((p) => [p.id, p.name]));
    return { facts, people, names };
  }

  app.get('/projects/:id/ai/warnings', auth, async (req) => {
    await feature('warnings');
    const projectId = await managed(req);
    const { facts, people, names } = await projectView(projectId);
    const team = people.filter((p) => facts.teamIds.includes(p.id));
    const loads = await loadsOf(team);
    const warnings: Warning[] = earlyWarnings(
      { projectStatus: facts.status, idleDays: facts.idleDays, managerIds: facts.managerIds, tasks: facts.tasks, loads: loads.map((l) => ({ userId: l.id, due: l.due, limit: l.limit })) },
      (uid) => names.get(uid) ?? 'Someone',
      await langFor(req.user!.id),
    );
    // Speed (Dec 2026): only the tasks the warnings and their actions point to (not every task of the project).
    const taskRefs = referencedTaskRefs(warnings, facts.tasks);
    return { data: { warnings, people: Object.fromEntries(names), tasks: taskRefs } };
  });

  app.post('/projects/:id/ai/warnings/nudge', auth, async (req) => {
    await feature('warnings');
    const projectId = await managed(req);
    const body = nudgeSchema.parse(req.body);
    const { facts, people } = await projectView(projectId);
    const onTeam = new Set([...facts.teamIds, ...facts.tasks.flatMap((t) => t.assigneeIds)]);
    const userIds = [...new Set(body.userIds)].filter((u) => onTeam.has(u) && u !== req.user!.id);
    const tasks = facts.tasks.filter((t) => body.taskIds.includes(t.id));
    if (!userIds.length) throw new ValidationError('Pick someone on this project.');
    const by = (await deps.userName?.(req.user!.id).catch(() => null)) ?? 'Your project manager';
    const langs = new Map(people.map((p) => [p.id, p.lang]));
    for (const userId of userIds) {
      const mine = tasks.filter((t) => t.assigneeIds.includes(userId));
      const keys = (mine.length ? mine : tasks).map((t) => t.key);
      const n = nudgeNotice(langs.get(userId) ?? 'en', { by, project: facts.name, keys });
      await deps.notify({ userId, type: NUDGE_TYPE, title: n.title, body: n.body, entityType: 'project', entityId: projectId, projectId });
    }
    await record(req, 'warning.nudge', projectId, { note: 'Asked for an update (early warning)', userIds, taskIds: tasks.map((t) => t.id) });
    return { data: { notified: userIds.length } };
  });

  app.post('/projects/:id/ai/warnings/meeting', auth, async (req) => {
    await feature('warnings');
    const projectId = await managed(req);
    const body = meetingSchema.parse(req.body);
    const { facts } = await projectView(projectId);
    const onTeam = new Set([...facts.teamIds, ...facts.managerIds]);
    const attendees = [...new Set(body.attendeeIds)].filter((u) => onTeam.has(u) && u !== req.user!.id);
    const startAt = zonedInstant(body.date, body.time, tz);
    const endAt = new Date(startAt.getTime() + body.minutes * 60_000);
    const meeting = await ask<{ id: string }>(req, 'POST', '/meetings', {
      title: body.title,
      description: 'Set up from an early warning on the project page.',
      projectId,
      status: 'SCHEDULED',
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      timeZone: tz,
      attendees: attendees.map((userId) => ({ userId })),
    });
    await record(req, 'warning.meeting', projectId, { note: 'Review meeting from an early warning', meetingId: meeting.id });
    return { data: { meetingId: meeting.id } };
  });

  // ── 7 · Workload suggestions ──────────────────────────────────────────────
  app.get('/projects/:id/ai/workload', auth, async (req) => {
    await feature('workload');
    const projectId = await managed(req);
    const q = z
      .object({ away: id.optional(), until: day.optional(), focus: id.optional(), tasks: z.string().max(5000).optional(), first: z.coerce.number().int().min(1).max(500).optional() })
      .parse(req.query ?? {});
    const { facts, people } = await projectView(projectId);
    const team = people.filter((p) => facts.teamIds.includes(p.id));
    const loads = await loadsOf(team);
    const balance = balanceWorkload(loads, facts.tasks, {
      away: q.away && q.until ? { userId: q.away, until: q.until } : null,
      focus: q.focus ? { userId: q.focus, taskIds: (q.tasks ?? '').split(',').filter(Boolean) } : null,
    }, await langFor(req.user!.id));
    return { data: { ...workloadFirst(balance, q.first ?? null), team: loads.map((l) => ({ id: l.id, name: l.name, due: l.due, limit: l.limit })), windowDays: LOAD_WORKING_DAYS } };
  });

  app.post('/projects/:id/ai/workload/apply', auth, async (req) => {
    await feature('workload');
    const projectId = await managed(req);
    const body = moveSchema.parse(req.body);
    const { facts } = await projectView(projectId);
    const task = facts.tasks.find((t) => t.id === body.taskId);
    if (!task) throw new NotFoundError('That task isn’t open in this project any more.');
    if (!task.assigneeIds.includes(body.from)) throw new HttpError('That task has changed hands since the suggestion. Refresh the suggestions.', 'SUGGESTION_STALE', 409);
    if (!facts.teamIds.includes(body.to)) throw new ValidationError('Pick someone on this project’s team.');
    const assignees = await ask<unknown>(req, 'POST', `/tasks/${encodeURIComponent(body.taskId)}/assignees/swap`, { from: body.from, to: body.to, ...(body.version !== undefined ? { expectedVersion: body.version } : {}) });
    await record(req, 'workload.moved', body.taskId, { note: 'Moved after a workload suggestion', projectId, from: body.from, to: body.to });
    return { data: { assignees } };
  });

  app.post('/projects/:id/ai/workload/decline', auth, async (req) => {
    await feature('workload');
    const projectId = await managed(req);
    const body = moveSchema.parse(req.body);
    await record(req, 'workload.declined', body.taskId, { note: 'Workload suggestion declined', projectId, from: body.from, to: body.to });
    return { data: { ok: true } };
  });

  // ── 8 · Plan from a sentence ──────────────────────────────────────────────
  async function mayPlan(req: FastifyRequest, projectId: string | undefined): Promise<void> {
    await feature('plan');
    const v = viewer(req);
    if (projectId) {
      if (!(await deps.canViewProject(v.id, v.roles, projectId))) throw new NotFoundError('Project not found.');
      if (!(await deps.canManageProject(v.id, v.roles, projectId))) throw new ForbiddenError('Only the people who run this project can plan it.');
    } else if (!(await deps.mayPlanNew(v.id, v.roles))) {
      throw new ForbiddenError('Planning a new project is for administrators, Managers and project managers.');
    }
  }

  app.post('/ai-projects/plan', auth, async (req) => {
    const body = planSchema.parse(req.body);
    await mayPlan(req, body.projectId);
    const lang = await langFor(req.user!.id);
    const calendar = await calendarFor(req, body.projectId ?? null);
    const frame = planFrame(body.text, todayKey(tz, now()), calendar);
    const draft = plainPlan(frame, calendar, lang);
    const started = await startJob(req, { kind: 'project-plan', subjectId: `plan:${req.user!.id}`, input: { text: body.text, frame, calendar, lang } as unknown as Record<string, unknown> });
    return { data: { draft, lang, ...started } };
  });

  app.post('/ai-projects/plan/save', auth, async (req) => {
    const body = saveSchema.parse(req.body);
    await mayPlan(req, body.projectId);
    let projectId = body.projectId;
    if (body.newProject) {
      const created = await ask<{ id: string }>(req, 'POST', '/projects', { name: body.newProject.name, code: body.newProject.code, description: 'Planned with AI.' });
      projectId = created.id;
      await record(req, 'plan.project', projectId, { note: 'Planned with AI (new project)', name: body.newProject.name });
    }
    const enc = encodeURIComponent(projectId!);
    const columns = await ask<{ id: string; category: string; enabled?: boolean }[]>(req, 'GET', `/projects/${enc}/columns`);
    const column = columns.find((c) => c.category === 'TODO' && c.enabled !== false) ?? columns.find((c) => c.category !== 'DONE' && c.enabled !== false) ?? columns[0];
    if (!column) throw new ValidationError('This project has no board column to put tasks in.');
    const created: string[] = [];
    const failed: { title: string; message: string }[] = [];
    for (const item of body.items) {
      try {
        const t = await ask<{ id: string }>(req, 'POST', '/tasks', {
          title: item.title,
          ...(item.description ? { description: item.description } : {}),
          projectId,
          columnId: column.id,
          priority: item.priority ?? 'NORMAL',
          ...(item.start ? { startDate: item.start } : {}),
          ...(item.due ? { dueDate: item.due } : {}),
          isMilestone: item.kind === 'milestone',
        });
        created.push(t.id);
      } catch (err) {
        failed.push({ title: item.title, message: err instanceof Error ? err.message : 'Not saved.' });
      }
    }
    await record(req, 'plan.saved', projectId!, { note: 'Planned with AI', taskIds: created, milestones: body.items.filter((i) => i.kind === 'milestone').length, failed: failed.length });
    return { data: { projectId, created: created.length, taskIds: created, failed } };
  });
}

