export type MeetingNoteType = 'DISCUSSION' | 'DECISION' | 'ACTION' | 'ISSUE' | 'QUESTION' | 'INFORMATION';

/** PLAIN text, or RICH: formatted text in the fixed HTML form of lib/rich-text.ts. */
export type NoteBodyFormat = 'PLAIN' | 'RICH';

/**
 * 27 Dec 2026: one of the people a decision was decided by — a portal user (`userId`) or a guest of the meeting
 * (`attendeeId`, their row on it). `name` as it reads now; someone since taken off the meeting keeps theirs.
 */
export interface NoteDecider {
  userId: string | null;
  attendeeId: string | null;
  name: string;
}

/** A decider as it is stored: a guest with the name and email they had on the meeting. */
export interface NoteDeciderData {
  userId: string | null;
  attendeeId: string | null;
  guestName: string | null;
  guestEmail: string | null;
}

export interface NoteRecord {
  id: string;
  meetingId: string;
  agendaItemId: string | null;
  authorId: string;
  type: MeetingNoteType;
  body: string;
  /** How `body` is written (PLAIN when not given). */
  bodyFormat?: NoteBodyFormat;
  highlighted: boolean;
  /** Set when this note has been promoted to a board Task (Phase 4). */
  taskId: string | null;
  actionItemId: string | null;
  decisionId: string | null;
  createdAt: Date;
  editedAt: Date | null;
  /** 1.22.1: who last changed what the note says (the author, the organizer or an administrator). */
  editedById?: string | null;
  /** Offline app: counts every change (online too), so a change made on an older copy is noticed. Absent in older stand-ins. */
  version?: number;
  /** Offline app: when the note last changed. Absent in older stand-ins. */
  updatedAt?: Date;
  /** Offline app: the id the installed app gave a note it made offline. */
  clientId?: string | null;
  /** 27 Dec 2026: who decided it, in the order chosen. Means something only while `type` is DECISION. Absent in older stand-ins. */
  decidedBy?: NoteDecider[];
}

export interface CreateNoteData {
  meetingId: string;
  agendaItemId?: string | null;
  authorId: string;
  type: MeetingNoteType;
  body: string;
  bodyFormat?: NoteBodyFormat;
  highlighted?: boolean;
  createdAt?: Date;
  /** Offline app: the installed app's own id for it (unique per author). */
  clientId?: string;
  decidedBy?: NoteDeciderData[];
}

export interface UpdateNoteData {
  type?: MeetingNoteType;
  body?: string;
  bodyFormat?: NoteBodyFormat;
  highlighted?: boolean;
  agendaItemId?: string | null;
  taskId?: string | null;
  actionItemId?: string | null;
  editedAt?: Date | null;
  editedById?: string | null;
  /** The whole list (it replaces the one before). Absent: left as it is. */
  decidedBy?: NoteDeciderData[];
}

export interface NoteRepository {
  /** With a `clientId` already used by this author: throws ClientIdTakenError (offline/client-id.ts). */
  add(data: CreateNoteData): Promise<NoteRecord>;
  /** Offline app: the note this author made with that client id (a repeated create), or null. */
  findByClientId?(authorId: string, clientId: string): Promise<NoteRecord | null>;
  /**
   * Offline app: update only while the note is still at `version` (one conditional write, so a clash check
   * and its write can't be split by someone else's save). Null when it has moved on (or is gone).
   */
  updateIfVersion?(id: string, version: number, patch: UpdateNoteData): Promise<NoteRecord | null>;
  findById(id: string): Promise<NoteRecord | null>;
  listByMeeting(meetingId: string): Promise<NoteRecord[]>;
  update(id: string, patch: UpdateNoteData): Promise<NoteRecord>;
  /** Soft delete (MTG-07): the note leaves lists, minutes and search but can be restored. */
  remove(id: string): Promise<void>;
  /** A soft-deleted note, or null (also null for a live note). */
  findDeleted(id: string): Promise<NoteRecord | null>;
  /** Bring a soft-deleted note back. */
  restore(id: string): Promise<NoteRecord>;
  /**
   * Atomically set `taskId` to a claim marker only if the note has no task yet. False when another
   * request already converted (or is converting) the note — the guard against duplicate tasks.
   * `replacing` (review fix #19): take over that exact old claim instead (one that timed out).
   */
  claimTask(id: string, marker: string, replacing?: string | null): Promise<boolean>;
  /** Undo a claim that never became a task (only while the marker is still in place). */
  releaseTaskClaim(id: string, marker: string): Promise<void>;
  /**
   * Review fix #19: point the note at its task (and action item) only while this claim is still in place —
   * false when it isn't (another try linked it, or took the claim over). Absent: a plain update.
   */
  linkClaimedTask?(id: string, marker: string, taskId: string, actionItemId?: string): Promise<boolean>;
  /** 27 Dec 2026: a note's deciders as stored (guests with the name and email kept). */
  decidersOf?(id: string): Promise<NoteDeciderData[]>;
}
