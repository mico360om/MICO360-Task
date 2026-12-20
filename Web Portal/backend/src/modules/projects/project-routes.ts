import { healthCardsIn } from '../project-health/health-lang';
import { readerLang } from '../../lib/reader-sentences';
import type { Lang } from '../../lib/i18n-core';
import type { ManagerViewLookup } from '../auth/manager-view';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ProjectService } from './project-service';
import type { AuthGuard } from '../auth/auth-guard';
import type { ProjectAuthz } from './project-authz';
import type { ProjectRecord } from './project-repository';
import type { ProjectNotices } from './project-notices';
import type { AuditService } from '../audit/audit-service';
import type { AttachmentStorage } from '../tasks/attachment-repository';
import type { ActivityService } from '../activity/activity-service';
import type { OnProjectAudienceChanged, ProjectCompanies } from '../companies/project-companies';
import { storeImageUpload } from '../../lib/image-upload';
import { removeStoredFile } from '../../lib/stored-files';
import { ForbiddenError, ValidationError } from '../../lib/http-errors';
import { computeProjectProgress, type ProgressTask } from './project-progress';
import { buildProjectOverview, type ProjectOverviewSource } from './project-overview';
import { defaultCompanyTimeZone } from '../tasks/task-status';
import { idString, longText, requiredText, shortText } from '../tasks/validation';
import { CODE_PATTERN, CODE_RULE, HEX_COLOR, PROJECT_ICONS, normalizeCode } from './project-icons';
import { NO_PICK, type PickOf } from '../companies/company-pick';
import type { ProjectHealthService } from '../project-health/health-service';
import { WEIGHT_MAX, WEIGHT_MIN } from '../project-health/completion';

/** Project pictures: what the web app's cropper sends, with room for a logo uploaded as is. */
export const PROJECT_IMAGE_RULES = {
  allowedMime: ['image/png', 'image/jpeg', 'image/webp'],
  typeMessage: 'Use a PNG, JPG or WebP image.',
  contentMessage: 'This file isn’t a real PNG, JPG or WebP picture — it may be damaged or renamed.',
  maxBytes: 2 * 1024 * 1024,
  minSide: 16,
  maxSide: 4096,
};

/** '/uploads/<key>' → '<key>' (only for files this server stored). */
const storedKey = (url: string | null | undefined) => (url && url.startsWith('/uploads/') ? url.slice('/uploads/'.length) : null);

const statusEnum = z.enum(['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED']);
const priorityEnum = z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']);

const WEIGHT_RULE = `A default weight is ${WEIGHT_MIN} to ${WEIGHT_MAX} points.`;
const projectWeight = z.number().int(WEIGHT_RULE).min(WEIGHT_MIN, WEIGHT_RULE).max(WEIGHT_MAX, WEIGHT_RULE);

/** A new project as asked for (also the project part of "make a project from a template"). */
export const createSchema = z.object({
  code: z.string().max(40).transform(normalizeCode).refine((c) => CODE_PATTERN.test(c), CODE_RULE),
  // The project's own number (e.g. the client's job number): free text, up to 40 characters; empty = none.
  number: z.string().trim().max(40, 'A project number has at most 40 characters.').transform((n) => n || null).nullable().optional(),
  name: requiredText,
  description: longText.optional(),
  clientName: shortText.optional(),
  // The named manager: an administrator's to set or clear (null); others may only leave it as it is.
  managerId: idString.nullable().optional(),
  ownerId: idString.nullable().optional(),
  status: statusEnum.optional(),
  priority: priorityEnum.optional(),
  color: z.string().trim().regex(HEX_COLOR, 'Use a colour like #8B1E1E.').optional(),
  icon: z.enum(PROJECT_ICONS).nullable().optional(),
  notes: longText.optional(),
  // Task settings. Missing on create = what every project starts with; missing on update = unchanged
  // (older apps, including the Android app, send project updates without them).
  carryForward: z.boolean().optional(),
  defaultDueToday: z.boolean().optional(),
  /** "New tasks in this project need approval": ticks the box on its new tasks. */
  newTasksNeedApproval: z.boolean().optional(),
  // 1.23.5: "Count completion by: Number of tasks | Weight", and a task's weight by priority when it has
  // none of its own (1–10 points; the live database keeps anything, so the server checks).
  completionMode: z.enum(['COUNT', 'WEIGHT']).optional(),
  weightUrgent: projectWeight.optional(),
  weightHigh: projectWeight.optional(),
  weightNormal: projectWeight.optional(),
  weightLow: projectWeight.optional(),
  // New projects only: the people put on its team at once (the creator and the owner join anyway).
  memberIds: z.array(idString).max(500).optional(),
  // companies: its companies, the first its main company (absent on create: the picked company, else
  // the creator's primary one, else the site's only one; absent on update: unchanged).
  companyIds: z.array(idString).min(1).max(20).optional(),
});
const updateSchema = createSchema.partial().omit({ code: true, memberIds: true });

