import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { testPrisma } from './test-prisma';
import { createPrismaNoteFileRepository } from '../../src/modules/meetings/prisma-note-file-repository';
import { createNoteFileService } from '../../src/modules/meetings/note-file-service';
import { createPrismaFileRowsStore } from '../../src/modules/files/file-access';
import { createUploadPlaces } from '../../src/modules/files/upload-places';
import { RepeatedCreateError } from '../../src/modules/offline/client-id';
import type { AttachmentStorage } from '../../src/modules/tasks/attachment-repository';

// Files on meetings (owner, 12 Dec 2026) on a real database (TEST_DATABASE_URL, migrations applied; MySQL 8 and
// MariaDB 11.8): the meeting_note_attachments rows, newest first; a deleted note's files are hidden and refused; a
// repeated offline upload finds the first file (unique uploader + client id); the private file link check finds the
// meeting behind a stored name and its companies.
const prisma = testPrisma();
const repo = createPrismaNoteFileRepository(prisma);
const rows = createPrismaFileRowsStore(prisma);
const places = createUploadPlaces(prisma);
let w: CompanyWorld;
let n = 0;
const tag = `mnf${Date.now().toString(36)}`;
const storage: AttachmentStorage = {
  async save(file) {
    n += 1;
    return { storageKey: `${tag}-${n}.txt`, url: `/uploads/${tag}-${n}.txt`, sizeBytes: file.content.length };
  },
  async remove() {},
};
const service = createNoteFileService({
  repo,
  storage,
  noteOf: async (meetingId, noteId) => {
    const note = await prisma.meetingNote.findFirst({ where: { id: noteId, meetingId, deletedAt: null }, select: { id: true } });
    if (!note) throw new Error('Note not found.');
    return note;
  },
  maxSizeBytes: 1024,
  allowedMimeTypes: [],
});
const file = (name = 'Contoso site walk.txt') => ({ filename: name, mimeType: 'text/plain', content: Buffer.from('Level 3 slab, north side') });

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
});
afterAll(async () => {
  if (w) {
    await prisma.meetingNote.deleteMany({ where: { meetingId: { in: Object.values(w.meetings) } } });
    await dropCompanyWorld(prisma, w);
  }
  await prisma.$disconnect();
});

describe('meeting note files on the database', () => {
  it('keeps a file on a note and lists the meeting’s files newest first, with their stored address', async () => {
    const a = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file('first.txt'));
    const b = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file('second.txt'));
    expect(a).toMatchObject({ noteId: w.notes.MA, meetingId: w.meetings.MA, filename: 'first.txt', mimeType: 'text/plain' });
    expect(a.url).toBe(`/uploads/${a.storageKey}`);
    const listed = await service.list(w.meetings.MA);
    expect(listed.map((f) => f.id).slice(0, 2)).toEqual([b.id, a.id]);
    expect(await service.list(w.meetings.MB)).toEqual([]);
    expect(await repo.findById(a.id)).toMatchObject({ id: a.id, meetingId: w.meetings.MA });
  });

  it('a deleted note’s files are hidden and its stored names refused; restored, they come back', async () => {
    const note = await prisma.meetingNote.create({ data: { meetingId: w.meetings.MA, authorId: w.people.ana, body: 'Fabrikam drawing', type: 'DECISION' } });
    const rec = await service.upload(w.meetings.MA, note.id, w.people.ana, file('drawing.txt'));
    expect((await rows.rowsOf(rec.storageKey)).meetingIds).toEqual([w.meetings.MA]);
    await prisma.meetingNote.update({ where: { id: note.id }, data: { deletedAt: new Date() } });
    expect((await service.list(w.meetings.MA)).some((f) => f.id === rec.id)).toBe(false);
    expect(await repo.findById(rec.id)).toBeNull();
    expect((await rows.rowsOf(rec.storageKey)).meetingIds ?? []).toEqual([]);
    await prisma.meetingNote.update({ where: { id: note.id }, data: { deletedAt: null } });
    expect((await service.list(w.meetings.MA)).some((f) => f.id === rec.id)).toBe(true);
  });

  it('removes a file’s row', async () => {
    const rec = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file('gone.txt'));
    await service.remove(w.meetings.MA, rec.id);
    expect(await prisma.meetingNoteAttachment.count({ where: { id: rec.id } })).toBe(0);
  });

  it('offline: a repeat answers the first file; the database refuses a second row for the same uploader + client id', async () => {
    const first = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file(), { clientId: `${tag}-c1` });
    const again = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file(), { clientId: `${tag}-c1` }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<{ id: string }>).existing.id).toBe(first.id);
    const row = (clientId?: string) =>
      prisma.meetingNoteAttachment.create({ data: { noteId: w.notes.MA, uploadedById: w.people.bob, fileName: 'x.txt', mimeType: 'text/plain', sizeBytes: 1, storageKey: `${tag}-raw`, ...(clientId ? { clientId } : {}) } });
    await row(`${tag}-c2`);
    await expect(row(`${tag}-c2`)).rejects.toMatchObject({ code: 'P2002' });
    await row();
    await expect(row()).resolves.toBeTruthy();
  });

  it('a stored name finds its meeting and the companies behind it (project meeting: the project’s; standalone: its own)', async () => {
    const projectFile = await service.upload(w.meetings.MA, w.notes.MA, w.people.ana, file('p.txt'));
    const found = await rows.rowsOf(projectFile.storageKey);
    expect(found).toMatchObject({ taskIds: [], chats: [], meetingIds: [w.meetings.MA] });
    expect(found.companyIds).toContain(w.companies.A);

    const note = await prisma.meetingNote.create({ data: { meetingId: w.meetings.MN_A, authorId: w.people.amy, body: 'Northwind visit' } });
    const standalone = await service.upload(w.meetings.MN_A, note.id, w.people.amy, file('s.txt'));
    expect(await rows.rowsOf(standalone.storageKey)).toMatchObject({ meetingIds: [w.meetings.MN_A], companyIds: [w.companies.A] });
  });

  it('files are kept under the meeting’s company', async () => {
    expect(await places.companyOfMeeting!(w.meetings.MA)).toBe(w.companies.A);
    expect(await places.companyOfMeeting!(w.meetings.MN_B)).toBe(w.companies.B);
    expect(await places.companyOfMeeting!('no-such-meeting')).toBeNull();
  });
});
