import { describe, it, expect } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaMicoAiData } from './prisma-mico-ai-data';

// 1.51.1 (speed): the Dashboard brief asks three task questions at once over the same tasks. The same read asked while
// it runs is shared; nothing is kept afterwards, so a later question reads afresh and sees new tasks.
function fakePrisma() {
  let reads = 0;
  let rows = [row('t1')];
  const release: Array<() => void> = [];
  const prisma = {
    task: {
      findMany: async () => {
        reads++;
        const now = rows;
        await new Promise<void>((r) => release.push(r));
        return now;
      },
    },
  } as unknown as PrismaClient;
  return { prisma, reads: () => reads, set: (ids: string[]) => (rows = ids.map(row)), releaseAll: () => release.splice(0).forEach((r) => r()) };
}
function row(id: string) {
  const at = new Date('2026-12-01T00:00:00Z');
  return {
    id, key: id.toUpperCase(), title: id, projectId: 'p1', project: { name: 'Contoso' }, column: { name: 'To do', category: 'TODO' },
    priority: 'NORMAL', startDate: null, dueDate: null, completedAt: null, createdAt: at, updatedAt: at, createdById: 'u1',
    assignees: [{ userId: 'u1' }], isMilestone: false, archivedAt: null, approvalRequestedAt: null, progress: 0, description: null,
  };
}
const data = (prisma: PrismaClient) =>
  createPrismaMicoAiData({ prisma, projectAccess: { accessibleProjectIds: async () => ['p1'] }, meetingAccess: {}, conversationIdsFor: async () => [], finalMinutes: async () => null } as never);

describe('MICO AI task reads asked at the same time', () => {
  it('share one read and each get their own copy of the same rows', async () => {
    const f = fakePrisma();
    const d = data(f.prisma);
    const a = d.tasks({ projectIds: ['p1'], assigneeId: 'u1' });
    const b = d.tasks({ projectIds: ['p1'], assigneeId: 'u1' });
    await new Promise((r) => setTimeout(r, 0));
    f.releaseAll();
    const [ra, rb] = await Promise.all([a, b]);
    expect(f.reads()).toBe(1);
    expect(ra.map((t) => t.id)).toEqual(['t1']);
    expect(rb).toEqual(ra);
    expect(rb).not.toBe(ra);
  });

  it('a different question reads on its own', async () => {
    const f = fakePrisma();
    const d = data(f.prisma);
    const a = d.tasks({ projectIds: ['p1'], assigneeId: 'u1' });
    const b = d.tasks({ projectIds: ['p1'], assigneeId: 'u2' });
    await new Promise((r) => setTimeout(r, 0));
    f.releaseAll();
    await Promise.all([a, b]);
    expect(f.reads()).toBe(2);
  });

  it('keeps nothing once answered: the next question reads afresh', async () => {
    const f = fakePrisma();
    const d = data(f.prisma);
    const first = d.tasks({ projectIds: ['p1'] });
    await new Promise((r) => setTimeout(r, 0));
    f.releaseAll();
    expect((await first).map((t) => t.id)).toEqual(['t1']);
    f.set(['t1', 't2']);
    const second = d.tasks({ projectIds: ['p1'] });
    await new Promise((r) => setTimeout(r, 0));
    f.releaseAll();
    expect((await second).map((t) => t.id)).toEqual(['t1', 't2']);
    expect(f.reads()).toBe(2);
  });

  it('a failed read is not kept either', async () => {
    let calls = 0;
    const prisma = { task: { findMany: async () => { calls++; if (calls === 1) throw new Error('db down'); return [row('t1')]; } } } as unknown as PrismaClient;
    const d = data(prisma);
    await expect(d.tasks({ projectIds: ['p1'] })).rejects.toThrow('db down');
    expect((await d.tasks({ projectIds: ['p1'] })).map((t) => t.id)).toEqual(['t1']);
  });
});
