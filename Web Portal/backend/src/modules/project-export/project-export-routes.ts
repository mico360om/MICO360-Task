import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import type { AuditService } from '../audit/audit-service';
import type { ActivityRecord } from '../activity/activity-repository';
import type { PdfBrand } from '../companies/company-branding';
import { withoutHiddenBlockers } from '../activity/hidden-blockers';
import { HttpError, NotFoundError } from '../../lib/http-errors';
import { fileSlug } from '../../lib/export-format';
import { requestLang } from '../../lib/export-i18n';
import { readProjectPicture } from '../../lib/pdf-image';
import { buildProjectMeetingsOverview, type ProjectMeetingsData } from '../meetings/project-meetings';
import type { ProjectMeetingsCaps } from '../meetings/prisma-project-meetings';
import type { ProjectHealthDetail } from '../project-health/health-service';
import type { InspectionListItem } from '../inspections/inspection-views';
import type { ProjectKpis } from '../kpis/kpi-service';
import { MAX_PICTURES, isPicture, readPdfPicture, type PictureReader, type ProjectTaskExportData, type ProjectTasksSource, type TaskExportLink } from '../tasks/task-export';
import { MAX_FILE_PICTURES, MAX_PROJECT_ACTIVITY, MAX_TASKS_IN_FULL, MAX_TASKS_LISTED, MAX_TASK_ACTIVITY, MEETING_LIMITS, type ProjectExportData } from './project-export';
import type { ProjectExportSource } from './project-export-source';
import type { RenderProjectPdf } from './project-pdf-run';
import { closedSignal } from '../../lib/pdf-worker';

