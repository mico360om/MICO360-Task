import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { shiftDayKey, todayKey } from '../../src/lib/due-date';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaAiProjectsSource, isSlip } from '../../src/modules/ai-projects/prisma-ai-projects-source';

// Requires a running MySQL or MariaDB (TEST_DATABASE_URL) with migrations applied.
// AI for projects (lane B): the reads behind early warnings and workload suggestions — open tasks with their slips
// (due dates moved later, last 60 days), how long each has been quiet, the project's idle days and managers, people's
// languages, everyone's open work due in a window (every live project), and the work finished lately.
const url = process.env.TEST_DATABASE_URL!;
const prisma = createPrismaClient(url);
const TZ = 'Asia/Muscat';
const today = todayKey(TZ);
const due = (days: number) => new Date(`${shiftDayKey(today, days)}T00:00:00.000Z`);
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const source = createPrismaAiProjectsSource(prisma);

let w: CompanyWorld;
const made: string[] = [];
const cols: Record<string, Record<string, string>> = {};
let n = 0;

async function project(code: string, members: string[], managerId: string | null = null) {
  const p = await prisma.project.create({
    data: {
      code: `${code}${w.tag.toUpperCase()}`,
      name: `AI ${code} ${w.tag}`,
      status: 'ACTIVE',
      createdById: w.people.admin,
      ownerId: w.people.admin,
      managerId,
      mainCompanyId: w.companies.A,
      companies: { create: { companyId: w.companies.A } },
      members: { create: members.map((userId) => ({ userId, role: 'MEMBER' as const })) },
    },
  });
  cols[p.id] = {};
  let position = 0;
  for (const category of ['TODO', 'IN_PROGRESS', 'DONE'] as const) cols[p.id]![category] = (await prisma.kanbanColumn.create({ data: { projectId: p.id, name: category, category, position: position++ } })).id;
  made.push(p.id);
  return p.id;
}
async function task(projectId: string, o: { who?: string[]; column?: 'TODO' | 'IN_PROGRESS' | 'DONE'; due?: Date | null; done?: Date; waiting?: boolean; deleted?: boolean } = {}) {
  n += 1;
  const t = await prisma.task.create({
    data: {
      key: `AI${w.tag.toUpperCase()}-${n}`,
      title: `AI task ${n}`,
      projectId,
      columnId: cols[projectId]![o.column ?? 'TODO']!,
      createdById: w.people.admin,
      dueDate: o.due ?? null,
      completedAt: o.done ?? null,
      approvalRequestedAt: o.waiting ? new Date() : null,
      needsApproval: !!o.waiting,
      deletedAt: o.deleted ? new Date() : null,
      assignees: { create: (o.who ?? []).map((userId) => ({ userId })) },
    },
  });
  return t.id;
}
const moved = (taskId: string, projectId: string, from: string | null, to: string | null, at: Date) =>
  prisma.activity.create({ data: { taskId, projectId, userId: w.people.admin, action: 'UPDATED', meta: { changes: [{ field: 'dueDate', from, to }] }, createdAt: at } });
const quietSince = (taskId: string, at: Date) => prisma.$executeRaw`UPDATE tasks SET updatedAt = ${at} WHERE id = ${taskId}`;

let P = '';
let P2 = '';
const T: Record<string, string> = {};

