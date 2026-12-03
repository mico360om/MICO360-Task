import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaCalendarFeedStore } from '../../src/modules/calendar-feed/prisma-calendar-feed-store';

// 1.28 Calendar feed on a real database (TEST_DATABASE_URL, migrations applied). Only this file's rows
// (emails ending in @pcd-feed.test, project code PCDFEED) are made and removed.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const store = createPrismaCalendarFeedStore(prisma);
const DOMAIN = '@pcd-feed.test';
const FROM = new Date('2026-11-03T00:00:00Z');
const TO = new Date('2027-12-03T00:00:00Z');

async function clean() {
  const people = await prisma.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } });
  const ids = people.map((p) => p.id);
  await prisma.meeting.deleteMany({ where: { organizerId: { in: [...ids, 'pcd-feed-other'] } } });
  await prisma.task.deleteMany({ where: { project: { code: { startsWith: 'PCDFEED' } } } });
  await prisma.project.deleteMany({ where: { code: { startsWith: 'PCDFEED' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
}
const person = (name: string) => prisma.user.create({ data: { email: `${name}${DOMAIN}`, username: `pcd-feed-${name}`, passwordHash: 'x', firstName: name, lastName: 'Feed' } });

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('Prisma calendar feed store', () => {
  it('keeps one link per person, found by its hash; reset replaces it; turn off removes it', async () => {
    const ada = await person('ada');
    expect(await store.get(ada.id)).toBeNull();
    await store.put(ada.id, 'a'.repeat(64), 'enc:1');
    expect(await store.findByHash('a'.repeat(64))).toEqual({ userId: ada.id, tokenHash: 'a'.repeat(64) });
    await store.put(ada.id, 'b'.repeat(64), 'enc:2');
    expect(await store.findByHash('a'.repeat(64))).toBeNull();
    expect(await store.get(ada.id)).toEqual({ tokenHash: 'b'.repeat(64), tokenEnc: 'enc:2' });
    await store.touch(ada.id, new Date('2026-12-03T10:00:00Z'));
    expect((await prisma.calendarFeed.findUniqueOrThrow({ where: { userId: ada.id } })).lastUsedAt).toEqual(new Date('2026-12-03T10:00:00Z'));
    await store.remove(ada.id);
    expect(await store.get(ada.id)).toBeNull();
    await store.remove(ada.id); // twice is harmless
  });

  it('owner: active staff, inactive, deleted, client', async () => {
    const ada = await person('ada');
    expect(await store.owner(ada.id)).toEqual({ firstName: 'ada', lastName: 'Feed', username: 'pcd-feed-ada', active: true, client: false });
    await prisma.user.update({ where: { id: ada.id }, data: { status: 'SUSPENDED' } });
    expect((await store.owner(ada.id))!.active).toBe(false);
    const role = await prisma.role.findUnique({ where: { name: 'CLIENT' } });
    if (role) {
      const cli = await person('cli');
      await prisma.userRole.create({ data: { userId: cli.id, roleId: role.id } });
      expect((await store.owner(cli.id))!.client).toBe(true);
    }
    expect(await store.owner('nobody')).toBeNull();
  });

  it('tasks: assigned, due in the window, not finished, deleted or archived, in a live project', async () => {
    const ada = await person('ada');
    const bob = await person('bob');
    const project = await prisma.project.create({ data: { code: 'PCDFEED', name: 'Northwind tower', createdById: ada.id, ownerId: ada.id } });
    const gone = await prisma.project.create({ data: { code: 'PCDFEED2', name: 'Gone', createdById: ada.id, ownerId: ada.id, deletedAt: new Date() } });
    const col = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
    const goneCol = await prisma.kanbanColumn.create({ data: { projectId: gone.id, name: 'To do', category: 'TODO', position: 0 } });
    const task = (key: string, extra: Record<string, unknown> = {}, who = [ada.id], columnId = col.id, projectId = project.id) =>
      prisma.task.create({ data: { key, title: `Title ${key}`, projectId, columnId, createdById: ada.id, assignees: { create: who.map((userId) => ({ userId })) }, ...extra } });
    await task('PCDFEED-1', { dueDate: new Date('2026-12-05T00:00:00Z') });
    await task('PCDFEED-2', { dueDate: new Date('2026-12-06T00:00:00Z') }, [bob.id]); // not Ada's
    await task('PCDFEED-3', { dueDate: new Date('2026-12-07T00:00:00Z'), completedAt: new Date() }); // finished
    await task('PCDFEED-4', { dueDate: new Date('2026-12-08T00:00:00Z'), deletedAt: new Date() });
    await task('PCDFEED-5', { dueDate: new Date('2026-12-09T00:00:00Z'), archivedAt: new Date() });
    await task('PCDFEED-6', {}); // no due date
    await task('PCDFEED-7', { dueDate: new Date('2026-10-01T00:00:00Z') }); // before the window
    await task('PCDFEED-8', { dueDate: new Date('2028-01-01T00:00:00Z') }); // after it
    await task('PCDFEED2-1', { dueDate: new Date('2026-12-10T00:00:00Z') }, [ada.id], goneCol.id, gone.id); // deleted project
    const rows = await store.tasks(ada.id, FROM, TO);
    expect(rows.map((t) => t.key)).toEqual(['PCDFEED-1']);
    expect(rows[0]).toMatchObject({ title: 'Title PCDFEED-1', projectName: 'Northwind tower', dueDate: new Date('2026-12-05T00:00:00Z') });
  });

  it('meetings: invited and not declined, or organised; not draft, cancelled or deleted; in the window', async () => {
    const ada = await person('ada');
    const project = await prisma.project.create({ data: { code: 'PCDFEED', name: 'Contoso HQ', createdById: ada.id, ownerId: ada.id } });
    const meeting = (title: string, extra: Record<string, unknown> = {}, attendees: { userId: string; response?: 'DECLINED' | 'ACCEPTED' | 'PENDING' }[] = []) =>
      prisma.meeting.create({
        data: {
          title, status: 'SCHEDULED', startAt: new Date('2026-12-07T05:00:00Z'), endAt: new Date('2026-12-07T06:00:00Z'),
          organizerId: 'pcd-feed-other', createdById: 'pcd-feed-other', attendees: { create: attendees }, ...extra,
        },
      });
    await meeting('Invited', { projectId: project.id, location: 'Site office', onlineLink: 'https://teams.microsoft.com/l/x', onlineMeetingProvider: 'TEAMS' }, [{ userId: ada.id }]);
    await meeting('Accepted', {}, [{ userId: ada.id, response: 'ACCEPTED' }]);
    await meeting('Declined', {}, [{ userId: ada.id, response: 'DECLINED' }]);
    await meeting('Organised', { organizerId: ada.id });
    await meeting('Organised but declined', { organizerId: ada.id }, [{ userId: ada.id, response: 'DECLINED' }]);
    await meeting('Draft', { status: 'DRAFT' }, [{ userId: ada.id }]);
    await meeting('Cancelled', { status: 'CANCELLED' }, [{ userId: ada.id }]);
    await meeting('Deleted', { deletedAt: new Date() }, [{ userId: ada.id }]);
    await meeting('Not asked');
    await meeting('Too early', { startAt: new Date('2026-10-01T05:00:00Z'), endAt: null }, [{ userId: ada.id }]);
    await meeting('Done', { status: 'COMPLETED' }, [{ userId: ada.id }]);
    const rows = await store.meetings(ada.id, FROM, TO);
    expect(rows.map((m) => m.title).sort()).toEqual(['Accepted', 'Done', 'Invited', 'Organised']);
    expect(rows.find((m) => m.title === 'Invited')).toMatchObject({ location: 'Site office', onlineMeetingProvider: 'TEAMS', projectName: 'Contoso HQ' });
    expect(rows.find((m) => m.title === 'Organised')!.projectName).toBeNull();
  });
});
