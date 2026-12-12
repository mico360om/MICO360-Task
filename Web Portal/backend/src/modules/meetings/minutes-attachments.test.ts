import { describe, it, expect, vi } from 'vitest';
import { minutesFilesOf, withNotePictures } from './minutes-attachments';
import type { NoteRecord } from './note-repository';
import type { NoteFileRecord } from './note-file-repository';
import type { MinutesFile } from './minutes';

// Files on meetings (owner, 12 Dec 2026): what the minutes PDF lists under "Attachments" — the files of the notes it
// prints (an invitee's copy prints no live notes, so no files), named by their note, in the notes' order; and the
// pictures it reads for thumbnails (at most six per note, never failing the PDF).
const note = (id: string, type: NoteRecord['type'], body: string, at: number, format: 'PLAIN' | 'RICH' = 'PLAIN'): NoteRecord => ({
  id, meetingId: 'm1', agendaItemId: null, authorId: 'u1', type, body, bodyFormat: format, highlighted: false, taskId: null, actionItemId: null, decisionId: null, createdAt: new Date(at), editedAt: null,
});
const file = (id: string, noteId: string, filename: string, mimeType: string, at: number): NoteFileRecord => ({
  id, noteId, meetingId: 'm1', uploadedById: 'u1', filename, mimeType, sizeBytes: 10, storageKey: `k-${id}`, url: `/uploads/k-${id}`, createdAt: new Date(at),
});

describe('minutesFilesOf', () => {
  it('keeps the files of the printed notes, in the notes’ order (each note’s files oldest first), named by their note', () => {
    const notes = [note('n1', 'DECISION', 'Use the north gate for deliveries from Monday onwards, all trucks', 1), note('n2', 'DISCUSSION', '<p>Crane <strong>hours</strong></p>', 2, 'RICH')];
    const files = [file('f3', 'n2', 'crane.pdf', 'application/pdf', 30), file('f2', 'n1', 'b.jpg', 'image/jpeg', 20), file('f1', 'n1', 'a.jpg', 'image/jpeg', 10), file('fx', 'gone', 'x.pdf', 'application/pdf', 5)];
    const out = minutesFilesOf(notes, files, { DECISION: 'Decision', DISCUSSION: 'Discussion' });
    expect(out.map((f) => f.filename)).toEqual(['a.jpg', 'b.jpg', 'crane.pdf']);
    expect(out[0]).toMatchObject({ noteId: 'n1', isPicture: true, storageKey: 'k-f1', mimeType: 'image/jpeg' });
    expect(out[0]!.noteLabel).toBe('Decision: Use the north gate for deliveries from Monday…');
    expect(out[2]).toMatchObject({ noteLabel: 'Discussion: Crane hours', isPicture: false });
  });

  it('no printed notes, no files (an invitee’s copy)', () => {
    expect(minutesFilesOf([], [file('f1', 'n1', 'a.jpg', 'image/jpeg', 1)], {})).toEqual([]);
  });

  it('an SVG is not a picture the PDF shows', () => {
    expect(minutesFilesOf([note('n1', 'DISCUSSION', 'x', 1)], [file('f1', 'n1', 'logo.svg', 'image/svg+xml', 1)], {})[0]!.isPicture).toBe(false);
  });
});

describe('withNotePictures', () => {
  const pics = (n: number, noteId = 'n1'): MinutesFile[] => Array.from({ length: n }, (_, i) => ({ filename: `p${i}.jpg`, noteLabel: 'Decision: x', noteId, isPicture: true, storageKey: `${noteId}-${i}`, mimeType: 'image/jpeg' }));

  it('reads at most six pictures per note, made small; the rest are left unread', async () => {
    const read = vi.fn(async (key: string) => Buffer.from(key));
    const thumbnail = vi.fn(async (raw: Buffer) => Buffer.concat([Buffer.from('small:'), raw]));
    const out = await withNotePictures([...pics(8, 'n1'), ...pics(2, 'n2')], { read, thumbnail });
    expect(read).toHaveBeenCalledTimes(8);
    expect(out.filter((f) => f.noteId === 'n1' && f.picture).length).toBe(6);
    expect(out[0]!.picture!.toString()).toBe('small:n1-0');
    expect(out[6]!.picture).toBeUndefined();
    expect(out.filter((f) => f.noteId === 'n2' && f.picture).length).toBe(2);
  });

  it('a picture that cannot be read gets null (listed by name); nothing fails the PDF', async () => {
    const out = await withNotePictures(pics(2), { read: async (key) => (key.endsWith('0') ? null : Promise.reject(new Error('disk'))), thumbnail: async (raw) => raw });
    expect(out.map((f) => f.picture)).toEqual([null, null]);
  });

  it('other files are left as they are', async () => {
    const doc: MinutesFile = { filename: 'a.pdf', noteLabel: 'x', noteId: 'n1', isPicture: false, storageKey: 'k', mimeType: 'application/pdf' };
    const read = vi.fn(async () => Buffer.from('x'));
    expect(await withNotePictures([doc], { read })).toEqual([doc]);
    expect(read).not.toHaveBeenCalled();
  });
});
