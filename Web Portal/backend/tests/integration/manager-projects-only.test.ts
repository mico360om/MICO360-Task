import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaChatMemberLookup, createPrismaConversationRepository, createPrismaMessageRepository, createPrismaParticipantRepository, createPrismaReactionRepository } from '../../src/modules/chat/prisma-chat-repository';
import { createMessageService } from '../../src/modules/chat/message-service';
import { createPrismaFinalMinutesRepository } from '../../src/modules/meetings/final-minutes-repository';
import { createPrismaMicoAiData } from '../../src/modules/mico-ai/prisma-mico-ai-data';
import { createMicoAiTools } from '../../src/modules/mico-ai/mico-ai-tools';
import { createPrismaPreferences } from '../../src/modules/users/user-preferences';
import { createUserService } from '../../src/modules/users/user-service';
import { createPrismaUserRepository } from '../../src/modules/users/prisma-user-repository';
import { createCompanyAccess, type Viewer } from '../../src/modules/companies/company-access';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { buildCompanyWorld, dropCompanyWorld, sorted, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';

// Owner, 24 Dec 2026: a company Manager may turn "Show my projects only" on and off, as an administrator may.
// Cat is made a Manager (companies Alpha and Beta): they lead PA, PB and PAB, and are on the teams of PA and PB.
// With the setting on, their lists hold PA and PB; nothing they may open changes, and nothing is ever added.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
let w: CompanyWorld;
let api: CompanyApp;
let tools: ReturnType<typeof createMicoAiTools>;
let cat: Viewer;
let led: string[];
let own: string[];

const DAY = 86_400_000;
const dayKey = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
type Row = { id: string; projectId?: string | null };
const projectIdsOf = (rows: unknown) => sorted([...new Set((rows as Row[]).map((r) => r.projectId ?? r.id))]);
const idsOf = (rows: unknown) => sorted((rows as Row[]).map((r) => r.id));
const channels = (rows: unknown) =>
  sorted((rows as { conversation: { kind: string; projectId: string | null } }[]).filter((s) => s.conversation.kind === 'PROJECT').map((s) => s.conversation.projectId!));
const choose = (viewer: Viewer, on: boolean) => api.put(viewer, '/users/me/preferences', { myProjectsOnly: on });
const stored = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { myProjectsOnly: true } })).myProjectsOnly;

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  const { people, projects, tasks } = w;
  const role = async (name: string) => (await prisma.role.upsert({ where: { name }, update: {}, create: { name } })).id;
  await prisma.userRole.deleteMany({ where: { userId: people.cat } });
  await prisma.userRole.create({ data: { userId: people.cat, roleId: await role('MANAGER') } });
  cat = { id: people.cat, roles: ['MANAGER'] };
  led = sorted([projects.PA, projects.PB, projects.PAB]);
  own = sorted([projects.PA, projects.PB]);
  await prisma.task.updateMany({ where: { id: { in: Object.values(tasks) } }, data: { dueDate: new Date(`${dayKey(1)}T00:00:00.000Z`) } });
  await prisma.project.updateMany({ where: { id: { in: Object.values(projects) } }, data: { startDate: new Date(`${dayKey(-3)}T00:00:00.000Z`), targetDate: new Date(`${dayKey(30)}T00:00:00.000Z`) } });
  await prisma.task.updateMany({ where: { id: { in: [tasks.TA2, tasks.TAB1] } }, data: { needsApproval: true, approvalRequestedAt: new Date(), approvalRequestedById: people.ana } });
  // Cat's own task in PAB, a project they only lead.
  await prisma.taskAssignee.create({ data: { taskId: tasks.TAB1, userId: people.cat } });
  api = await buildCompanyApp(prisma, () => ({ userService: createUserService({ users: createPrismaUserRepository(prisma) }), userPreferences: createPrismaPreferences(prisma) }));
  const chat = createMessageService({
    conversations: createPrismaConversationRepository(prisma),
    participants: createPrismaParticipantRepository(prisma),
    messages: createPrismaMessageRepository(prisma),
    reactions: createPrismaReactionRepository(prisma),
    members: createPrismaChatMemberLookup(prisma),
  });
  tools = createMicoAiTools({
    data: createPrismaMicoAiData({
      prisma,
      projectAccess: api.deps.projectAccess!,
      meetingAccess: api.deps.meetingAccess!,
      conversationIdsFor: (userId) => chat.accessibleConversationIds(userId),
      finalMinutes: createPrismaFinalMinutesRepository(prisma),
    }),
    timeZone: 'Asia/Muscat',
  });
});

