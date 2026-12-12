/**
 * Files on meetings (owner, 12 Dec 2026): drawings, site photos and documents on a meeting's notes (a decision
 * is a note of type DECISION). Kept in the `meeting_note_attachments` table, stored and checked as task files are
 * (modules/tasks/attachment-*.ts): the same limits, types, picture shrinking, private file links and offline repeats.
 */
export interface NoteFileRecord {
  id: string;
  noteId: string;
  meetingId: string;
  uploadedById: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  /** The stored address (/uploads/<key>); signed for the person asking before it goes out. */
  url: string;
  createdAt: Date;
}

export interface CreateNoteFileData {
  noteId: string;
  uploadedById: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  /** Offline app: the id the installed app gave the file (X-Client-Id); unique per uploader. */
  clientId?: string;
}

export interface NoteFileRepository {
  /** With a `clientId` already used by this uploader: throws ClientIdTakenError (offline/client-id.ts). */
  create(data: CreateNoteFileData): Promise<NoteFileRecord>;
  /** One file of a note that is not deleted, or null. */
  findById(id: string): Promise<NoteFileRecord | null>;
  /** Every file on the meeting's notes that are not deleted, newest first. */
  listByMeeting(meetingId: string): Promise<NoteFileRecord[]>;
  /** Offline app: the file this person uploaded under a client id (any note), or null. */
  findByClientId(uploadedById: string, clientId: string): Promise<NoteFileRecord | null>;
  delete(id: string): Promise<void>;
}
