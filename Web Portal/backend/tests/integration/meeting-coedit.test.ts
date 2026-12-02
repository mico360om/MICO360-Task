import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { createPrismaAttendeeRepository } from '../../src/modules/meetings/prisma-attendee-repository';
import { createMeetingAccess } from '../../src/modules/meetings/meeting-access';
import { createMeetingHistory } from '../../src/modules/meetings/meeting-history';
import { createPrismaAuditRepository } from '../../src/modules/audit/prisma-audit-repository';

// 1.26.0 (owner, 2 Dec 2026) on the real database: the co-organizer column, the access facts read from the
// people (co-organizers, who hasn't declined), a list's memberships in one query, and the meeting's History.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const meetings = createPrismaMeetingRepository(prisma);
const attendees = createPrismaAttendeeRepository(prisma);
const access = createMeetingAccess({ meetings, memberships: (u, ids) => meetings.memberships!(u, ids) });
const history = createMeetingHistory({ audit: createPrismaAuditRepository(prisma) });
const EMAILS = ['ce-boss@mico360.test', 'ce-co@mico360.test', 'ce-inv@mico360.test', 'ce-dec@mico360.test', 'ce-out@mico360.test'];
const u: Record<string, string> = {};
let meetingId = '';
let otherId = '';

async function cleanup() {
  const ms = await prisma.meeting.findMany({ where: { title: { startsWith: 'coedit-test' } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { module: 'meetings', entityId: { in: ms.map((m) => m.id) } } });
  await prisma.meeting.deleteMany({ where: { id: { in: ms.map((m) => m.id) } } });
  await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
}

beforeAll(async () => {
  await cleanup();
  for (const email of EMAILS) {
    const key = email.slice(3, email.indexOf('@'));
    u[key] = (await prisma.user.create({ data: { email, username: email.split('@')[0]!, passwordHash: 'x', firstName: key, lastName: 'Test' } })).id;
  }
  const make = (title: string) => prisma.meeting.create({ data: { title, organizerId: u.boss!, createdById: u.boss!, startAt: new Date('2026-12-10T06:00:00Z') } });
  meetingId = (await make('coedit-test one')).id;
  otherId = (await make('coedit-test two')).id;
  await attendees.add({ meetingId, userId: u.co, isOrganizer: true });
  await attendees.add({ meetingId, userId: u.inv });
  const dec = await attendees.add({ meetingId, userId: u.dec });
  await attendees.update(dec.id, { response: 'DECLINED' });
  await attendees.add({ meetingId, externalName: 'Guest', externalEmail: 'guest@fabrikam.example' });
  await attendees.add({ meetingId: otherId, userId: u.inv, isOrganizer: true });
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('meeting co-editing on the database (1.26.0)', () => {
  it('stores the co-organizer switch and reads it back', async () => {
    const list = await attendees.listByMeeting(meetingId);
    expect(list.find((a) => a.userId === u.co)!.isOrganizer).toBe(true);
    expect(list.find((a) => a.userId === u.inv)!.isOrganizer).toBe(false);
    const off = await attendees.update(list.find((a) => a.userId === u.co)!.id, { isOrganizer: false });
    expect(off.isOrganizer).toBe(false);
    await attendees.update(off.id, { isOrganizer: true });
  });

  it('access facts: co-organizers, and the staff who haven’t declined', async () => {
    const core = await meetings.accessCore(meetingId);
    expect(core!.coOrganizerIds).toEqual([u.co]);
    expect([...core!.activeAttendeeUserIds!].sort()).toEqual([u.co!, u.inv!].sort());
    expect(core!.attendeeUserIds).toHaveLength(3); // the guest has no account
  });

  it('who may do what', async () => {
    const check = async (who: string) => [await access.canManageMeeting(u[who]!, [], meetingId), await access.canEditMeeting(u[who]!, [], meetingId)];
    expect(await check('boss')).toEqual([true, true]);
    expect(await check('co')).toEqual([true, true]);
    expect(await check('inv')).toEqual([false, true]);
    expect(await check('dec')).toEqual([false, false]);
    expect(await check('out')).toEqual([false, false]);
  });

  it('a list’s flags: one membership read for many meetings', async () => {
    const recs = [(await meetings.findById(meetingId))!, (await meetings.findById(otherId))!];
    const flags = await access.editFlags(u.inv!, [], recs);
    expect(flags.get(meetingId)).toEqual({ canEdit: true, canManage: false });
    expect(flags.get(otherId)).toEqual({ canEdit: true, canManage: true }); // co-organizer there
  });

  it('History: kept in the audit log and listed for the one meeting, newest first', async () => {
    await history.record({ meetingId, actorId: u.inv!, action: 'meeting.updated', oldValue: { title: 'A' }, newValue: { title: 'B' } });
    await new Promise((r) => setTimeout(r, 5));
    await history.record({ meetingId, actorId: u.co!, action: 'agenda.added', newValue: { title: 'Safety' } });
    await history.record({ meetingId: otherId, actorId: u.co!, action: 'agenda.added', newValue: { title: 'Other' } });
    const page = await history.list(meetingId);
    expect(page.entries.map((e) => [e.actorId, e.action])).toEqual([[u.co, 'agenda.added'], [u.inv, 'meeting.updated']]);
    expect(page.entries[1]!.newValue).toEqual({ title: 'B' });
  });
});