/** What a refused change says (the project's other members see it; outsiders get a 404). */
export const CHANGE_REFUSED = 'Only this project’s owner, its managers or an administrator can change it.';

export interface ProjectRouteDeps {
  /** Arabic version: a person's language (health reasons on the cards). */
  langOf?: (userId: string) => Promise<Lang>;
  projectService: ProjectService;
  guard: AuthGuard;
  /** Lists a project's tasks (with column category) so progress can be computed. */
  listProjectTasks?: (projectId: string) => Promise<ProgressTask[]>;
  /** Company time zone for "overdue" in progress (defaults to COMPANY_TIMEZONE). */
  timeZone?: string;
  /** The projects list's figures (counts, next due day, team) in grouped queries; enables GET /projects/overview. */
  overview?: ProjectOverviewSource;
  /** Records important project changes to the audit log. */
  audit?: AuditService;
  /** File storage for project images; when absent, the image upload endpoint is disabled. */
  storage?: AttachmentStorage;
  imageMaxBytes?: number;
  /** 1.23.39 Upload folders: the company a project's picture is kept under (null: shared). */
  companyOfProject?: (projectId: string) => Promise<string | null>;
  /**
   * Who may change a project (its owner, named manager or MANAGER members, and admins). Without it,
   * only administrators may.
   */
  authz?: ProjectAuthz;
  /** Tells the owner and the team of a new project that they're on it. */
  notices?: ProjectNotices;
  /** companies: each project's companies, main company and archived state in its payload. */
  companies?: Pick<ProjectCompanies, 'facts'>;
  /** companies: the picked company (a new project's default company). */
  pickOf?: PickOf;
  /** companies: the project's history line when its companies change. */
  activity?: Pick<ActivityService, 'record'>;
  /** companies: a project's companies changed, so who may see it may have (the realtime server re-checks). */
  onAudienceChanged?: OnProjectAudienceChanged;
  /**
   * 1.23.5 Project overview & health: each card's mark, reasons, completion, worst risk and accountable
   * person; a project edit or archive reads its health again.
   */
  health?: Pick<ProjectHealthService, 'cards' | 'changed'>;
  /** Manager View: the projects an administrator in Manager View runs (their `canManage`). Absent: none. */
  managerView?: Pick<ManagerViewLookup, 'runsProject' | 'runsAmong'>;
  /** Department Management (20 Dec 2026): each project's departments (A–Z) in its payload; absent: none sent. */
  departmentsOf?: (projectIds: string[], viewer: { id: string; roles: string[] }) => Promise<Map<string, Array<{ id: string; name: string; active: boolean; companyId: string | null }>>>;
}

