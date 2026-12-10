import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createMeetingService } from '../../src/modules/meetings/meeting-service';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { createMeetingDuplicator } from '../../src/modules/meetings/meeting-duplicate';

// 1.25.3 (owner, 2 Dec): "Duplicate MOM does not copy all data". A duplicate carries everything written in the
// meeting — attendees, agenda, discussion points, decisions, action items (and every other note), checklists,
// comments, minutes — compared here field by field with the original, on the real database. Owner answers:
// "Fresh start" (nothing answered / attended / done in the copy) and "Give Option" for tasks (none / link / new).
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const duplicator = createMeetingDuplicator(prisma);
const service = createMeetingService({ meetings: createPrismaMeetingRepository(prisma), duplicator });

let ids: Record<string, string> = {};

async function cleanup() {
  const meetings = await prisma.meeting.findMany({ where: { OR: [{ title: { contains: 'dup-test' } }] }, select: { id: true } });
  const mids = meetings.map((m) => m.id);
  await prisma.actionItem.deleteMany({ where: { meetingId: { in: mids } } });
  await prisma.meeting.deleteMany({ where: { id: { in: mids } } }); // cascades attendees, agenda, notes, minutes
  const projects = await prisma.project.findMany({ where: { code: 'DUPT' }, select: { id: true } });
  const pids = projects.map((p) => p.id);
  await prisma.task.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.kanbanColumn.deleteMany({ where: { projectId: { in: pids } } });
  await prisma.project.deleteMany({ where: { id: { in: pids } } });
  await prisma.user.deleteMany({ where: { email: { in: ['dup-owner@mico360.test', 'dup-copier@mico360.test', 'dup-guest@mico360.test'] } } });
}

