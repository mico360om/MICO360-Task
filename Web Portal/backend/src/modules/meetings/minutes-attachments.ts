import { noteText } from '../../lib/rich-text';
import { isPicture, readPdfPicture, type PictureReader } from '../tasks/task-export';
import { MAX_NOTE_PICTURES, type MinutesFile } from './minutes';
import type { NoteRecord } from './note-repository';
import type { NoteFileRecord } from './note-file-repository';

/** How much of a note's words name it under "Attachments". */
const LABEL_WORDS = 48;

/** A note as the minutes' "Attachments" name it: its kind and the start of its words ("Decision: Use the north gate…"). */
function labelOf(n: NoteRecord, typeLabels: Record<string, string>): string {
  const words = noteText({ body: n.body, bodyFormat: n.bodyFormat ?? 'PLAIN' }).replace(/\s+/g, ' ').trim();
  let short = words;
  if (words.length > LABEL_WORDS) {
    const cut = words.slice(0, LABEL_WORDS);
    const space = cut.lastIndexOf(' ');
    short = `${(space > 20 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
  }
  const kind = typeLabels[n.type] ?? n.type;
  return short ? `${kind}: ${short}` : kind;
}

/**
 * Files on meetings (owner, 12 Dec 2026): the files the minutes list — only those of the notes they print (an
 * invitee's copy prints no live notes, so it lists none), in the notes' order, each note's files oldest first.
 */
export function minutesFilesOf(notes: NoteRecord[], files: NoteFileRecord[], typeLabels: Record<string, string>): MinutesFile[] {
  const out: MinutesFile[] = [];
  for (const n of notes) {
    const own = files.filter((f) => f.noteId === n.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    if (own.length === 0) continue;
    const noteLabel = labelOf(n, typeLabels);
    for (const f of own) out.push({ filename: f.filename, noteLabel, noteId: n.id, isPicture: isPicture(f.mimeType), storageKey: f.storageKey, mimeType: f.mimeType });
  }
  return out;
}

/**
 * The pictures read for the minutes' thumbnails: at most MAX_NOTE_PICTURES per note (trying at most twice that
 * many), one at a time, made small; one that can't be read gets null (it is listed by name), the rest stay unread
 * (counted in "+N more"). Nothing here ever fails the PDF.
 */
export async function withNotePictures(files: MinutesFile[], reader: PictureReader): Promise<MinutesFile[]> {
  const read = new Map<string, number>();
  const tried = new Map<string, number>();
  const out: MinutesFile[] = [];
  for (const f of files) {
    const got = read.get(f.noteId) ?? 0;
    const tries = tried.get(f.noteId) ?? 0;
    if (!f.isPicture || !f.storageKey || got >= MAX_NOTE_PICTURES || tries >= MAX_NOTE_PICTURES * 2) {
      out.push(f);
      continue;
    }
    tried.set(f.noteId, tries + 1);
    const picture = await readPdfPicture(f.storageKey, reader).catch(() => null);
    if (picture) read.set(f.noteId, got + 1);
    out.push({ ...f, picture });
  }
  return out;
}
