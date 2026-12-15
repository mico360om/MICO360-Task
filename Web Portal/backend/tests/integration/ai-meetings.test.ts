import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaAiMeetings } from '../../src/modules/meetings/prisma-ai-meetings';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaAiJobStore } from '../../src/modules/ai-jobs/prisma-ai-job-store';
import { cachedBriefSummary } from '../../src/modules/meetings/ai-meetings-routes';

// AI for meetings (16 Dec 2026): what the three features read from the database. Requires TEST_DATABASE_URL (MySQL or
// MariaDB) with migrations applied.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const data = createPrismaAiMeetings(prisma, { timeZone: 'Asia/Muscat' });
const EMAILS = ['aim-owner@mico360.test', 'aim-omar@mico360.test', 'aim-sara@mico360.test'];
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+04:00`);
let owner = '';
let omar = '';
let sara = '';
let projectId = '';

async function cleanup() {
  const projects = await prisma.project.findMany({ where: { code: { in: ['AIMT'] } }, select: { id: true } });
  const ids = projects.map((p) => p.id);
  const users = await prisma.user.findMany({ where: { email: { in: EMAILS } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  await prisma.aiJob.deleteMany({ where: { requestedById: { in: uids } } });
  await prisma.actionItem.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.meetingNote.deleteMany({ where: { authorId: { in: uids } } });
  await prisma.meeting.deleteMany({ where: { organizerId: { in: uids } } });
  await prisma.meetingSeries.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.task.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: ids } } });
  await prisma.project.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}
beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await cleanup();
  const user = (email: string, firstName: string, lastName: string, locale = 'en') => prisma.user.create({ data: { email, username: email.split('@')[0]!, passwordHash: 'x', firstName, lastName, locale } });
  owner = (await user(EMAILS[0]!, 'Hana', 'Ali')).id;
  omar = (await user(EMAILS[1]!, 'Omar', 'Haddad', 'ar')).id;
  sara = (await user(EMAILS[2]!, 'Sara', 'Khan')).id;
  projectId = (await prisma.project.create({ data: { code: 'AIMT', name: 'AI meetings', status: 'ACTIVE', createdById: owner, ownerId: owner } })).id;
});

const meeting = (title: string, start: string, extra: Record<string, unknown> = {}) =>
  prisma.meeting.create({ data: { title, status: 'SCHEDULED', startAt: at(start), endAt: at(start), organizerId: owner, createdById: owner, projectId, timeZone: 'Asia/Muscat', ...extra } });

describe('AI for meetings data (integration)', () => {
  it('suggestion data: notes as plain words, the meeting’s people and its action items', async () => {
    const m = await meeting('Site sync', '2026-12-15 10:00');
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: omar } });
    await prisma.meetingAttendee.create({ data: { meetingId: m.id, externalName: 'Guest', externalEmail: 'g@example.com' } });
    await prisma.meetingNote.create({ data: { meetingId: m.id, authorId: owner, body: '<p>Omar – send the <strong>drawings</strong> – Thursday</p>', bodyFormat: 'RICH' } });
    await prisma.meetingNote.create({ data: { meetingId: m.id, authorId: owner, body: 'gone', deletedAt: new Date() } });
    await prisma.actionItem.create({ data: { meetingId: m.id, description: 'Book the crane', createdById: owner } });
    const d = (await data.suggestionData(m.id))!;
    expect(d.meetingDay).toBe('2026-12-15');
    expect(d.notes.map((n) => n.text)).toEqual(['Omar – send the drawings – Thursday']);
    expect(d.people.map((p) => p.name).sort()).toEqual(['Hana Ali', 'Omar Haddad']);
    expect(d.existing).toEqual(['Book the crane']);
    expect(d.meeting.projectId).toBe(projectId);
    expect(await data.suggestionData('nope')).toBeNull();
  });

  it('the previous meeting: its MeetingSeries first, else the project’s last; cancelled ones skipped', async () => {
    const series = await prisma.meetingSeries.create({ data: { name: 'Site syncs', projectId, createdById: owner } });
    const s1 = await meeting('Sync 1', '2026-12-01 10:00', { seriesId: series.id });
    await meeting('Sync 2 (cancelled)', '2026-12-08 10:00', { seriesId: series.id, status: 'CANCELLED' });
    const other = await meeting('Other', '2026-12-09 10:00');
    const s3 = await meeting('Sync 3', '2026-12-15 10:00', { seriesId: series.id });
    const lone = await meeting('Lone', '2026-12-16 10:00');
    expect((await data.briefStore.previousMeeting(s3.id))?.id).toBe(s1.id);
    expect((await data.briefStore.previousMeeting(lone.id))?.id).toBe(s3.id);
    expect((await data.briefStore.previousMeeting(s1.id))).toBeNull();
    expect(other.id).toBeTruthy();
  });

  it('brief facts: open action items, decisions (DECISION notes), overdue tasks; my meetings of a day', async () => {
    const prev = await meeting('Sync 1', '2026-12-08 10:00');
    const next = await meeting('Sync 2', '2026-12-17 10:00');
    await prisma.meetingAttendee.create({ data: { meetingId: next.id, userId: omar } });
    await prisma.meetingAttendee.create({ data: { meetingId: next.id, userId: sara, response: 'DECLINED' } });
    await prisma.actionItem.create({ data: { meetingId: prev.id, description: 'Send the drawings', assigneeId: omar, createdById: owner, dueDate: new Date('2026-12-14T00:00:00Z') } });
    await prisma.actionItem.create({ data: { meetingId: prev.id, description: 'Done one', status: 'COMPLETED', createdById: owner } });
    await prisma.meetingNote.create({ data: { meetingId: prev.id, authorId: owner, body: 'Use the north gate', type: 'DECISION' } });
    const col = (await prisma.kanbanColumn.create({ data: { projectId, name: 'Doing', category: 'IN_PROGRESS', position: 0 } })).id;
    const late = await prisma.task.create({ data: { key: 'AIMT-1', title: 'Pour the slab', projectId, columnId: col, createdById: owner, dueDate: new Date('2026-12-10T00:00:00Z') } });
    await prisma.taskAssignee.create({ data: { taskId: late.id, userId: sara } });
    await prisma.task.create({ data: { key: 'AIMT-2', title: 'Later', projectId, columnId: col, createdById: owner, dueDate: new Date('2026-12-30T00:00:00Z') } });
    expect(await data.briefStore.openActionItems(prev.id)).toEqual([{ id: expect.any(String), text: 'Send the drawings', assigneeId: omar, dueDate: new Date('2026-12-14T00:00:00Z') }]);
    expect(await data.briefStore.decisions(prev.id)).toEqual(['Use the north gate']);
    expect((await data.briefStore.overdueTasks(projectId, new Date('2026-12-17T00:00:00Z'))).map((t) => [t.key, t.assigneeIds])).toEqual([['AIMT-1', [sara]]]);
    const day = [at('2026-12-17 00:00'), at('2026-12-18 00:00')] as const;
    expect(await data.briefStore.meetingsOf(omar, ...day)).toEqual([next.id]);
    expect(await data.briefStore.meetingsOf(sara, ...day)).toEqual([]);
    expect(await data.briefStore.meetingsBetween(...day)).toEqual([{ id: next.id, userIds: [owner, omar] }]);
    expect((await data.briefStore.meeting(next.id))).toEqual(expect.objectContaining({ projectName: 'AI meetings', title: 'Sync 2' }));
  });

  it('readers: roles and language; staff for scheduling; a brief summary cached in the AI jobs table', async () => {
    expect(await data.reader(omar)).toEqual({ id: omar, roles: [], locale: 'ar' });
    expect((await data.activeStaff()).some((p) => p.id === sara)).toBe(true);
    const jobs = createPrismaAiJobStore(prisma);
    const subject = 'm-x:2026-12-17:en:abcdef012345';
    const { job } = await jobs.create({ kind: 'prep-brief', subjectId: subject, requestedById: owner, input: { facts: {} } }, new Date());
    expect(await cachedBriefSummary(jobs)(subject)).toBeNull();
    const [taken] = await jobs.claimDue('t', new Date(Date.now() + 1000), 60_000, 10).then((l) => l.filter((j) => j.id === job.id));
    await jobs.finish(job.id, taken!.leaseOwner!, { status: 'DONE', result: { summary: 'All clear.' } }, new Date());
    expect(await cachedBriefSummary(jobs)(subject)).toBe('All clear.');
  });
});