beforeAll(async () => {
  w = await buildCompanyWorld(prisma);
  P = await project('AIP', [w.people.ana, w.people.amy], w.people.ana);
  P2 = await project('AIQ', [w.people.ana]);
  T.slipper = await task(P, { who: [w.people.amy], due: due(5) });
  await moved(T.slipper, P, shiftDayKey(today, -3), shiftDayKey(today, 2), ago(20));
  await moved(T.slipper, P, shiftDayKey(today, 2), shiftDayKey(today, 5), ago(2));
  await moved(T.slipper, P, shiftDayKey(today, 9), shiftDayKey(today, 5), ago(1)); // earlier: not a slip
  await moved(T.slipper, P, shiftDayKey(today, -40), shiftDayKey(today, -30), ago(90)); // too long ago
  T.quiet = await task(P, { who: [w.people.amy], column: 'IN_PROGRESS', due: due(-2) });
  await quietSince(T.quiet, ago(12));
  T.waiting = await task(P, { who: [w.people.amy], waiting: true, due: due(1) });
  T.done = await task(P, { who: [w.people.amy], column: 'DONE', done: ago(2) });
  T.oldDone = await task(P, { column: 'DONE', done: ago(20) });
  T.gone = await task(P, { who: [w.people.amy], deleted: true, due: due(1) });
  T.other = await task(P2, { who: [w.people.amy], due: due(3) });
  await prisma.user.update({ where: { id: w.people.amy }, data: { locale: 'ar' } });
});

afterAll(async () => {
  if (made.length) {
    await prisma.activity.deleteMany({ where: { projectId: { in: made } } });
    await prisma.task.deleteMany({ where: { projectId: { in: made } } });
    await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: made } } });
    await prisma.projectCompany.deleteMany({ where: { projectId: { in: made } } });
    await prisma.projectMember.deleteMany({ where: { projectId: { in: made } } });
    await prisma.project.deleteMany({ where: { id: { in: made } } });
  }
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('AI for projects source', () => {
  it('reads a slip only when a due date moved later', () => {
    expect(isSlip({ changes: [{ field: 'dueDate', from: '2027-01-02', to: '2027-01-05' }] })).toBe(true);
    expect(isSlip({ changes: [{ field: 'dueDate', from: '2027-01-05', to: '2027-01-02' }] })).toBe(false);
    expect(isSlip({ changes: [{ field: 'dueDate', from: null, to: '2027-01-02' }] })).toBe(false);
    expect(isSlip(null)).toBe(false);
  });

  it('open tasks (not waiting, not deleted, not done) with slips, quiet days and lateness; managers and team', async () => {
    const f = (await source.project(P, new Date(), TZ))!;
    expect(f.status).toBe('ACTIVE');
    expect(f.managerIds).toEqual([w.people.ana]);
    expect(new Set(f.teamIds)).toEqual(new Set([w.people.admin, w.people.ana, w.people.amy]));
    const ids = f.tasks.map((t) => t.id);
    expect(new Set(ids)).toEqual(new Set([T.slipper, T.quiet]));
    const slipper = f.tasks.find((t) => t.id === T.slipper)!;
    expect(slipper).toMatchObject({ slips: 2, category: 'TODO', assigneeIds: [w.people.amy], daysLate: 0, due: shiftDayKey(today, 5) });
    expect(slipper.quietDays).toBeLessThanOrEqual(1);
    const quiet = f.tasks.find((t) => t.id === T.quiet)!;
    expect(quiet).toMatchObject({ category: 'IN_PROGRESS', slips: 0, daysLate: 2 });
    expect(quiet.quietDays).toBeGreaterThanOrEqual(11);
    expect(f.idleDays).toBe(0);
    expect(await source.project('nope', new Date(), TZ)).toBeNull();
  });

  it('people with their language; open work due in a window across live projects; finished lately', async () => {
    const people = await source.people([w.people.amy, w.people.ana]);
    expect(people.find((p) => p.id === w.people.amy)!.lang).toBe('ar');
    expect(people.find((p) => p.id === w.people.ana)!.lang).toBe('en');
    const counts = await source.openDueCounts([w.people.amy], due(0), due(14));
    // The slipper (day 5), the one waiting for approval (day 1) and the other project's (day 3); not the late one or the deleted one.
    expect(counts.get(w.people.amy)).toBe(3);
    const done = await source.doneLately(P, ago(7));
    expect(done.map((d) => d.title)).toEqual([expect.stringMatching(/^AI task/)]);
    expect((await source.liveProjectIds()).includes(P)).toBe(true);
  });
});
