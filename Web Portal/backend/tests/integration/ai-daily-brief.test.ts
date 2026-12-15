import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaMicoAiData } from '../../src/modules/mico-ai/prisma-mico-ai-data';
import { createMicoAiTools } from '../../src/modules/mico-ai/mico-ai-tools';
import { createProjectAccess } from '../../src/modules/projects/project-access';
import { createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createMeetingAccess } from '../../src/modules/meetings/meeting-access';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { createPrismaFinalMinutesRepository } from '../../src/modules/meetings/final-minutes-repository';
import { briefFactsText, catchUpFactsOf, gatherBrief } from '../../src/modules/ai-daily/ai-daily-facts';
import { runBackfill } from './company-helpers';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL/MariaDB (TEST_DATABASE_URL) with migrations applied. Dec 2026 Morning brief and Catch me
// up over the real queries: a person's brief holds only their own work, their own meetings and others' changes on
// their projects — never a project they aren't on, even when a task there is assigned to them.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const TZ = 'Asia/Muscat';
const NOW = new Date('2026-12-16T05:00:00Z'); // 09:00 in Muscat
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const U = { admin: 'aid-admin', a: 'aid-amal', b: 'aid-badr' } as const;
const ids: Record<string, string> = {};

async function cleanup() {
  const users = await prisma.user.findMany({ where: { username: { in: Object.values(U) } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  const pids = (await prisma.project.findMany({ where: { code: { in: ['AIDA', 'AIDB'] } }, select: { id: true } })).map((p) => p.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: uids } } });
  await prisma.activity.deleteMany({ where: { userId: { in: uids } } });
  await prisma.comment.deleteMany({ where: { userId: { in: uids } } });
  await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.project.deleteMany({ where: { id: { in: pids } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: uids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

function deps() {
  const projectAccess = createProjectAccess({ projects: createPrismaProjectRepository(prisma), managers: createPrismaProjectManagerLookup(prisma) });
  const meetingAccess = createMeetingAccess({
    meetings: createPrismaMeetingRepository(prisma),
    projectAccess: { canViewProject: (u, r, p) => projectAccess.canViewProject(u, r, p), accessibleProjectIds: (u, r) => projectAccess.accessibleProjectIds(u, r) },
  });
  const data = createPrismaMicoAiData({ prisma, projectAccess, meetingAccess, conversationIdsFor: async () => [], finalMinutes: createPrismaFinalMinutesRepository(prisma) });
  return { data, tools: createMicoAiTools({ data, timeZone: TZ, now: () => NOW }), timeZone: TZ };
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const user = (username: string, firstName: string) => prisma.user.create({ data: { username, email: `${username}@mico360.test`, passwordHash: 'x', firstName, lastName: 'Test' } });
  const admin = await user(U.admin, 'Admin');
  const a = await user(U.a, 'Amal');
  const b = await user(U.b, 'Badr');
  const adminRole = await prisma.role.upsert({ where: { name: 'ADMIN' }, update: {}, create: { name: 'ADMIN' } });
  await prisma.userRole.create({ data: { userId: admin.id, roleId: adminRole.id } });
  Object.assign(ids, { admin: admin.id, a: a.id, b: b.id });

  const project = async (code: string, name: string, members: string[]) => {
    const p = await prisma.project.create({ data: { code, name, createdById: admin.id, members: { create: members.map((userId) => ({ userId })) } } });
    const todo = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
    const blocked = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'Blocked', category: 'BLOCKED', position: 1 } });
    return { p, todo, blocked };
  };
  const alpha = await project('AIDA', 'Contoso Tower', [a.id, b.id]);
  const beta = await project('AIDB', 'Fabrikam Secret', [b.id]);
  await runBackfill(prisma);

  const task = (key: string, title: string, pr: typeof alpha, extra: Record<string, unknown>, assignees: string[]) =>
    prisma.task.create({ data: { key, title, projectId: pr.p.id, columnId: pr.todo.id, createdById: admin.id, ...extra, assignees: { create: assignees.map((userId) => ({ userId })) } } });
  const late = await task('AIDA-1', 'Send the drawings', alpha, { dueDate: day('2026-12-14') }, [a.id]);
  await task('AIDA-2', 'Book the crane', alpha, { dueDate: day('2026-12-16') }, [a.id]);
  await task('AIDA-3', 'Waiting on permits', alpha, { columnId: alpha.blocked.id }, [a.id]);
  const secret = await task('AIDB-1', 'Secret pricing sheet', beta, { dueDate: day('2026-12-10') }, [a.id, b.id]);
  ids.late = late.id;
  ids.secret = secret.id;
  // Yesterday 19:00 Muscat: after the evening line (17:00), so overnight.
  await prisma.activity.create({ data: { taskId: late.id, projectId: alpha.p.id, userId: b.id, action: 'COMMENTED', createdAt: new Date('2026-12-15T15:00:00Z') } });
  await prisma.activity.create({ data: { taskId: secret.id, projectId: beta.p.id, userId: b.id, action: 'COMMENTED', createdAt: new Date('2026-12-15T16:00:00Z') } });
  // Amal's own change is not news to her.
  await prisma.activity.create({ data: { taskId: late.id, projectId: alpha.p.id, userId: a.id, action: 'COMMENTED', createdAt: new Date('2026-12-15T17:00:00Z') } });
  await prisma.comment.create({ data: { taskId: late.id, userId: b.id, body: 'The drawings need the 3rd floor too.' } });

  const meeting = (title: string, organizerId: string, projectId: string | null, startAt: string, attendees: string[], status = 'SCHEDULED') =>
    prisma.meeting.create({ data: { title, organizerId, createdById: organizerId, projectId, startAt: new Date(startAt), status: status as 'SCHEDULED', attendees: { create: attendees.map((userId) => ({ userId })) } } });
  await meeting('AID site walk', b.id, alpha.p.id, '2026-12-16T06:30:00Z', [a.id]);
  await meeting('AID Fabrikam pricing', b.id, beta.p.id, '2026-12-16T07:00:00Z', []);
  await meeting('AID cancelled', b.id, alpha.p.id, '2026-12-16T08:00:00Z', [a.id], 'CANCELLED');
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const viewer = (who: 'admin' | 'a' | 'b') => ({ userId: ids[who]!, roles: who === 'admin' ? ['ADMIN'] : ['EMPLOYEE'] });

describe('Morning brief and Catch me up over the database (integration)', () => {
  it('Amal’s brief: her late, due-today and blocked work, her meeting, Badr’s overnight change — nothing from Fabrikam', async () => {
    const f = await gatherBrief(deps(), viewer('a'), NOW);
    expect(f.day).toBe('2026-12-16');
    expect(f.overdue.map((t) => t.key)).toEqual(['AIDA-1']);
    expect(f.dueToday.map((t) => t.key)).toEqual(['AIDA-2']);
    expect(f.blocked.map((t) => t.key)).toEqual(['AIDA-3']);
    expect(f.meetings.map((m) => [m.title, m.time])).toEqual([['AID site walk', '10:30']]);
    expect(f.changes.total).toBe(1);
    expect(f.changes.items[0]).toMatchObject({ key: 'AIDA-1', who: 'Badr Test' });
    const text = briefFactsText(f);
    expect(text).not.toMatch(/Fabrikam|AIDB|Secret/i);
  });

  it('Badr sees his Fabrikam work and meeting; an administrator’s changes are only from projects they belong to', async () => {
    const f = await gatherBrief(deps(), viewer('b'), NOW);
    expect(f.overdue.map((t) => t.key)).toEqual(['AIDB-1']);
    expect(f.meetings.map((m) => m.title)).toEqual(['AID site walk', 'AID Fabrikam pricing']);
    // Amal's change on Contoso Tower is news to Badr.
    expect(f.changes.items.map((c) => c.key)).toEqual(['AIDA-1']);
    const admin = await gatherBrief(deps(), viewer('admin'), NOW);
    expect(admin.changes.total).toBe(0);
  });

  it('Catch me up reads the task’s own history; a task on a hidden project is not found', async () => {
    const { tools } = deps();
    const facts = catchUpFactsOf(await tools.run(viewer('a'), 'task_details', { task: `task:${ids.late}` }));
    expect(facts?.key).toBe('AIDA-1');
    expect(JSON.stringify(facts)).toContain('3rd floor');
    expect(catchUpFactsOf(await tools.run(viewer('a'), 'task_details', { task: `task:${ids.secret}` }))).toBeNull();
  });
});