/** Everything in a meeting, as plain data, with the copy's own ids taken out (what is compared). */
async function contents(meetingId: string) {
  const m = await prisma.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    include: {
      attendees: { orderBy: { createdAt: 'asc' } },
      agendaItems: { orderBy: { position: 'asc' } },
      notes: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, include: { checklist: { orderBy: { position: 'asc' } }, comments: { orderBy: { createdAt: 'asc' } } } },
      actionItems: { orderBy: { createdAt: 'asc' } },
      minutes: true,
    },
  });
  const topic = new Map(m.agendaItems.map((a) => [a.id, a.title]));
  const noteBody = new Map(m.notes.map((n) => [n.id, n.body]));
  const itemText = new Map(m.actionItems.map((i) => [i.id, i.description]));
  return {
    meeting: m,
    attendees: m.attendees.map((a) => ({ userId: a.userId, externalName: a.externalName, externalEmail: a.externalEmail, role: a.role, department: a.department, isOrganizer: a.isOrganizer })),
    agenda: m.agendaItems.map((a) => ({ title: a.title, ownerId: a.ownerId, expectedMinutes: a.expectedMinutes, position: a.position, linkedPrevActionId: a.linkedPrevActionId })),
    notes: m.notes.map((n) => ({
      type: n.type,
      body: n.body,
      bodyFormat: n.bodyFormat,
      highlighted: n.highlighted,
      authorId: n.authorId,
      topic: n.agendaItemId ? topic.get(n.agendaItemId) : null,
      item: n.actionItemId ? itemText.get(n.actionItemId) : null,
      checklist: n.checklist.map((c) => c.text),
      comments: n.comments.map((c) => ({ authorId: c.authorId, body: c.body })),
    })),
    items: m.actionItems.map((i) => ({
      description: i.description,
      assigneeId: i.assigneeId,
      priority: i.priority,
      dueDate: i.dueDate?.toISOString() ?? null,
      projectId: i.projectId,
      topic: i.agendaItemId ? topic.get(i.agendaItemId) : null,
      fromNote: i.sourceNoteId ? (noteBody.get(i.sourceNoteId) ?? 'ANOTHER MEETING') : null,
    })),
    minutes: m.minutes?.content ?? null,
  };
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
  const user = (email: string, first: string) => prisma.user.create({ data: { email, username: email.split('@')[0]!, passwordHash: 'x', firstName: first, lastName: 'Test' } });
  const owner = await user('dup-owner@mico360.test', 'Owner');
  const copier = await user('dup-copier@mico360.test', 'Copier');
  const guest = await user('dup-guest@mico360.test', 'Guest');
  const project = await prisma.project.create({ data: { code: 'DUPT', name: 'Duplicate test', createdById: owner.id, ownerId: owner.id } });
  const todo = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', category: 'TODO', position: 0 } });
  const task = await prisma.task.create({ data: { key: 'DUPT-1', title: 'Order the rebar', projectId: project.id, columnId: todo.id, createdById: owner.id, priority: 'HIGH' } });
  const infoTask = await prisma.task.create({ data: { key: 'DUPT-2', title: 'Check the crane licence', projectId: project.id, columnId: todo.id, createdById: owner.id } });

  // A simple record: a title, a time, nothing else.
  const simple = await prisma.meeting.create({ data: { title: 'dup-test simple', organizerId: owner.id, createdById: owner.id, startAt: new Date('2026-11-05T06:00:00Z') } });

  // A detailed record, held and minuted, with everything filled in.
  const m = await prisma.meeting.create({
    data: {
      title: 'dup-test detailed',
      description: 'Weekly site review',
      category: 'Site',
      status: 'COMPLETED',
      projectId: project.id,
      organizerId: owner.id,
      createdById: owner.id,
      location: 'Site office',
      onlineLink: 'https://meet.example.com/abc',
      startAt: new Date('2026-11-05T06:00:00Z'),
      endAt: new Date('2026-11-05T07:00:00Z'),
      timeZone: 'Asia/Muscat',
      transcript: 'Owner: we start with safety.',
      invitesSentAt: new Date('2026-11-01T06:00:00Z'),
      reminderSentAt: new Date('2026-11-05T05:00:00Z'),
    },
  });
  await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: owner.id, role: 'REQUIRED', attendance: 'PRESENT', response: 'ACCEPTED', respondedAt: new Date(), invitedAt: new Date(), department: 'Projects', isOrganizer: true, createdAt: new Date('2026-11-01T06:00:00Z') } });
  await prisma.meetingAttendee.create({ data: { meetingId: m.id, userId: guest.id, role: 'OPTIONAL', attendance: 'ABSENT', response: 'DECLINED', respondedAt: new Date(), invitedAt: new Date(), createdAt: new Date('2026-11-01T06:01:00Z') } });
  await prisma.meetingAttendee.create({ data: { meetingId: m.id, externalName: 'Fabrikam engineer', externalEmail: 'eng@fabrikam.example', role: 'REQUIRED', attendance: 'PRESENT', response: 'ACCEPTED', createdAt: new Date('2026-11-01T06:02:00Z') } });
  const safety = await prisma.agendaItem.create({ data: { meetingId: m.id, title: 'Safety', ownerId: owner.id, expectedMinutes: 10, position: 0, completed: true, linkedPrevActionId: 'an-earlier-item' } });
  const progress = await prisma.agendaItem.create({ data: { meetingId: m.id, title: 'Progress', position: 1, completed: true } });
  const at = (min: number) => new Date(Date.UTC(2026, 10, 5, 6, min));
  const note = (body: string, type: 'DISCUSSION' | 'DECISION' | 'ACTION' | 'ISSUE' | 'QUESTION' | 'INFORMATION', min: number, extra: Record<string, unknown> = {}) =>
    prisma.meetingNote.create({ data: { meetingId: m.id, authorId: owner.id, type, body, createdAt: at(min), ...extra } });
  const discussion = await note('<p>Scaffold <strong>tags</strong> checked</p>', 'DISCUSSION', 1, { agendaItemId: safety.id, bodyFormat: 'RICH', highlighted: true, editedAt: new Date(), editedById: owner.id });
  await note('Pour on Sunday', 'DECISION', 2, { agendaItemId: progress.id });
  const action = await note('Order the rebar', 'ACTION', 3, { agendaItemId: progress.id, taskId: task.id });
  await note('Crane licence expires', 'ISSUE', 4, { taskId: infoTask.id });
  await note('Who signs the permit?', 'QUESTION', 5);
  await note('Client visits Tuesday', 'INFORMATION', 6);
  await note('Old idea', 'DISCUSSION', 7, { deletedAt: new Date() });
  await prisma.meetingNoteChecklistItem.create({ data: { noteId: discussion.id, text: 'Level 1', done: true, position: 0 } });
  await prisma.meetingNoteChecklistItem.create({ data: { noteId: discussion.id, text: 'Level 2', position: 1 } });
  await prisma.meetingNoteComment.create({ data: { noteId: discussion.id, authorId: guest.id, body: 'Level 3 too?', createdAt: at(20) } });
  // The item "Create task" made for the action note, and one typed straight into Action items.
  const made = await prisma.actionItem.create({ data: { meetingId: m.id, agendaItemId: progress.id, sourceNoteId: action.id, projectId: project.id, description: 'Order the rebar', assigneeId: guest.id, priority: 'HIGH', status: 'IN_PROGRESS', progress: 50, dueDate: new Date('2026-11-12T00:00:00Z'), taskId: task.id, createdById: owner.id, createdAt: at(3) } });
  await prisma.meetingNote.update({ where: { id: action.id }, data: { actionItemId: made.id } });
  await prisma.actionItem.create({ data: { meetingId: m.id, description: 'Send the drawings', assigneeId: owner.id, status: 'COMPLETED', progress: 100, completedAt: new Date(), createdById: owner.id, createdAt: at(8) } });
  await prisma.meetingMinutes.create({ data: { meetingId: m.id, content: '# Minutes\nAll agreed.', status: 'SENT', approvedById: owner.id, approvedAt: new Date(), sentAt: new Date(), clientVisible: true, clientVisibleProjectId: project.id, clientShowRisks: true } });

  ids = { owner: owner.id, copier: copier.id, guest: guest.id, simple: simple.id, detailed: m.id, task: task.id, infoTask: infoTask.id, project: project.id };
});