export async function registerProjectRoutes(app: FastifyInstance, deps: ProjectRouteDeps): Promise<void> {
  const { projectService, guard } = deps;
  const logAudit = (req: FastifyRequest, action: string, entityId: string | null, newValue?: unknown) =>
    deps.audit?.record({ userId: req.user?.id ?? null, ip: req.ip ?? null, module: 'projects', action, entityId, newValue });
  // `managerView`: an administrator with Manager View on — they still SEE every project, but "may change it"
  // (canManage, and the project-settings routes the auth guard checks) only where they run it (manager-view.ts).
  const viewer = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [], managerView: req.user!.managerView === true });
  type Viewer = { id: string; roles: string[]; managerView?: boolean };
  const pickOf = deps.pickOf ?? NO_PICK;
  const isAdmin = (roles: string[]) => roles.includes('ADMIN');
  // Manager View: "may change it" = a project they run (the team rule, as the auth guard decides its settings routes).
  const canManage = (user: Viewer, projectId: string) =>
    user.managerView
      ? Promise.resolve(deps.managerView ? deps.managerView.runsProject(user.id, projectId) : false)
      : deps.authz
        ? deps.authz.canManageProject(user.id, user.roles, projectId)
        : Promise.resolve(isAdmin(user.roles));
  const manageable = async (user: Viewer, ids: string[]): Promise<Set<string>> =>
    user.managerView
      ? new Set(deps.managerView && ids.length ? await deps.managerView.runsAmong(user.id, ids) : [])
      : deps.authz
        ? deps.authz.manageableProjectIds(user.id, user.roles, ids)
        : new Set(isAdmin(user.roles) ? ids : []);
  /** companies: the projects with their companies, main company and archived state (when wired). */
  async function withCompanies<T extends { id: string }>(rows: T[], user: Viewer): Promise<T[]> {
    if (rows.length === 0) return rows;
    const withDepts = await withDepartments(rows, user);
    if (!deps.companies) return withDepts;
    const facts = await deps.companies.facts(rows.map((r) => r.id));
    return withDepts.map((r) => ({ ...r, ...facts.get(r.id) }));
  }
  /** Department Management: each project's departments ([] when none), shown to whoever can see the project. */
  async function withDepartments<T extends { id: string }>(rows: T[], user: Viewer): Promise<T[]> {
    if (!deps.departmentsOf || rows.length === 0) return rows;
    const of = await deps.departmentsOf(rows.map((r) => r.id), user);
    return rows.map((r) => ({ ...r, departments: of.get(r.id) ?? [] }));
  }
  /** A project as sent back: with whether the person asking may change it, and its companies. */
  const withCanManage = async (user: Viewer, project: ProjectRecord) => (await withCompanies([{ ...project, canManage: await canManage(user, project.id) }], user))[0]!;

  /**
   * The project, if the person asking may change it: hidden (404) from someone who can't even see
   * it, refused (403) for its other members.
   */
  async function projectToChange(req: FastifyRequest, id: string): Promise<ProjectRecord> {
    const user = viewer(req);
    const project = await projectService.getVisibleProject(id, user);
    if (!(await canManage(user, id))) throw new ForbiddenError(CHANGE_REFUSED);
    return project;
  }

  app.get('/projects', { preHandler: guard.authenticate }, async (req) => {
    // Employees see only projects they own/manage/belong to; admins see everything.
    const user = viewer(req);
    const projects = await projectService.listVisibleProjects(user, await pickOf(req));
    const can = await manageable(user, projects.map((p) => p.id));
    return { data: await withCompanies(projects.map((p) => ({ ...p, canManage: can.has(p.id) })), user) };
  });

  /** 1.23.5: the cards' health in one batch; a failure leaves the cards without it (logged), never the page without its projects. */
  async function cardHealth(req: FastifyRequest, ids: string[]) {
    if (!deps.health || ids.length === 0) return null;
    try {
      // Arabic version: the cards' health reasons in the reader's language.
      return healthCardsIn(await deps.health.cards(ids), await readerLang(req, deps.langOf));
    } catch (err) {
      req.log.error({ err }, 'project health for the Projects page failed');
      return null;
    }
  }

  // The Projects page: every project the caller may see, with only what its card shows — figures
  // (tasks done, open and overdue, the next due day, its last update), owner, up to four team faces
  // and the team's size, and whether it is the caller's — one request for the whole list, answered
  // by a fixed number of grouped queries.
  if (deps.overview) {
    app.get('/projects/overview', { preHandler: guard.authenticate }, async (req) => {
      const user = viewer(req);
      // 1.22: `?all=1` — an administrator's "Only my projects" unticked for this visit, past their
      // "Show my projects only" setting (it widens nothing for anyone else).
      const everyProject = (req.query as Record<string, unknown> | undefined)?.all === '1';
      const projects = await projectService.listVisibleProjects(user, await pickOf(req), { everyProject });
      const ownerIds = [...new Set(projects.map((p) => p.ownerId).filter((id): id is string => !!id))];
      const ids = projects.map((p) => p.id);
      const [rows, can, health] = await Promise.all([deps.overview!.load(ids, ownerIds), manageable(user, ids), cardHealth(req, ids)]);
      const items = await withDepartments(buildProjectOverview(projects, rows, { timeZone: deps.timeZone ?? defaultCompanyTimeZone(), viewerId: user.id, manageable: can }), user);
      // 1.23.5: each card's health (absent when it couldn't be worked out: never a mark that isn't true).
      return { data: health ? items.map((p) => (health.has(p.id) ? { ...p, health: health.get(p.id) } : p)) : items };
    });
  }

  // Is a code well formed and free (deleted projects keep theirs)? Asked while typing a new project —
  // which anyone signed in may create.
  app.get('/projects/code-check', { preHandler: guard.authenticate }, async (req) => {
    const { code } = z.object({ code: z.string().max(40) }).parse(req.query);
    return { data: await projectService.checkCode(code) };
  });

  app.get('/projects/:id', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    const user = viewer(req);
    return { data: await withCanManage(user, await projectService.getVisibleProject(id, user)) };
  });

  // Per-project progress/dashboard — available to any user who can see the project.
  if (deps.listProjectTasks) {
    app.get('/projects/:id/progress', { preHandler: guard.authenticate }, async (req) => {
      const { id } = req.params as { id: string };
      await projectService.getVisibleProject(id, { id: req.user!.id, roles: req.user!.roles ?? [] }); // 404 if missing or no access
      const tasks = await deps.listProjectTasks!(id);
      return { data: computeProjectProgress(tasks, new Date(), deps.timeZone) };
    });
  }

  // Anyone signed in may create a project. An employee owns it unless they pick someone else, and is
  // on its team as a manager either way (project-service: newProjectTeam).
  app.post('/projects', { preHandler: guard.authenticate }, async (req, reply) => {
    const user = viewer(req);
    const body = createSchema.parse(req.body);
    const { team, ...created } = await projectService.createProject({ ...body, createdById: user.id }, user, deps.pickOf ? await deps.pickOf(req) : null);
    await logAudit(req, 'project.create', created.id, { code: created.code, name: created.name, createdById: user.id, ownerId: created.ownerId, team });
    await deps.notices?.projectCreated({ actorId: user.id, project: created, userIds: team.map((m) => m.userId) });
    return reply.status(201).send({ data: await withCanManage(user, created) });
  });

  // Its owner, named manager or MANAGER members (or an admin) change its details, status and owner.
  app.put('/projects/:id', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    const user = viewer(req);
    await projectToChange(req, id);
    const body = updateSchema.parse(req.body);
    const { project, keptAsManagers, companies } = await projectService.editProject(id, body, user);
    deps.health?.changed(id); // 1.23.5: its completion mode, dates or people may have changed
    await logAudit(req, 'project.update', id, keptAsManagers.length ? { ...body, keptAsManagers } : body);
    // companies: a change of its companies is in the audit log and the project's history, and its audience is re-checked.
    if (companies) {
      await deps.audit?.record({
        userId: user.id,
        ip: req.ip ?? null,
        module: 'projects',
        action: 'project.companies',
        entityId: id,
        oldValue: { companyIds: companies.before, mainCompanyId: companies.mainBefore },
        newValue: { companyIds: companies.after, mainCompanyId: companies.after[0] ?? null },
      });
      try {
        await deps.activity?.record({
          projectId: id,
          taskId: null,
          userId: user.id,
          action: 'PROJECT_COMPANIES_CHANGED',
          meta: { added: companies.added.map((c) => c.name), removed: companies.removed.map((c) => c.name), main: companies.main?.name ?? null },
        });
      } catch {
        // The change itself is saved; a missing history line is not worth an error.
      }
      try {
        deps.onAudienceChanged?.(id);
      } catch {
        // Live updates are best effort: every request checks access again anyway.
      }
    }
    return { data: await withCanManage(user, project) };
  });

  /** Review fix #23: a picture nobody uses is deleted — tried again, then logged; never failing the request. */
  const dropPicture = async (req: FastifyRequest, key: string, what: string) => {
    if (deps.storage) await removeStoredFile(deps.storage, key, { logger: { warn: (m, c) => req.log.warn(c ?? {}, m) }, what });
  };

  // Upload / remove a project image (whoever may change the project, as for its other details).
  app.post('/projects/:id/image', { preHandler: guard.authenticate }, async (req) => {
    if (!deps.storage) throw new ValidationError('Uploads are not enabled.');
    const { id } = req.params as { id: string };
    const before = await projectToChange(req, id); // 404 if missing or hidden, 403 if not theirs to change
    const file = await req.file();
    if (!file) throw new ValidationError('No file uploaded.');
    const content = await file.toBuffer();
    const { url, storageKey } = await storeImageUpload(
      deps.storage,
      { filename: file.filename, mimeType: file.mimetype, content },
      { ...PROJECT_IMAGE_RULES, maxBytes: Math.min(PROJECT_IMAGE_RULES.maxBytes, deps.imageMaxBytes ?? PROJECT_IMAGE_RULES.maxBytes) },
      { companyId: deps.companyOfProject ? await deps.companyOfProject(id) : null, userId: req.user!.id, type: 'project-pictures' },
    );
    let updated;
    try {
      updated = await projectService.updateProject(id, { imageUrl: url });
    } catch (err) {
      // Review fix #23: the project couldn't be saved with it — the new file isn't left on disk.
      await dropPicture(req, storageKey, 'a project picture that could not be saved');
      throw err;
    }
    // The picture it replaces is no longer used anywhere.
    const old = storedKey(before.imageUrl);
    if (old) await dropPicture(req, old, 'a replaced project picture');
    await logAudit(req, 'project.image.set', id);
    return { data: await withCanManage(viewer(req), updated) };
  });

  app.delete('/projects/:id/image', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    const before = await projectToChange(req, id);
    const updated = await projectService.updateProject(id, { imageUrl: null });
    const old = storedKey(before.imageUrl);
    if (old) await dropPicture(req, old, 'a removed project picture');
    await logAudit(req, 'project.image.clear', id);
    return { data: await withCanManage(viewer(req), updated) };
  });

  // Archive (soft) — a first-class action instead of a raw status PUT (whoever may change the project).
  app.post('/projects/:id/archive', { preHandler: guard.authenticate }, async (req) => {
    const { id } = req.params as { id: string };
    await projectToChange(req, id);
    const archived = await projectService.archiveProject(id);
    deps.health?.changed(id);
    await logAudit(req, 'project.archive', id);
    return { data: await withCanManage(viewer(req), archived) };
  });

  // Deleting a project stays an administrator's alone.
  app.delete('/projects/:id', { preHandler: guard.requireRoles('ADMIN') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await projectService.deleteProject(id);
    await logAudit(req, 'project.delete', id);
    return reply.status(204).send();
  });
}
