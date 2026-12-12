import { describe, it, expect, vi } from 'vitest';
import { createNoteFileService } from './note-file-service';
import type { CreateNoteFileData, NoteFileRecord, NoteFileRepository } from './note-file-repository';
import type { AttachmentStorage } from '../tasks/attachment-repository';
import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { ClientIdTakenError, RepeatedCreateError } from '../offline/client-id';
import { solidPng } from '../../lib/test-images';

const TINY_PNG = solidPng(4, 4);

// Files on meetings (owner, 12 Dec 2026): a meeting note's files are checked, shrunk and stored as task files are.
const NOTES: Record<string, { meetingId: string }> = { n1: { meetingId: 'm1' }, n2: { meetingId: 'm1' }, n9: { meetingId: 'm2' } };

function world(opts: { maxTotalBytesPerNote?: number; failCreate?: boolean } = {}) {
  const changed: string[] = [];
  const rows = new Map<string, NoteFileRecord & { clientId?: string }>();
  const disk = new Map<string, Buffer>();
  const places: unknown[] = [];
  let n = 0;
  const repo: NoteFileRepository = {
    async create(data: CreateNoteFileData) {
      if (opts.failCreate) throw new Error('db down');
      if (data.clientId && [...rows.values()].some((r) => r.uploadedById === data.uploadedById && r.clientId === data.clientId)) throw new ClientIdTakenError();
      const id = `f${rows.size + 1}`;
      const row = { id, meetingId: NOTES[data.noteId]!.meetingId, url: `/uploads/${data.storageKey}`, createdAt: new Date(2026, 11, 12, 10, rows.size), ...data };
      rows.set(id, row);
      return row;
    },
    async findById(id) {
      return rows.get(id) ?? null;
    },
    async listByMeeting(meetingId) {
      return [...rows.values()].filter((r) => r.meetingId === meetingId).reverse();
    },
    async findByClientId(uploadedById, clientId) {
      return [...rows.values()].find((r) => r.uploadedById === uploadedById && r.clientId === clientId) ?? null;
    },
    async delete(id) {
      rows.delete(id);
    },
  };
  const storage: AttachmentStorage = {
    async save(file, place) {
      places.push(place);
      const key = `k${++n}`;
      disk.set(key, file.content);
      return { storageKey: key, url: `/uploads/${key}`, sizeBytes: file.content.length };
    },
    async remove(key) {
      disk.delete(key);
    },
  };
  const shrinkImage = vi.fn(async (content: Buffer) => content.subarray(0, Math.max(1, content.length - 1)));
  const service = createNoteFileService({
    repo,
    storage,
    noteOf: async (meetingId, noteId) => {
      if (NOTES[noteId]?.meetingId !== meetingId) throw new NotFoundError('Note not found.');
      return { id: noteId };
    },
    maxSizeBytes: 1000,
    allowedMimeTypes: ['text/plain', 'image/png', 'application/pdf'],
    shrinkImage,
    companyOfMeeting: async () => 'acme-co',
    ...(opts.maxTotalBytesPerNote !== undefined ? { maxTotalBytesPerNote: opts.maxTotalBytesPerNote } : {}),
    fileRetryPauseMs: 0,
    onChanged: (meetingId) => {
      changed.push(meetingId);
    },
  });
  return { service, rows, disk, places, shrinkImage, changed };
}

const text = (name = 'site notes.txt', body = 'Contoso tower, level 3') => ({ filename: name, mimeType: 'text/plain', content: Buffer.from(body) });