describe('Duplicate MOM copies everything (integration)', () => {
  it('a simple record: a new, unique draft of the same meeting, the original unchanged', async () => {
    const before = await contents(ids.simple!);
    const copy = await service.duplicateMeeting(ids.simple!, ids.copier!);
    expect(copy.id).not.toBe(ids.simple);
    expect(copy.title).toBe('Copy of dup-test simple');
    expect(copy.status).toBe('DRAFT');
    expect(copy.organizerId).toBe(ids.copier);
    const after = await contents(copy.id);
    expect({ ...after, meeting: undefined }).toEqual({ ...before, meeting: undefined });
    expect(await contents(ids.simple!)).toEqual(before);
  });

  it('a detailed record: every attendee, topic, note of every kind, checklist, comment, action item and the minutes', async () => {
    const before = await contents(ids.detailed!);
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!, 'none', { draftMinutes: true });
    const after = await contents(copy.id);

    // The meeting's own details.
    for (const k of ['description', 'category', 'projectId', 'location', 'onlineLink', 'startAt', 'endAt', 'timeZone', 'transcript'] as const) {
      expect(after.meeting[k], k).toEqual(before.meeting[k]);
    }
    expect(after.attendees).toEqual(before.attendees);
    expect(after.attendees).toHaveLength(3);
    expect(after.agenda).toEqual(before.agenda);
    expect(after.notes).toEqual(before.notes.map((n) => ({ ...n })));
    expect(after.notes.map((n) => n.type)).toEqual(['DISCUSSION', 'DECISION', 'ACTION', 'ISSUE', 'QUESTION', 'INFORMATION']); // not the deleted one
    expect(after.items).toEqual(before.items);
    expect(after.items[0]!.fromNote).toBe('Order the rebar'); // the copy's own note, not the original's
    expect(after.minutes).toBe('# Minutes\nAll agreed.');

    // Every row is the copy's own.
    const orig = before.meeting;
    const mine = after.meeting;
    expect(mine.attendees.every((a) => !orig.attendees.some((o) => o.id === a.id))).toBe(true);
    expect(mine.agendaItems.every((a) => !orig.agendaItems.some((o) => o.id === a.id))).toBe(true);
    expect(mine.notes.every((n) => !orig.notes.some((o) => o.id === n.id))).toBe(true);
    expect(mine.notes.every((n) => !n.agendaItemId || mine.agendaItems.some((a) => a.id === n.agendaItemId))).toBe(true);
    expect(mine.actionItems.every((i) => !i.agendaItemId || mine.agendaItems.some((a) => a.id === i.agendaItemId))).toBe(true);
    expect(mine.notes.every((n) => !n.actionItemId || mine.actionItems.some((i) => i.id === n.actionItemId))).toBe(true);
  });

  it('"Fresh start": nothing answered, attended, done, sent or approved in the copy', async () => {
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!, 'none', { draftMinutes: true });
    const m = (await contents(copy.id)).meeting;
    expect(m.status).toBe('DRAFT');
    expect(m.invitesSentAt).toBeNull();
    expect(m.reminderSentAt).toBeNull();
    expect(m.recurrenceRule).toBeNull();
    expect(m.attendees.every((a) => a.attendance === 'INVITED' && a.response === 'PENDING' && !a.respondedAt && !a.invitedAt)).toBe(true);
    expect(m.agendaItems.every((a) => !a.completed)).toBe(true);
    expect(m.actionItems.every((i) => i.status === 'OPEN' && i.progress === 0 && !i.completedAt && i.createdById === ids.copier)).toBe(true);
    expect(m.notes.flatMap((n) => n.checklist).every((c) => !c.done)).toBe(true);
    expect(m.notes.every((n) => !n.editedAt && !n.editedById && !n.decisionId)).toBe(true);
    expect(m.minutes).toMatchObject({ status: 'DRAFT', approvedById: null, approvedAt: null, sentAt: null, clientVisible: false, clientVisibleProjectId: null, clientShowRisks: false });
  });

  it('the original is left exactly as it was', async () => {
    const before = await contents(ids.detailed!);
    await service.duplicateMeeting(ids.detailed!, ids.copier!, 'link');
    await service.duplicateMeeting(ids.detailed!, ids.copier!, 'new');
    expect(await contents(ids.detailed!)).toEqual(before);
  });

  it('the copy is editable and saves: its notes, topics and items change without touching the original', async () => {
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!);
    const m = (await contents(copy.id)).meeting;
    await service.updateMeeting(copy.id, { title: 'dup-test next week', startAt: new Date('2026-11-12T06:00:00Z'), endAt: new Date('2026-11-12T07:00:00Z') });
    await prisma.meetingNote.update({ where: { id: m.notes[0]!.id }, data: { body: 'Changed in the copy' } });
    await prisma.agendaItem.update({ where: { id: m.agendaItems[0]!.id }, data: { title: 'Safety first' } });
    await prisma.actionItem.update({ where: { id: m.actionItems[0]!.id }, data: { status: 'COMPLETED' } });
    const saved = await contents(copy.id);
    expect(saved.meeting.title).toBe('dup-test next week');
    expect(saved.notes[0]!.body).toBe('Changed in the copy');
    expect(saved.agenda[0]!.title).toBe('Safety first');
    const orig = await contents(ids.detailed!);
    expect(orig.meeting.title).toBe('dup-test detailed');
    expect(orig.notes[0]!.body).toBe('<p>Scaffold <strong>tags</strong> checked</p>');
    expect(orig.agenda[0]!.title).toBe('Safety');
    expect(orig.meeting.actionItems[0]!.status).toBe('IN_PROGRESS');
  });

  it('tasks "none" (default): the copy’s notes and items are not linked to the original’s tasks', async () => {
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!);
    const m = (await contents(copy.id)).meeting;
    expect(m.notes.every((n) => n.taskId === null)).toBe(true);
    expect(m.actionItems.every((i) => i.taskId === null)).toBe(true);
    expect(m.actionItems).toHaveLength(2);
    expect(copy.taskNotes).toBeUndefined();
  });

  it('tasks "link": linked to the same tasks', async () => {
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!, 'link');
    const m = (await contents(copy.id)).meeting;
    expect(m.notes.find((n) => n.type === 'ACTION')!.taskId).toBe(ids.task);
    expect(m.notes.find((n) => n.type === 'ISSUE')!.taskId).toBe(ids.infoTask);
    expect(m.actionItems.find((i) => i.description === 'Order the rebar')!.taskId).toBe(ids.task);
  });

  it('tasks "new": no links to the old tasks; the item made with a task is left for the new task to make again (no double), with what to make', async () => {
    const copy = await service.duplicateMeeting(ids.detailed!, ids.copier!, 'new');
    const m = (await contents(copy.id)).meeting;
    expect(m.notes.every((n) => n.taskId === null)).toBe(true);
    expect(m.actionItems.map((i) => i.description)).toEqual(['Send the drawings']);
    const action = m.notes.find((n) => n.type === 'ACTION')!;
    const issue = m.notes.find((n) => n.type === 'ISSUE')!;
    expect(action.actionItemId).toBeNull();
    expect(copy.taskNotes).toEqual([
      { noteId: action.id, overrides: { title: 'Order the rebar', priority: 'HIGH', projectId: ids.project, assigneeId: ids.guest, dueDate: '2026-11-12T00:00:00.000Z' } },
      { noteId: issue.id, overrides: { title: 'Check the crane licence', priority: 'NORMAL', projectId: ids.project } },
    ]);
  });

  // 1.34.1 (review 7 Dec 2026, row 17): the Final MOM panel's rule — a draft only for an editor of the original.
  it('the minutes: a draft comes along only for someone who may edit the original; final minutes for anyone', async () => {
    // The detailed record's minutes are not APPROVED (SENT reads as a draft, as the Final MOM panel reads it).
    const viewOnly = await service.duplicateMeeting(ids.detailed!, ids.copier!);
    expect((await contents(viewOnly.id)).minutes).toBeNull();
    const editor = await service.duplicateMeeting(ids.detailed!, ids.copier!, 'none', { draftMinutes: true });
    expect((await contents(editor.id)).minutes).toBe('# Minutes\nAll agreed.');
    await prisma.meetingMinutes.update({ where: { meetingId: ids.detailed! }, data: { status: 'APPROVED' } });
    const approved = await service.duplicateMeeting(ids.detailed!, ids.copier!); // the record is made again for each test
    expect((await contents(approved.id)).minutes).toBe('# Minutes\nAll agreed.');
  });

  it('linkedTaskCount: how many tasks the meeting’s notes and items are linked to (asks the question or not)', async () => {
    expect(await duplicator.linkedTaskCount(ids.detailed!)).toBe(2);
    expect(await duplicator.linkedTaskCount(ids.simple!)).toBe(0);
  });
});
