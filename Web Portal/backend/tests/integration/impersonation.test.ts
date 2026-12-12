import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { withSaveRetries } from '../../src/lib/save-retry';
import { actingAs, withActedBy } from '../../src/lib/acted-by';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaAuditRepository } from '../../src/modules/audit/prisma-audit-repository';
import { createPrismaRefreshTokenStore } from '../../src/modules/auth/prisma-refresh-token-store';
import { createPrismaDeviceStore } from '../../src/modules/devices/prisma-device-store';
import { createPrismaActivityRepository } from '../../src/modules/activity/prisma-activity-repository';
import { createPrismaSignInAs } from '../../src/modules/auth/prisma-impersonation';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Sign in as (12 Dec 2026): rows written while an administrator is signed in as someone keep the administrator
// (actedById) — through the server's own client layers — and such a session never shows in Your devices.
const prisma = withSaveRetries(withActedBy(new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } })));
const w = batch4aWorld(prisma, 'IMP');
const audit = createPrismaAuditRepository(prisma);
const refresh = createPrismaRefreshTokenStore(prisma);
const devices = createPrismaDeviceStore(prisma);
const activities = createPrismaActivityRepository(prisma);
const signInAs = createPrismaSignInAs(prisma);

let admin: { id: string };
let person: { id: string };
let taskId: string;
let projectId: string;

async function cleanExtra() {
  const users = (await prisma.user.findMany({ where: { email: { endsWith: '@imp.test' } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { module: 'imp-test' } });
  await prisma.comment.deleteMany({ where: { userId: { in: users } } });
  await prisma.chatMessage.deleteMany({ where: { userId: { in: users } } });
  await prisma.conversation.deleteMany({ where: { directKey: { startsWith: 'imp-' } } });
  await prisma.refreshToken.deleteMany({ where: { userId: { in: users } } });
  await prisma.endedSession.deleteMany({ where: { userId: { in: users } } });
}

beforeAll(async () => {
  await cleanExtra();
  await w.clean();
  admin = await w.user(true);
  person = await w.user();
  const p = await w.project(person.id, [person.id]);
  projectId = p.p.id;
  taskId = (await w.task(p.p.id, p.p.code, p.todo.id, person.id)).id;
});
afterAll(async () => {
  await cleanExtra();
  await w.clean();
  await prisma.$disconnect();
});

describe('Sign in as: rows keep the administrator (actedById)', () => {
  it('an audit row, a task-history line, a comment and a chat message — plain, in a transaction and in createMany', async () => {
    const conv = await prisma.conversation.create({ data: { kind: 'DIRECT', directKey: `imp-${Date.now()}` } });
    await actingAs(admin.id, async () => {
      await audit.create({ userId: person.id, module: 'imp-test', action: 'did.something' });
      await activities.create({ taskId, projectId, userId: person.id, action: 'COMMENTED' });
      await prisma.$transaction(async (tx) => {
        await tx.comment.create({ data: { taskId, userId: person.id, body: 'Checked the Fabrikam pump' } });
        await tx.chatMessage.create({ data: { conversationId: conv.id, userId: person.id, body: 'On my way' } });
      });
      await prisma.auditLog.createMany({ data: [{ userId: person.id, module: 'imp-test', action: 'many.one' }, { userId: person.id, module: 'imp-test', action: 'many.two' }] });
    });
    // The person's own work afterwards: theirs alone.
    await audit.create({ userId: person.id, module: 'imp-test', action: 'own.work' });

    const rows = await prisma.auditLog.findMany({ where: { module: 'imp-test' }, select: { action: true, actedById: true } });
    expect(Object.fromEntries(rows.map((r) => [r.action, r.actedById]))).toEqual({ 'did.something': admin.id, 'many.one': admin.id, 'many.two': admin.id, 'own.work': null });
    expect((await prisma.activity.findFirst({ where: { taskId }, select: { actedById: true } }))?.actedById).toBe(admin.id);
    expect((await prisma.comment.findFirst({ where: { taskId }, select: { actedById: true } }))?.actedById).toBe(admin.id);
    const stored = await prisma.$queryRawUnsafe<Array<{ actedById: string | null }>>('SELECT actedById FROM chat_messages WHERE conversationId = ?', conv.id);
    expect(stored[0]?.actedById).toBe(admin.id);
  });

  it('the audit list and a task’s history name the administrator; chat rows never carry it out', async () => {
    const listed = (await audit.list({ module: 'imp-test' })).find((r) => r.action === 'did.something');
    expect(listed?.actedById).toBe(admin.id);
    const history = await activities.listForTask(taskId);
    expect(history[0]?.actedBy).toEqual({ id: admin.id, name: expect.any(String) });
    const msg = await prisma.chatMessage.findFirst({ where: { userId: person.id } });
    expect(msg).not.toBeNull();
    expect('actedById' in (msg as object)).toBe(false);
  });
});

describe('Sign in as: the session on Prisma', () => {
  it('is never listed in the person’s Your devices; Log out ends its whole family', async () => {
    const at = new Date();
    const later = new Date(at.getTime() + 3600_000);
    await refresh.save(person.id, `imp-own-${at.getTime()}`, later, `fam-own-${at.getTime()}`);
    await refresh.save(person.id, `imp-a-${at.getTime()}`, later, `fam-imp-${at.getTime()}`, 'impersonation');
    await refresh.save(person.id, `imp-b-${at.getTime()}`, later, `fam-imp-${at.getTime()}`, 'impersonation');
    const listed = await devices.liveSignIns(person.id, at);
    expect(listed.map((d) => d.familyId)).toEqual([`fam-own-${at.getTime()}`]);
    await refresh.endSession!(`imp-a-${at.getTime()}`, new Date());
    expect(await refresh.findValid(`imp-b-${at.getTime()}`)).toBeNull();
    expect(await refresh.findValid(`imp-own-${at.getTime()}`)).not.toBeNull();
  });

  it('reads the account to sign in as and the administrator, and keeps ended sessions', async () => {
    const t = await signInAs.targets(person.id);
    expect(t).toMatchObject({ id: person.id, status: 'ACTIVE', deleted: false, roles: ['EMPLOYEE'] });
    const a = await signInAs.admins(admin.id);
    expect(a).toMatchObject({ id: admin.id, active: true, roles: ['ADMIN'] });
    const fam = `fam-end-${Date.now()}`;
    expect(await signInAs.endedSessions.isEnded(fam)).toBe(false);
    await signInAs.endedSessions.end(fam, person.id, new Date());
    await signInAs.endedSessions.end(fam, person.id, new Date());
    expect(await signInAs.endedSessions.isEnded(fam)).toBe(true);
  });
});
