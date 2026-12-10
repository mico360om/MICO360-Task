import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaMomImportStore } from '../../src/modules/meetings/prisma-mom-import';
import { planImport } from '../../src/modules/meetings/mom-import';
import { createActionItemService } from '../../src/modules/meetings/action-item-service';
import { createPrismaActionItemRepository } from '../../src/modules/meetings/prisma-action-item-repository';

// Import from previous MOM (owner, 2–3 Dec 2026) on a real database: one transaction, duplicates skipped on a
// second import, the original never changed, the chain of copies (done flows back; My Action Items shows the newest).
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const store = createPrismaMomImportStore(prisma, () => new Date('2026-12-03T08:00:00Z'));
const TAG = 'momimp-test';

let ids: Record<string, string> = {};

async function cleanup() {
  const meetings = (await prisma.meeting.findMany({ where: { title: { startsWith: TAG } }, select: { id: true } })).map((m) => m.id);
  // Copies first (the chain's links), then everything of the meetings.
  await prisma.actionItem.updateMany({ where: { meetingId: { in: meetings } }, data: { copiedFromId: null } });
  await prisma.actionItem.deleteMany({ where: { meetingId: { in: meetings } } });
  await prisma.meeting.deleteMany({ where: { id: { in: meetings } } });
  await prisma.project.deleteMany({ where: { code: 'MOMIMP' } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@momimp.test' } } });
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
  const user = (name: string) => prisma.user.create({ data: { email: `${name}@momimp.test`, username: `momimp-${name}`, passwordHash: 'x', firstName: name, lastName: 'Test' } });
  const omar = await user('omar');
  const sara = await user('sara');
  const project = await prisma.project.create({ data: { code: 'MOMIMP', name: 'Contoso Tower', createdById: omar.id, ownerId: omar.id } });
  const meeting = (title: string, startAt: string, extra: Record<string, unknown> = {}) =>
    prisma.meeting.create({ data: { title: `${TAG} ${title}`, startAt: new Date(startAt), organizerId: omar.id, createdById: omar.id, ...extra } });
  const src = await meeting('Weekly site review 1', '2026-11-24T06:00:00Z', { projectId: project.id });
  const tgt = await meeting('Weekly site review 2', '2026-12-01T06:00:00Z', { projectId: project.id });
  const older = await meeting('Kick-off', '2026-10-01T06:00:00Z', { projectId: project.id });
  const elsewhere = await meeting('Fabrikam call', '2026-11-30T06:00:00Z');
  await prisma.meetingAttendee.create({ data: { meetingId: src.id, userId: sara.id, department: 'Design' } });
  await prisma.meetingAttendee.create({ data: { meetingId: src.id, externalName: 'Pat', externalEmail: 'pat@fabrikam.example' } });
  const topic = await prisma.agendaItem.create({ data: { meetingId: src.id, title: 'Concrete pour', position: 0 } });
  await prisma.agendaItem.create({ data: { meetingId: tgt.id, title: 'Safety walk', position: 0 } });
  await prisma.agendaItem.create({ data: { meetingId: src.id, title: 'safety  WALK', position: 1 } });
  const open = await prisma.actionItem.create({ data: { meetingId: src.id, agendaItemId: topic.id, projectId: project.id, description: 'Order rebar', assigneeId: sara.id, dueDate: new Date('2026-12-05T00:00:00Z'), priority: 'HIGH', status: 'IN_PROGRESS', progress: 40, createdById: omar.id } });
  const done = await prisma.actionItem.create({ data: { meetingId: src.id, projectId: project.id, description: 'Book the crane', assigneeId: omar.id, status: 'COMPLETED', progress: 100, completedAt: new Date('2026-11-25T00:00:00Z'), createdById: omar.id } });
  await prisma.meetingNote.create({ data: { meetingId: src.id, authorId: omar.id, type: 'DECISION', body: '<p>Use <strong>Northwind</strong> rebar</p>', bodyFormat: 'RICH' } });
  await prisma.meetingNote.create({ data: { meetingId: src.id, authorId: omar.id, type: 'DISCUSSION', body: 'Pour moved to Thursday', agendaItemId: topic.id } });
  ids = { omar: omar.id, sara: sara.id, project: project.id, src: src.id, tgt: tgt.id, older: older.id, elsewhere: elsewhere.id, open: open.id, done: done.id, topic: topic.id };
});

async function importAll() {
  const contents = (await store.contents(ids.src!))!;
  const target = (await store.targetState(ids.tgt!))!;
  const plan = planImport(contents, target, {
    attendeeIds: contents.attendees.map((a) => a.id),
    agendaItemIds: contents.agenda.map((a) => a.id),
    actionItems: [{ id: ids.open! }, { id: ids.done!, assigneeId: ids.sara!, dueDate: new Date('2026-12-09T00:00:00Z') }],
    discussion: [0],
    decisions: [0],
  }, { canImportPeople: true });
  return store.apply(ids.tgt!, plan, ids.omar!);
}

describe('Import from previous MOM (integration)', () => {
  it('lists the same project’s meetings first, newest first, never the meeting itself; search narrows', async () => {
    const rows = await store.sources({ scope: { userId: ids.omar!, projectIds: null }, targetId: ids.tgt!, limit: 30 });
    const mine = rows.filter((r) => r.title.startsWith(TAG));
    expect(mine.map((r) => [r.title.replace(`${TAG} `, ''), r.related])).toEqual([
      ['Weekly site review 1', 'project'],
      ['Kick-off', 'project'],
      ['Fabrikam call', null],
    ]);
    expect(mine[0]!.projectName).toBe('Contoso Tower');
    const found = await store.sources({ scope: { userId: ids.omar!, projectIds: null }, targetId: ids.tgt!, q: 'fabrikam', limit: 30 });
    expect(found.map((r) => r.id)).toEqual([ids.elsewhere]);
    const byProject = await store.sources({ scope: { userId: ids.omar!, projectIds: null }, targetId: ids.tgt!, q: 'contoso tower', limit: 30 });
    expect(byProject.map((r) => r.id).sort()).toEqual([ids.src, ids.older].sort());
  });

  it('lists only meetings the person may open (the Meetings page’s scope)', async () => {
    // No active company and only this project: its meetings (not the standalone one).
    const rows = await store.sources({ scope: { userId: ids.sara!, projectIds: [ids.project!] }, targetId: ids.tgt!, limit: 30 });
    expect(rows.map((r) => r.id).sort()).toEqual([ids.src, ids.older].sort());
  });

  it('reads the earlier meeting’s contents; with no Final MOM its notes give the points (formatted text as words)', async () => {
    const c = (await store.contents(ids.src!))!;
    expect(c.attendees).toHaveLength(2);
    expect(c.agenda.map((a) => a.title)).toEqual(['Concrete pour', 'safety  WALK']);
    expect(c.notes).toEqual([
      { type: 'DECISION', text: 'Use Northwind rebar', agendaTitle: null },
      { type: 'DISCUSSION', text: 'Pour moved to Thursday', agendaTitle: 'Concrete pour' },
    ]);
  });

  // 1.34.1 (review 7 Dec 2026, row 17): the routes offer a draft Final MOM only to an editor — the store says which it is.
  it('says whether the earlier meeting’s Final MOM is a draft or final', async () => {
    expect((await store.contents(ids.src!))!.finalMinutesStatus).toBeUndefined();
    const content = JSON.stringify({ summary: 'Agreed', discussion: [], decisions: ['Use Northwind rebar'], risks: [], nextSteps: [] });
    await prisma.meetingMinutes.create({ data: { meetingId: ids.src!, content, status: 'SENT' } });
    expect((await store.contents(ids.src!))!.finalMinutesStatus).toBe('DRAFT');
    await prisma.meetingMinutes.update({ where: { meetingId: ids.src! }, data: { status: 'APPROVED' } });
    expect((await store.contents(ids.src!))!).toMatchObject({ finalMinutesStatus: 'APPROVED', finalMinutes: { decisions: ['Use Northwind rebar'] } });
  });

  it('imports everything chosen in one go; the copies are editable rows of this meeting, linked to the originals', async () => {
    const counts = await importAll();
    expect(counts).toEqual({ attendees: 2, agendaItems: 1, actionItems: 2, discussion: 1, decisions: 1, skipped: 1 });
    const people = await prisma.meetingAttendee.findMany({ where: { meetingId: ids.tgt }, orderBy: { createdAt: 'asc' } });
    expect(people.map((p) => [p.userId, p.externalEmail, p.isOrganizer, p.attendance, p.response, p.invitedAt])).toEqual([
      [ids.sara, null, false, 'INVITED', 'PENDING', null],
      [null, 'pat@fabrikam.example', false, 'INVITED', 'PENDING', null],
    ]);
    const agenda = await prisma.agendaItem.findMany({ where: { meetingId: ids.tgt }, orderBy: { position: 'asc' } });
    expect(agenda.map((a) => [a.title, a.position])).toEqual([['Safety walk', 0], ['Concrete pour', 1]]);
    const items = await prisma.actionItem.findMany({ where: { meetingId: ids.tgt }, orderBy: { description: 'asc' } });
    expect(items.map((i) => [i.description, i.status, i.progress, i.assigneeId, i.dueDate?.toISOString() ?? null, i.copiedFromId, i.createdById, i.projectId])).toEqual([
      ['Book the crane', 'COMPLETED', 100, ids.sara, '2026-12-09T00:00:00.000Z', ids.done, ids.omar, ids.project],
      ['Order rebar', 'IN_PROGRESS', 40, ids.sara, '2026-12-05T00:00:00.000Z', ids.open, ids.omar, ids.project],
    ]);
    // The copied item sits under the copied topic.
    expect(items[1]!.agendaItemId).toBe(agenda[1]!.id);
    const minutes = await prisma.meetingMinutes.findUniqueOrThrow({ where: { meetingId: ids.tgt } });
    expect(minutes.status).toBe('DRAFT');
    expect(JSON.parse(minutes.content)).toEqual({ summary: '', discussion: [{ topic: 'Concrete pour', text: 'Pour moved to Thursday' }], decisions: ['Use Northwind rebar'], risks: [], nextSteps: [] });
  });

  it('a second import of the same parts adds nothing (each skipped), and the original is unchanged', async () => {
    const before = await prisma.meeting.findUniqueOrThrow({ where: { id: ids.src }, include: { attendees: true, agendaItems: true, actionItems: true, notes: true, minutes: true } });
    await importAll();
    const again = await importAll();
    expect(again).toEqual({ attendees: 0, agendaItems: 0, actionItems: 0, discussion: 0, decisions: 0, skipped: 8 });
    expect(await prisma.actionItem.count({ where: { meetingId: ids.tgt } })).toBe(2);
    const after = await prisma.meeting.findUniqueOrThrow({ where: { id: ids.src }, include: { attendees: true, agendaItems: true, actionItems: true, notes: true, minutes: true } });
    expect(after).toEqual(before);
  });

  it('two imports at the same moment add each thing once', async () => {
    await Promise.all([importAll(), importAll()]);
    expect(await prisma.actionItem.count({ where: { meetingId: ids.tgt } })).toBe(2);
    expect(await prisma.meetingAttendee.count({ where: { meetingId: ids.tgt } })).toBe(2);
  });

  it('an approved Final MOM refuses discussion points and decisions, and nothing is written (all or nothing)', async () => {
    await prisma.meetingMinutes.create({ data: { meetingId: ids.tgt!, content: JSON.stringify({ summary: 'Done', discussion: [], decisions: [], risks: [], nextSteps: [] }), status: 'APPROVED' } });
    const contents = (await store.contents(ids.src!))!;
    // Planned while it was still a draft, saved after it became final.
    const target = { ...(await store.targetState(ids.tgt!))!, finalMinutes: null };
    const plan = planImport(contents, target, { attendeeIds: [], agendaItemIds: [ids.topic!], actionItems: [{ id: ids.open! }], discussion: [], decisions: [0] }, { canImportPeople: true });
    await expect(store.apply(ids.tgt!, plan, ids.omar!)).rejects.toThrow(/Reopen the Final MOM/);
    expect(await prisma.actionItem.count({ where: { meetingId: ids.tgt } })).toBe(0);
    expect(await prisma.agendaItem.count({ where: { meetingId: ids.tgt } })).toBe(1);
  });

  it('ticking the copy done marks the original done; My Action Items shows only the newest copy', async () => {
    await importAll();
    const repo = createPrismaActionItemRepository(prisma);
    const service = createActionItemService({ actionItems: repo, now: () => new Date('2026-12-03T09:00:00Z') });
    const mine = await service.listMine(ids.sara!, { admin: true });
    const rebar = mine.filter((i) => i.description === 'Order rebar');
    expect(rebar).toHaveLength(1);
    expect(rebar[0]!.meetingId).toBe(ids.tgt);
    // Security review (Dec 2026): older items close only through the person's own check (the route passes
    // it; here they may change the original). With no check, only the copy closes.
    await service.setStatus(rebar[0]!.id, 'COMPLETED', { mayClose: async () => true });
    const original = await prisma.actionItem.findUniqueOrThrow({ where: { id: ids.open } });
    expect([original.status, original.progress, original.completedAt?.toISOString()]).toEqual(['COMPLETED', 100, '2026-12-03T09:00:00.000Z']);
    expect(original.description).toBe('Order rebar'); // the words never change
    // The copy's meeting deleted: the original is listed again.
    await prisma.meeting.update({ where: { id: ids.tgt }, data: { deletedAt: new Date() } });
    expect((await service.listMine(ids.sara!, { admin: true })).some((i) => i.id === ids.open)).toBe(true);
  });

  it('deleting the original leaves the copy (its link cleared)', async () => {
    await importAll();
    await prisma.actionItem.delete({ where: { id: ids.open } });
    const copy = await prisma.actionItem.findFirstOrThrow({ where: { meetingId: ids.tgt, description: 'Order rebar' } });
    expect(copy.copiedFromId).toBeNull();
  });

  it('QA: the meeting’s action items say which earlier meeting each copy came from (title, date, id)', async () => {
    await importAll();
    const repo = createPrismaActionItemRepository(prisma);
    const items = await repo.listByMeeting(ids.tgt!);
    const rebar = items.find((i) => i.description === 'Order rebar')!;
    expect(rebar.copiedFrom).toEqual({ meetingId: ids.src, title: `${TAG} Weekly site review 1`, startAt: new Date('2026-11-24T06:00:00Z') });
    const originals = await repo.listByMeeting(ids.src!);
    expect(originals.every((i) => i.copiedFrom === null)).toBe(true);
    // The earlier meeting deleted: no link to it.
    await prisma.meeting.update({ where: { id: ids.src }, data: { deletedAt: new Date() } });
    expect((await repo.listByMeeting(ids.tgt!)).find((i) => i.description === 'Order rebar')!.copiedFrom).toBeNull();
  });
});

