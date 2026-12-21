import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportDataSource } from '../../src/modules/reports/prisma-report-data-source';
import { createPrismaActivityRepository } from '../../src/modules/activity/prisma-activity-repository';

// Activity count (21 Dec 2026), on a real database: the counts are the Activity page's own lines.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'RAC');
const source = createPrismaReportDataSource(prisma);
const FROM = new Date('2026-11-30T20:00:00Z');
const BEFORE = new Date('2026-12-20T20:00:00Z');
let P: string[] = [];
let U: string[] = [];

beforeAll(async () => {
  await w.clean();
  const a = await w.user(true);
  const b = await w.user();
  U = [a.id, b.id];
  P = [(await w.project(a.id, [b.id])).p.id, (await w.project(a.id)).p.id, (await w.project(a.id)).p.id];
  await prisma.activity.deleteMany({ where: { projectId: { in: P } } });
  const line = (projectId: string, userId: string, createdAt: Date, meta?: object) => ({ projectId, userId, action: 'UPDATED', createdAt, ...(meta ? { meta } : {}) });
  const mid = new Date('2026-12-10T08:00:00Z');
  await prisma.activity.createMany({
    data: [
      line(P[0]!, U[0]!, mid), line(P[0]!, U[0]!, FROM, { via: 'mico-ai' }), line(P[0]!, U[1]!, mid, { byRule: null }),
      line(P[0]!, U[0]!, mid, { byRule: { id: 'r1', name: 'Nightly' } }),
      line(P[1]!, U[1]!, new Date(BEFORE.getTime() - 1000)),
      line(P[1]!, U[1]!, BEFORE), line(P[1]!, U[1]!, new Date(FROM.getTime() - 1000)), // outside the period
      line(P[2]!, U[1]!, mid), // a deleted project
    ],
  });
  await prisma.project.update({ where: { id: P[2]! }, data: { deletedAt: new Date() } });
});
afterAll(async () => {
  await prisma.activity.deleteMany({ where: { projectId: { in: P } } });
  await w.clean();
  await prisma.$disconnect();
});
const sorted = (rows: { projectId: string | null; userId: string | null; count: number }[]) => rows.map((r) => `${P.indexOf(r.projectId ?? '')}/${r.userId ? U.indexOf(r.userId) : 'rule'}:${r.count}`).sort();

describe('activity count (database)', () => {
  it('by project and person, in the period, never a deleted project’s; a rule’s are nobody’s', async () => {
    expect(sorted(await source.getActivity!({ projectIds: P, from: FROM, before: BEFORE }))).toEqual(['0/0:2', '0/1:1', '0/rule:1', '1/1:1']);
    expect(sorted(await source.getActivity!({ projectIds: P, userId: U[0]!, from: FROM, before: BEFORE }))).toEqual(['0/0:2']);
    expect(await source.getActivity!({ projectIds: [] })).toEqual([]);
  });
  it('is as many as the Activity page has, for everything and for a scope', async () => {
    const feed = createPrismaActivityRepository(prisma);
    for (const projectIds of [undefined, P]) {
      const lines = await feed.timesBetween(FROM, BEFORE, { projectIds: projectIds ?? null });
      const counted = await source.getActivity!({ projectIds, from: FROM, before: BEFORE });
      expect(counted.reduce((n, r) => n + r.count, 0)).toBe(lines.length);
      expect(lines.length).toBeGreaterThan(0);
    }
  });
});
