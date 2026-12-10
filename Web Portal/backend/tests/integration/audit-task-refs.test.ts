import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaAuditMeetings, createPrismaAuditPeople, createPrismaAuditProjects, createPrismaAuditRepository, createPrismaAuditTaskRefs } from '../../src/modules/audit/prisma-audit-repository';
import { createAuditService } from '../../src/modules/audit/audit-service';

// 1.22.3: the Audit page names a task's entries by the task's current number and title (also a task in
// the trash; one deleted for good keeps its raw id). Requires TEST_DATABASE_URL with migrations
// applied. Only this file's person (@atr.test), project (ATR…) and entries (module "atr-…") are made.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const svc = createAuditService({ audit: createPrismaAuditRepository(prisma), tasks: createPrismaAuditTaskRefs(prisma) });

async function clean() {
  await prisma.meeting.deleteMany({ where: { title: { startsWith: 'ATR ' } } });
  await prisma.auditLog.deleteMany({ where: { module: { startsWith: 'atr-' } } });
  await prisma.task.deleteMany({ where: { project: { code: { startsWith: 'ATR' } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: 'ATR' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@atr.test' } } });
}
beforeAll(async () => {
  await prisma.$connect();
  await clean();
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('Audit page: a task’s entries name the task', () => {
  it('its number now and its title; the trash too; anything else, or a task gone for good, none', async () => {
    const ada = await prisma.user.create({ data: { email: 'ada@atr.test', username: 'atr-ada', passwordHash: 'x', firstName: 'Ada', lastName: 'T' } });
    const p = await prisma.project.create({ data: { code: 'ATRA', name: 'Audit refs', createdById: ada.id } });
    const col = await prisma.kanbanColumn.create({ data: { projectId: p.id, name: 'To do', category: 'TODO', position: 0 } });
    const live = await prisma.task.create({ data: { key: 'ATRA-7', title: 'Fix the pump', projectId: p.id, columnId: col.id, createdById: ada.id } });
    const trashed = await prisma.task.create({ data: { key: 'ATRA-8', title: 'Old pump', projectId: p.id, columnId: col.id, createdById: ada.id, deletedAt: new Date() } });
    await svc.record({ module: 'atr-tasks', action: 'task.approve', entityId: live.id });
    await svc.record({ module: 'atr-tasks', action: 'task.delete', entityId: trashed.id });
    await svc.record({ module: 'atr-tasks', action: 'task.purge', entityId: 'gone-for-good' });
    await svc.record({ module: 'atr-projects', action: 'project.update', entityId: p.id });
    await prisma.task.update({ where: { id: live.id }, data: { key: 'ATRA-70' } }); // its number now
    // Asked by area: other test files leave entries (some dated ahead), so a plain newest-200 page may not reach these.
    const mine = [...(await svc.list({ module: 'atr-tasks' })), ...(await svc.list({ module: 'atr-projects' }))];
    const byAction = Object.fromEntries(mine.map((r) => [r.action, r.task]));
    expect(byAction).toEqual({
      'task.approve': { key: 'ATRA-70', title: 'Fix the pump' },
      'task.delete': { key: 'ATRA-8', title: 'Old pump' },
      'task.purge': null,
      'project.update': null,
    });
  });
});

describe('Audit page: the Entity column by name (go-live)', () => {
  it('a person (a deleted account too), a project (one in the trash too) and a meeting; anything else none', async () => {
    const full = createAuditService({
      audit: createPrismaAuditRepository(prisma),
      tasks: createPrismaAuditTaskRefs(prisma),
      people: createPrismaAuditPeople(prisma),
      projects: createPrismaAuditProjects(prisma),
      meetings: createPrismaAuditMeetings(prisma),
    });
    const bo = await prisma.user.create({ data: { email: 'bo@atr.test', username: 'atr-bo', passwordHash: 'x', firstName: 'Bo', lastName: 'Northwind' } });
    const gone = await prisma.user.create({ data: { email: 'gone@atr.test', username: 'atr-gone~deleted-1', passwordHash: 'x', firstName: '', lastName: '', deletedAt: new Date() } });
    const p = await prisma.project.create({ data: { code: 'ATRB', name: 'Fabrikam Depot', createdById: bo.id } });
    const binned = await prisma.project.create({ data: { code: 'ATRC', name: 'Contoso Yard', createdById: bo.id, deletedAt: new Date() } });
    const m = await prisma.meeting.create({ data: { title: 'ATR Weekly site meeting', organizerId: bo.id, createdById: bo.id, startAt: new Date() } });
    await full.record({ module: 'atr-ent', action: 'user.update', userId: bo.id, entityId: bo.id });
    await full.record({ module: 'atr-ent', action: 'user.delete', userId: bo.id, entityId: gone.id });
    await full.record({ module: 'atr-ent', action: 'member.add', userId: bo.id, entityId: p.id });
    await full.record({ module: 'atr-ent', action: 'project.delete', userId: bo.id, entityId: binned.id });
    await full.record({ module: 'atr-ent', action: 'minutes.sent', userId: bo.id, entityId: m.id });
    await full.record({ module: 'atr-ent', action: 'setting.update', userId: bo.id, entityId: 'timeZone' });
    const mine = (await full.list({ module: 'atr-ent', limit: 50 }));
    expect(Object.fromEntries(mine.map((r) => [r.action, r.entity]))).toEqual({
      'user.update': { kind: 'user', name: 'Bo Northwind' },
      'user.delete': { kind: 'user', name: 'atr-gone' },
      'member.add': { kind: 'project', name: 'Fabrikam Depot' },
      'project.delete': { kind: 'project', name: 'Contoso Yard' },
      'minutes.sent': { kind: 'meeting', name: 'ATR Weekly site meeting' },
      'setting.update': null,
    });
    expect(mine.every((r) => r.userName === 'Bo Northwind')).toBe(true);
  });
});
