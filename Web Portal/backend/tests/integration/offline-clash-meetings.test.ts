import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createNoteService } from '../../src/modules/meetings/note-service';
import { createPrismaNoteRepository } from '../../src/modules/meetings/prisma-note-repository';
import { createActionItemService } from '../../src/modules/meetings/action-item-service';
import { createPrismaActionItemRepository } from '../../src/modules/meetings/prisma-action-item-repository';
import { RepeatedCreateError } from '../../src/modules/offline/client-id';
import { EditConflictError } from '../../src/modules/offline/clash';

// Offline app (Task 5): meeting notes and action items on the real database (MySQL + MariaDB) — the version counts
// every update, a clash is found against the stored row, a repeated create answers the first row, and the
// version-checked write only lands while the row is still at the version that was read.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });

let ada: string;
let omar: string;
let meetingId: string;
const notes = createPrismaNoteRepository(prisma);
const noteService = createNoteService({ notes });
const items = createPrismaActionItemRepository(prisma);
const itemService = createActionItemService({ actionItems: items, timeZone: 'Asia/Muscat' });

async function cleanup() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: 'offl-mtg-' } }, select: { id: true } });
  const uids = users.map((u) => u.id);
  await prisma.meeting.deleteMany({ where: { createdById: { in: uids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
}

beforeAll(async () => {
  await prisma.$connect();
  await cleanup();
  const mk = (n: string, first: string) => prisma.user.create({ data: { email: `offl-mtg-${n}@mico360.test`, username: `offl-mtg-${n}`, passwordHash: 'x', firstName: first, lastName: 'Test' } });
  ada = (await mk('a', 'Ada')).id;
  omar = (await mk('o', 'Omar')).id;
  meetingId = (await prisma.meeting.create({ data: { title: 'Offline clashes', startAt: new Date('2026-12-01T09:00:00Z'), organizerId: ada, createdById: ada } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe('meeting notes on the database', () => {
  it('the version counts every update; a note edited since clashes, and the other fields are saved', async () => {
    const note = await noteService.addNote(meetingId, ada, { body: 'Original' });
    expect(note.version).toBe(0);
    const theirs = await noteService.updateNote(meetingId, note.id, { body: 'Their words' }, omar);
    expect(theirs.version).toBe(1);
    const err = await noteService.updateNote(meetingId, note.id, { body: 'Mine', highlighted: true }, ada, { baseVersion: 0, base: { body: 'Original', highlighted: false } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EditConflictError);
    const clash = err as EditConflictError;
    expect(clash.applied).toEqual(['highlighted']);
    expect(clash.clashes[0]).toMatchObject({ field: 'body', mine: 'Mine', theirs: 'Their words', changedBy: { id: omar } });
    const stored = await prisma.meetingNote.findUniqueOrThrow({ where: { id: note.id } });
    expect(stored).toMatchObject({ body: 'Their words', highlighted: true, version: 2 });
  });

  it('the version-checked write lands only at the version read', async () => {
    const note = await noteService.addNote(meetingId, ada, { body: 'Race' });
    expect(await notes.updateIfVersion!(note.id, 0, { highlighted: true })).toMatchObject({ highlighted: true, version: 1 });
    expect(await notes.updateIfVersion!(note.id, 0, { highlighted: false })).toBeNull();
    expect((await prisma.meetingNote.findUniqueOrThrow({ where: { id: note.id } })).highlighted).toBe(true);
  });

  it('a note sent twice with the same client id is made once', async () => {
    const first = await noteService.addNote(meetingId, ada, { body: 'Offline', clientId: 'tmp-n1' });
    const again = await noteService.addNote(meetingId, ada, { body: 'Offline', clientId: 'tmp-n1' }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<{ id: string }>).existing.id).toBe(first.id);
    expect(await prisma.meetingNote.count({ where: { authorId: ada, clientId: 'tmp-n1' } })).toBe(1);
  });
});

describe('action items on the database', () => {
  it('a tick over someone else’s change clashes on status; the version counts every update', async () => {
    const item = await itemService.addItem(meetingId, ada, { description: 'Send the quote' });
    expect(item.version).toBe(0);
    await itemService.setStatus(item.id, 'CANCELLED');
    const err = await itemService.updateChecked(item.id, { status: 'COMPLETED' }, { baseVersion: 0, base: { status: 'OPEN' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EditConflictError);
    expect((err as EditConflictError).clashes[0]).toMatchObject({ field: 'status', mine: 'COMPLETED', theirs: 'CANCELLED' });
    expect((await prisma.actionItem.findUniqueOrThrow({ where: { id: item.id } })).version).toBe(1);
  });

  it('an unchanged item is ticked in one conditional write', async () => {
    const item = await itemService.addItem(meetingId, ada, { description: 'Book the room' });
    const done = await itemService.updateChecked(item.id, { status: 'COMPLETED' }, { baseVersion: 0, base: { status: 'OPEN' } });
    expect(done).toMatchObject({ status: 'COMPLETED', progress: 100, version: 1 });
  });

  it('an item sent twice with the same client id is made once', async () => {
    const first = await itemService.addItem(meetingId, ada, { description: 'Offline item', clientId: 'tmp-ai1' });
    const again = await itemService.addItem(meetingId, ada, { description: 'Offline item', clientId: 'tmp-ai1' }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<{ id: string }>).existing.id).toBe(first.id);
    expect(await prisma.actionItem.count({ where: { createdById: ada, clientId: 'tmp-ai1' } })).toBe(1);
  });
});