describe('meeting note files', () => {
  it('stores a file on a note: under the meeting company, as meeting files, and lists it', async () => {
    const w = world();
    const rec = await w.service.upload('m1', 'n1', 'u1', text());
    expect(rec).toMatchObject({ noteId: 'n1', meetingId: 'm1', uploadedById: 'u1', filename: 'site notes.txt', mimeType: 'text/plain' });
    expect(w.places[0]).toMatchObject({ companyId: 'acme-co', userId: 'u1', type: 'meeting-files' });
    expect(await w.service.list('m1')).toHaveLength(1);
    expect(await w.service.list('m2')).toHaveLength(0);
    // The meeting's open pages hear of it (its live event).
    expect(w.changed).toEqual(['m1']);
  });

  it('a note of another meeting is not found (nothing stored)', async () => {
    const w = world();
    await expect(w.service.upload('m1', 'n9', 'u1', text())).rejects.toBeInstanceOf(NotFoundError);
    expect(w.disk.size).toBe(0);
  });

  it('the task file rules: empty, too large, a type not allowed, and bytes that are not what they say', async () => {
    const w = world();
    await expect(w.service.upload('m1', 'n1', 'u1', text('a.txt', ''))).rejects.toBeInstanceOf(ValidationError);
    await expect(w.service.upload('m1', 'n1', 'u1', text('a.txt', 'x'.repeat(1001)))).rejects.toThrow(/too large|larger|MB|KB/i);
    await expect(w.service.upload('m1', 'n1', 'u1', { filename: 'run.exe', mimeType: 'application/x-msdownload', content: Buffer.from('MZ') })).rejects.toThrow(/can’t be attached/);
    await expect(w.service.upload('m1', 'n1', 'u1', { filename: 'fake.png', mimeType: 'image/png', content: Buffer.from('not a picture') })).rejects.toBeInstanceOf(ValidationError);
    expect(w.disk.size).toBe(0);
  });

  it('a picture is made smaller before it is stored', async () => {
    const w = world();
    const rec = await w.service.upload('m1', 'n1', 'u1', { filename: 'site.png', mimeType: 'image/png', content: TINY_PNG });
    expect(w.shrinkImage).toHaveBeenCalledOnce();
    expect(rec.sizeBytes).toBe(TINY_PNG.length - 1);
  });

  it('a note has the same total limit as a task', async () => {
    const w = world({ maxTotalBytesPerNote: 30 });
    await w.service.upload('m1', 'n1', 'u1', text('a.txt', 'x'.repeat(20)));
    await expect(w.service.upload('m1', 'n1', 'u1', text('b.txt', 'y'.repeat(20)))).rejects.toThrow('This note has reached its file storage limit.');
    // Another note of the meeting has its own.
    await expect(w.service.upload('m1', 'n2', 'u1', text('b.txt', 'y'.repeat(20)))).resolves.toBeTruthy();
  });

  it('offline: a repeat (same uploader, same client id) answers the first file; on another note it is refused', async () => {
    const w = world();
    const first = await w.service.upload('m1', 'n1', 'u1', text(), { clientId: 'c-1' });
    const again = await w.service.upload('m1', 'n1', 'u1', text(), { clientId: 'c-1' }).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(RepeatedCreateError);
    expect((again as RepeatedCreateError<NoteFileRecord>).existing.id).toBe(first.id);
    await expect(w.service.upload('m1', 'n2', 'u1', text(), { clientId: 'c-1' })).rejects.toMatchObject({ code: 'CLIENT_ID_IN_USE' });
    expect(w.disk.size).toBe(1);
  });

  it('a row that cannot be saved leaves no stored bytes behind', async () => {
    const w = world({ failCreate: true });
    await expect(w.service.upload('m1', 'n1', 'u1', text())).rejects.toThrow('db down');
    expect(w.disk.size).toBe(0);
  });

  it('removes a file of this meeting (its row, then its bytes); another meeting’s file is not found', async () => {
    const w = world();
    const rec = await w.service.upload('m1', 'n1', 'u1', text());
    await expect(w.service.get('m2', rec.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(w.service.remove('m2', rec.id)).rejects.toBeInstanceOf(NotFoundError);
    const gone = await w.service.remove('m1', rec.id);
    expect(gone.filename).toBe('site notes.txt');
    expect(w.rows.size).toBe(0);
    expect(w.disk.size).toBe(0);
    expect(w.changed).toEqual(['m1', 'm1']);
  });
});