afterAll(async () => {
  await api?.close();
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('“Show my projects only” for a company Manager (24 Dec 2026)', () => {
  it('is off by default: every project of their companies, as before', async () => {
    expect(projectIdsOf(await api.get(cat, '/projects'))).toEqual(led);
    expect(projectIdsOf(await api.get(cat, '/tasks'))).toEqual(led);
    expect(channels(await api.get(cat, '/conversations'))).toEqual(led);
  });

  it('a Manager turns it on and off; an employee and a client are still refused, and may send it off', async () => {
    const on = await choose(cat, true);
    expect(on.statusCode, on.body).toBe(200);
    expect(await stored(cat.id)).toBe(true);
    expect((await choose(cat, false)).statusCode).toBe(200);
    expect(await stored(cat.id)).toBe(false);
    expect((await choose(w.as.ana, true)).statusCode).toBe(403);
    expect(await stored(w.people.ana)).toBe(false);
    expect((await choose(w.as.ana, false)).statusCode).toBe(200);
  });

  describe('with the setting on', () => {
    beforeAll(async () => void (await choose(cat, true)));
    afterAll(async () => void (await choose(cat, false)));

    it('Projects, tasks, approvals, activity, timeline and chat hold only their own projects', async () => {
      expect(projectIdsOf(await api.get(cat, '/projects'))).toEqual(own);
      expect(projectIdsOf(await api.get(cat, '/projects/overview'))).toEqual(own);
      expect(projectIdsOf(await api.get(cat, '/projects/overview?all=1'))).toEqual(led); // never PC (a company that isn't theirs)
      expect(projectIdsOf(await api.get(cat, '/tasks'))).toEqual(own);
      expect(idsOf(((await api.get(cat, '/tasks/approvals')) as { tasks: Row[] }).tasks)).toEqual([w.tasks.TA2]);
      expect(projectIdsOf(((await api.get(cat, `/timeline?from=${dayKey(-7)}&to=${dayKey(21)}`)) as { projects: Row[] }).projects)).toEqual(own);
      expect(channels(await api.get(cat, '/conversations'))).toEqual(own);
      expect(idsOf(await api.get(cat, '/meetings'))).toEqual(sorted([w.meetings.MA, w.meetings.MB]));
    });

    it('Management, Workload and Reports follow it', async () => {
      const overview = (await api.get(cat, '/management/overview')) as { projects: Row[]; myProjectsOnly: boolean };
      expect(projectIdsOf(overview.projects)).toEqual(own);
      expect(overview.myProjectsOnly).toBe(true);
      const load = (await api.get(cat, `/workload?week=${dayKey(0)}`)) as { scope: string; projects: Row[] };
      expect(load.scope).toBe('teams');
      expect(projectIdsOf(load.projects)).toEqual(own);
      expect(projectIdsOf(await api.get(cat, '/reports/projects'))).toEqual(own);
      // One of theirs the setting leaves out: an empty report, not "not found"; another company's stays not found.
      expect((await api.getRaw(cat, `/reports/projects?projectId=${w.projects.PAB}`)).statusCode).toBe(200);
      expect((await api.getRaw(cat, `/reports/projects?projectId=${w.projects.PC}`)).statusCode).toBe(404);
    });

    it('their own tasks always show, and a project opens by its link', async () => {
      expect(idsOf(await api.get(cat, '/tasks/mine'))).toEqual(sorted([w.tasks.TA2, w.tasks.TB2, w.tasks.TAB1]));
      expect((await api.getRaw(cat, `/projects/${w.projects.PAB}`)).statusCode).toBe(200);
      expect((await api.getRaw(cat, `/tasks/${w.tasks.TAB1}`)).statusCode).toBe(200);
      expect((await api.getRaw(cat, `/projects/${w.projects.PC}`)).statusCode).toBe(404);
    });

    it('with a picked company both apply', async () => {
      expect(projectIdsOf(await api.get(cat, '/projects', { 'x-company-id': w.companies.A }))).toEqual([w.projects.PA]);
      expect(projectIdsOf(await api.get(cat, '/tasks', { 'x-company-id': w.companies.B }))).toEqual([w.projects.PB]);
    });

    it('MICO AI answers from the same projects, their own tasks and action items included', async () => {
      const v = { userId: cat.id, roles: cat.roles, pick: null };
      const refs = async (name: string, args: Record<string, unknown>, type: string) =>
        sorted((await tools.run(v, name, args)).rows.flatMap((r) => (r.ref?.type === type ? [r.ref.id] : [])));
      expect(await refs('list_projects', {}, 'project')).toEqual(own);
      expect(await refs('search_tasks', {}, 'task')).toEqual(sorted([w.tasks.TA1, w.tasks.TA2, w.tasks.TB1, w.tasks.TB2, w.tasks.TAB1]));
      const meeting = await prisma.meeting.create({ data: { title: 'PAB meeting', projectId: w.projects.PAB, organizerId: w.people.ana, createdById: w.people.ana, startAt: new Date(), status: 'SCHEDULED' } });
      const item = (description: string, assigneeId: string) => ({ meetingId: meeting.id, projectId: w.projects.PAB, description, assigneeId, createdById: w.people.ana });
      await prisma.actionItem.createMany({ data: [item('cat action', cat.id), item('ben action', w.people.ben)] });
      const out = JSON.stringify(await tools.run(v, 'list_action_items', { from: dayKey(-1), to: dayKey(5) }));
      expect(out).toContain('cat action');
      expect(out).not.toContain('ben action');
    });

    it('the company rules module gives the same list, and object checks do not change', async () => {
      const access = createCompanyAccess(prisma);
      expect(sorted((await access.visibleProjectIds(cat, null))!)).toEqual(own);
      expect(await access.canSeeProject(cat, w.projects.PAB)).toBe(true);
      expect(await access.canSeeProject(cat, w.projects.PC)).toBe(false);
    });

    it('no administrator page opens with it', async () => {
      expect((await api.getRaw(cat, '/users')).statusCode).toBe(403);
    });
  });

  it('an administrator sets it for a Manager; it goes off when they become an employee', async () => {
    const boss = { id: w.people.admin, roles: ['ADMIN'] };
    expect((await api.put(boss, `/users/${cat.id}`, { myProjectsOnly: true })).statusCode).toBe(200);
    expect(await stored(cat.id)).toBe(true);
    expect((await api.put(boss, `/users/${cat.id}`, { roleNames: ['EMPLOYEE'] })).statusCode).toBe(200);
    expect(await stored(cat.id)).toBe(false);
    expect((await api.put(boss, `/users/${cat.id}`, { myProjectsOnly: true })).statusCode).toBe(403);
  });
});