export interface ProjectExportRouteDeps {
  guard: AuthGuard;
  source: ProjectExportSource;
  tasks: ProjectTasksSource;
  /** Reads what the file needs once it is its turn, and lays it out away from the server's main thread (project-pdf-run.ts). */
  render: RenderProjectPdf;
  /** Who may see a project (as GET /projects/:id); undefined leaves the route open (unit tests). */
  canViewProject?: (userId: string, roles: string[], projectId: string) => Promise<boolean>;
  /** Who may see a task or a meeting: linked ones the reader can't open are never named. */
  canViewTask?: (userId: string, roles: string[], taskId: string) => Promise<boolean>;
  canViewMeeting?: (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
  /** The project's meetings, at most so many (absent: none here). */
  meetings?: (projectId: string, from: Date, to: Date, most: ProjectMeetingsCaps) => Promise<ProjectMeetingsData>;
  /** The project's latest activity, newest first (absent: none here). */
  recentActivity?: (projectId: string, limit: number) => Promise<ActivityRecord[]>;
  userName?: (userId: string) => Promise<string | null>;
  timeZone: string;
  readAttachment?: PictureReader['read'];
  pictureThumbnail?: PictureReader['thumbnail'];
  readProjectImage?: (imageUrl: string) => Promise<Buffer | null>;
  printableProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  fitProjectImage?: (raw: Buffer) => Promise<Buffer | null>;
  pdfBrand?: (projectId: string) => Promise<PdfBrand>;
  audit?: Pick<AuditService, 'record'>;
  /** Files per person a minute (default 5): each takes real work to make. */
  filesPerMinute?: number;
  /** How long reading attached pictures may take in all; the ones left are listed by name. */
  picturesTimeMs?: number;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY_MS = 86_400_000;
const CHECK_AT_ONCE = 10;
const PICTURES_AT_ONCE = 4;

/** What GET /projects/:id answers, as far as the PDF reads it. */
interface ProjectWire {
  id: string;
  code: string;
  number: string | null;
  name: string;
  description: string | null;
  notes: string | null;
  clientName: string | null;
  status: string;
  priority: string;
  color: string | null;
  icon: string | null;
  imageUrl: string | null;
  startDate: string | null;
  targetDate: string | null;
  createdAt: string;
  companies?: Array<{ name: string }>;
  departments?: Array<{ name: string }>;
}

/** Yes/no questions about ids, each asked once and at most ten at a time. */
function asker(ask: (id: string) => Promise<boolean>) {
  const known = new Map<string, Promise<boolean>>();
  const one = (id: string) => {
    let answer = known.get(id);
    if (!answer) known.set(id, (answer = ask(id).catch(() => false)));
    return answer;
  };
  return {
    one,
    async all(ids: Iterable<string>): Promise<Set<string>> {
      const list = [...new Set(ids)];
      const yes = new Set<string>();
      for (let i = 0; i < list.length; i += CHECK_AT_ONCE) {
        const batch = list.slice(i, i + CHECK_AT_ONCE);
        const answers = await Promise.all(batch.map(one));
        batch.forEach((id, j) => answers[j] && yes.add(id));
      }
      return yes;
    },
  };
}

/**
 * The tasks with their attached pictures read, every task's first picture before any task's second, until the file
 * has `most` or the time is up. The rest stay in the files list by name; how many is said in the file.
 */
export async function withProjectPictures(tasks: ProjectTaskExportData[], reader: PictureReader, limits: { most: number; timeMs: number }): Promise<{ tasks: ProjectTaskExportData[]; leftOut: number }> {
  const pictures = tasks.map((t) => t.attachments.flatMap((a, i) => (isPicture(a.mimeType) ? [i] : [])));
  const all = pictures.reduce((n, p) => n + p.length, 0);
  const turns: Array<[task: number, file: number]> = [];
  for (let round = 0; round < MAX_PICTURES && turns.length < limits.most; round++) {
    pictures.forEach((files, t) => files[round] !== undefined && turns.length < limits.most && turns.push([t, files[round]!]));
  }
  const read = new Map<string, Buffer | null>();
  const until = Date.now() + limits.timeMs;
  let next = 0;
  const work = async () => {
    while (next < turns.length && Date.now() < until) {
      const [t, f] = turns[next++]!;
      read.set(`${t}:${f}`, await readPdfPicture(tasks[t]!.attachments[f]!.storageKey, reader).catch(() => null));
    }
  };
  await Promise.all(Array.from({ length: PICTURES_AT_ONCE }, work));
  return {
    tasks: tasks.map((t, ti) => ({ ...t, attachments: t.attachments.map((a, fi) => (read.has(`${ti}:${fi}`) ? { ...a, picture: read.get(`${ti}:${fi}`) ?? null } : a)) })),
    leftOut: all - read.size,
  };
}

/**
 * GET /projects/:id/export.pdf — the whole project as one PDF, for anyone who can see the project (a client account
 * is refused by the guard's route table). The project, its team, health, inspections and KPIs are asked of the page's
 * own routes as this person (as page-pdfs does), so the file can hold nothing the page wouldn't show them; tasks are cut
 * down as in a task's own PDF: a linked task or meeting they can't open is not named.
 */
export async function registerProjectExportRoutes(app: FastifyInstance, deps: ProjectExportRouteDeps): Promise<void> {
  const perMinute = deps.filesPerMinute ?? 5;
  const made = new Map<string, number[]>();
  const busy = new Set<string>();

  /** One file at a time per person, and so many a minute. */
  function allow(userId: string) {
    if (busy.has(userId)) throw new HttpError('Your last project PDF is still being made. Please wait for it to finish.', 'EXPORT_BUSY', 429);
    const at = Date.now();
    for (const [k, v] of made) if (!v.some((t) => at - t < 60_000)) made.delete(k);
    const recent = (made.get(userId) ?? []).filter((t) => at - t < 60_000);
    if (recent.length >= perMinute) throw new HttpError('Too many PDFs in a minute. Please wait a moment and try again.', 'RATE_LIMITED', 429);
    made.set(userId, [...recent, at]);
  }

  /** A page's own data, asked as this person: undefined when it isn't theirs to see (or the site has no such page). */
  async function read<T>(req: FastifyRequest, path: string): Promise<T | undefined> {
    const headers = typeof req.headers.authorization === 'string' ? { authorization: req.headers.authorization } : {};
    const res = await app.inject({ method: 'GET', url: `${app.prefix}${path}`, headers });
    if (res.statusCode === 403 || res.statusCode === 404) return undefined;
    if (res.statusCode !== 200) throw new Error(`${path} answered ${res.statusCode}`);
    return (res.json() as { data: T }).data;
  }

  async function load(req: FastifyRequest, id: string): Promise<{ data: ProjectExportData; imageUrl: string | null }> {
    const user = req.user!;
    const roles = user.roles ?? [];
    const now = new Date();
    const unreadable: string[] = [];
    /** A part beside the tasks: when it fails, the file is made without it and says so. */
    const part = async <T>(name: string, get: () => Promise<T | undefined>): Promise<T | null> => {
      try {
        return (await get()) ?? null;
      } catch (err) {
        req.log.error({ err, projectId: id, part: name }, 'project PDF: a part could not be read');
        unreadable.push(name);
        return null;
      }
    };
    const [project, facts] = await Promise.all([read<ProjectWire>(req, `/projects/${id}`), deps.source.facts(id)]);
    if (!project || !facts) throw new NotFoundError('Project not found.');

    const { rows: taskRows, total: taskTotal } = await deps.source.taskRows(id, MAX_TASKS_LISTED);
    const [team, health, inspections, kpis, meetings, recent] = await Promise.all([
      part('Team', () => read<Array<{ firstName: string; lastName: string; username: string; role: string }>>(req, `/projects/${id}/members`)),
      part('Health', () => read<ProjectHealthDetail>(req, `/projects/${id}/health`)),
      part('Inspections', () => read<{ inspections: InspectionListItem[] }>(req, `/projects/${id}/inspections`)),
      part('Project KPIs', () => read<ProjectKpis>(req, `/kpis/projects/${id}`)),
      part('Meetings', async () => {
        // The Meetings tab's own check, then all of them (the tab reads some months).
        if (!deps.meetings || !(await read(req, `/projects/${id}/meetings-overview?view=glance`))) return undefined;
        const [found, totals] = await Promise.all([deps.meetings(id, new Date(0), new Date(now.getTime() + 3650 * DAY_MS), MEETING_LIMITS), deps.source.meetingTotals(id)]);
        return { overview: buildProjectMeetingsOverview(found, now, deps.timeZone), totals };
      }),
      part('Project activity', async () => {
        if (!deps.recentActivity) return undefined;
        const [rows, total] = await Promise.all([deps.recentActivity(id, MAX_PROJECT_ACTIVITY), deps.source.activityTotal(id)]);
        return { rows, total };
      }),
    ]);

    // The tasks in full, as this person may see them: this project's own tasks are theirs to see; any other is asked about.
    const own = new Set(taskRows.map((t) => t.id));
    const taskCheck = asker((taskId) => (own.has(taskId) || !deps.canViewTask ? Promise.resolve(true) : deps.canViewTask(user.id, roles, taskId)));
    const meetingCheck = asker((meetingId) => (deps.canViewMeeting ? deps.canViewMeeting(user.id, roles, meetingId) : Promise.resolve(true)));
    const full = await deps.tasks.loadMany(id, taskRows.slice(0, MAX_TASKS_IN_FULL).map((t) => t.id), MAX_TASK_ACTIVITY);
    const openMeetings = await meetingCheck.all(full.flatMap((t) => (t.meeting ? [t.meeting.id] : [])));
    const openTasks = await taskCheck.all(full.flatMap((t) => [...t.blockedBy, ...t.blocks].map((l) => l.id)));
    const visible = (links: TaskExportLink[]) => links.filter((l) => openTasks.has(l.id));
    const tasks: ProjectTaskExportData[] = [];
    for (const t of full) {
      tasks.push({
        ...t,
        meeting: t.meeting && !openMeetings.has(t.meeting.id) ? { id: t.meeting.id, title: null, startAt: null } : t.meeting,
        blockedBy: visible(t.blockedBy),
        blocks: visible(t.blocks),
        activity: await withoutHiddenBlockers(t.activity, taskCheck.one),
      });
    }
    const activity = recent ? await withoutHiddenBlockers(recent.rows, taskCheck.one) : [];
    const pictures = deps.readAttachment
      ? await withProjectPictures(tasks, { read: deps.readAttachment, thumbnail: deps.pictureThumbnail }, { most: MAX_FILE_PICTURES, timeMs: deps.picturesTimeMs ?? 40_000 })
      : { tasks, leftOut: 0 };

    const date = (s: string | null) => (s ? new Date(s) : null);
    return {
      imageUrl: project.imageUrl,
      data: {
        project: {
          name: project.name,
          code: project.code,
          number: project.number,
          color: project.color,
          icon: project.icon,
          clientName: project.clientName,
          status: project.status,
          priority: project.priority,
          startDate: date(project.startDate),
          targetDate: date(project.targetDate),
          createdAt: new Date(project.createdAt),
          description: project.description,
          notes: project.notes,
          owner: facts.owner,
          manager: facts.manager,
          createdBy: facts.createdBy,
          companies: (project.companies ?? []).map((c) => c.name),
          departments: (project.departments ?? []).map((x) => x.name),
          taskFields: facts.taskFields,
        },
        health,
        team: (team ?? []).map((m) => ({ name: [m.firstName, m.lastName].filter(Boolean).join(' ').trim() || m.username, manager: m.role === 'MANAGER' })).sort((a, b) => Number(b.manager) - Number(a.manager)),
        statuses: facts.statuses,
        taskRows,
        taskTotal,
        tasks: pictures.tasks,
        picturesLeftOut: pictures.leftOut,
        meetings,
        inspections: inspections?.inspections ?? null,
        kpis,
        activity: activity.map((a) => ({ at: a.createdAt, who: a.actor?.name ?? '—', task: a.task?.key ?? '', action: a.action, meta: a.meta })),
        activityTotal: recent?.total ?? 0,
        unreadable,
      },
    };
  }

  app.get('/projects/:id/export.pdf', { preHandler: deps.guard.authenticate }, async (req, reply) => {
    const { id } = req.params as { id?: string };
    const user = req.user!;
    if (typeof id !== 'string' || !ID.test(id)) throw new NotFoundError('Project not found.');
    if (deps.canViewProject && !(await deps.canViewProject(user.id, user.roles ?? [], id))) throw new NotFoundError('Project not found.');
    allow(user.id);
    busy.add(user.id);
    try {
      let of = { code: '', name: '', tasks: 0 };
      const pdf = await deps.render(async () => {
        const { data, imageUrl } = await load(req, id);
        of = { code: data.project.code, name: data.project.name, tasks: data.tasks.length };
        const [image, brand, lang, generatedBy] = await Promise.all([
          readProjectPicture(imageUrl, deps.readProjectImage, deps.printableProjectImage, deps.fitProjectImage),
          deps.pdfBrand ? deps.pdfBrand(id).catch(() => null) : null,
          requestLang(req),
          deps.userName ? deps.userName(user.id).catch(() => null) : null,
        ]);
        return {
          data: { ...data, project: { ...data.project, image } },
          ctx: { generatedAt: new Date(), timeZone: deps.timeZone, generatedBy, companyName: brand?.companyName ?? null, logo: brand?.logo ?? null, lang },
        };
      }, closedSignal(reply));
      await deps.audit?.record({
        userId: user.id,
        ip: req.ip ?? null,
        module: 'projects',
        action: 'project.exported',
        entityId: id,
        newValue: { format: 'pdf', tasks: of.tasks, bytes: pdf.length },
      });
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${fileSlug(`${of.code} ${of.name}`)}-project.pdf"`)
        .header('Cache-Control', 'no-store')
        .send(pdf);
    } finally {
      busy.delete(user.id);
    }
  });
}
