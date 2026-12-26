import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { ClientIdTakenError, RepeatedCreateError } from '../offline/client-id';
import { EditConflictError, splitClashes, type Clash, type FieldKind } from '../offline/clash';
import { isRichEmpty, parseRichHtml, renderRichHtml } from '../../lib/rich-text';
import { newRowId } from '../../lib/row-id';
import type { NoteRepository, NoteRecord, MeetingNoteType, NoteBodyFormat, NoteDeciderData, UpdateNoteData } from './note-repository';
import type { CanEditMeeting } from './meeting-access';

const TYPES: MeetingNoteType[] = ['DISCUSSION', 'DECISION', 'ACTION', 'ISSUE', 'QUESTION', 'INFORMATION'];

/**
 * Prefix of the temporary `taskId` a note carries while it is being converted into a task. Review fix #19
 * (batch 4b): the claim is "pending:<ms since 1970>:<the id its task gets>" — so a retry finds the task an
 * earlier try saved (and links it instead of making another), and a claim whose task was never made times
 * out. A claim is never shown as the note's task (see `outward`). Claims from before ("pending:<uuid>")
 * have neither: their requests ended with the restart that brought this version, so they are timed out.
 */
export const TASK_CLAIM_PREFIX = 'pending:';
/** Review fix #19: a claim whose task was never made can be taken over after this long (as a repeat-request key's lease). */
export const TASK_CLAIM_TIMEOUT_MS = 10 * 60 * 1000;

/** A note reserved for conversion: its marker, the id its task gets, and whether that task already exists. */
export interface TaskClaim {
  marker: string;
  taskId: string;
  /** An earlier try already saved this task (then failed before linking it): link it, make nothing new. */
  made: boolean;
}

/** Is this `taskId` value a claim (a conversion under way or interrupted), not a task? */
export function isTaskClaim(taskId: string | null | undefined): boolean {
  return typeof taskId === 'string' && taskId.startsWith(TASK_CLAIM_PREFIX);
}

/** When a claim was made (null: unknown — an old one) and the id it gives its task (null: an old one). */
export function parseTaskClaim(marker: string): { at: number | null; taskId: string | null } {
  const m = /^pending:(\d{1,15}):([\w-]{1,64})$/.exec(marker);
  return m ? { at: Number(m[1]), taskId: m[2]! } : { at: null, taskId: null };
}

/** A note as it goes out: a claim is not a task, so it is never shown as a task link. */
const outward = (rec: NoteRecord): NoteRecord => (isTaskClaim(rec.taskId) ? { ...rec, taskId: null } : rec);

/** A decider as the apps send one: a portal user, or a guest by their row on the meeting (a name sent along is ignored). */
export interface DeciderInput {
  userId?: string | null;
  attendeeId?: string | null;
}

/** 27 Dec 2026: the people of a meeting "Decided by" may name — organizer, creator and attendees; guests by their row. */
export interface MeetingDeciders {
  userIds: ReadonlySet<string>;
  /** Every attendee row: a guest's name and email, or the portal user it is. */
  attendees: ReadonlyMap<string, { userId: string | null; name: string | null; email: string | null }>;
}

export interface AddNoteInput {
  /** Who decided it (only on a DECISION): people on the meeting. */
  decidedBy?: DeciderInput[];
  body: string;
  /** RICH: `body` is formatted (HTML from the editor); it is cleaned before it is kept. */
  format?: NoteBodyFormat;
  type?: MeetingNoteType;
  agendaItemId?: string | null;
  highlighted?: boolean;
  /** Offline app: when the note was written on the phone (default: now). */
  createdAt?: Date;
  /** Offline app: the installed app's id for it; sent again by the same author it answers the first note (RepeatedCreateError). */
  clientId?: string;
}

/**
 * Offline app (clashes): what a change was made against. `base` is each changed field as the person saw it;
 * `baseVersion` the note's version they saw. A field changed since by someone else clashes (409 EDIT_CONFLICT);
 * the other fields are saved. Without either: the change is saved as before.
 */
export interface UpdateNoteCheck {
  base?: Record<string, unknown>;
  baseVersion?: number;
}

const FIELD_KINDS: Record<string, FieldKind> = { body: 'html' };
/** The most times a clash check retries when someone saves between its read and its write. */
const MAX_TRIES = 3;
/** A base value no stored value can equal: a field checked without knowing what the person saw clashes unless already the same. */
const UNKNOWN_BASE = { unknown: true };

export interface UpdateNoteInput {
  /** The whole "Decided by" list, replacing the one before. Left out (older apps): unchanged. */
  decidedBy?: DeciderInput[];
  body?: string;
  /** The format of `body`; when left out, the note keeps the format it has. */
  format?: NoteBodyFormat;
  type?: MeetingNoteType;
  highlighted?: boolean;
  agendaItemId?: string | null;
}

export interface NoteServiceDeps {
  notes: NoteRepository;
  /** Fired after the note stream changes, so the meeting aggregate can broadcast. */
  onChanged?: (meetingId: string) => void;
  /** Meeting editors (organizer / creator / project manager / admin) moderate notes. Open when not wired. */
  canEditMeeting?: CanEditMeeting;
  /** 27 Dec 2026: the meeting's people, for "Decided by". Not wired: nobody can be named. */
  decidersFor?: (meetingId: string) => Promise<MeetingDeciders>;
  /** The clock (tests). */
  now?: () => Date;
}

export interface NoteService {
  /** May this user moderate the meeting's notes (highlight or delete other people's)? */
  canEditMeeting: CanEditMeeting;
  listNotes(meetingId: string): Promise<NoteRecord[]>;
  getNote(meetingId: string, noteId: string): Promise<NoteRecord>;
  addNote(meetingId: string, authorId: string, input: AddNoteInput): Promise<NoteRecord>;
  /** Offline app: the note this author made with that client id (any meeting), or null. */
  findByClientId(authorId: string, clientId: string): Promise<NoteRecord | null>;
  /**
   * `editorId`: who is changing it — kept as the note's `editedById` when its words change. `check` (offline app):
   * what the change was made against; fields changed since clash → EditConflictError (the rest are saved).
   */
  updateNote(meetingId: string, noteId: string, patch: UpdateNoteInput, editorId?: string, check?: UpdateNoteCheck): Promise<NoteRecord>;
  removeNote(meetingId: string, noteId: string): Promise<void>;
  /** A deleted note of this meeting (to check who may restore it). */
  getDeletedNote(meetingId: string, noteId: string): Promise<NoteRecord>;
  /** Undo a delete. */
  restoreNote(meetingId: string, noteId: string): Promise<NoteRecord>;
  /**
   * Reserve a note for conversion into a task; 409 when it already has one, or one is being made right now.
   * Review fix #19: an interrupted conversion's claim comes back as `made` when its task exists (`taskExists`),
   * and is taken over once it is older than TASK_CLAIM_TIMEOUT_MS when its task was never made.
   */
  claimForTask(meetingId: string, noteId: string, opts?: { taskExists?: (taskId: string) => Promise<boolean> }): Promise<TaskClaim>;
  /** Give back a claim (its marker) whose task was never created. */
  releaseTaskClaim(noteId: string, claim: string): Promise<void>;
  /**
   * Point the note at the task made from it (and at the action item tracking it, when there is one). With the
   * claim's marker, only while that claim is in place (another try of the same conversion having linked the
   * same task is fine; a different task is a 409).
   */
  linkTask(meetingId: string, noteId: string, taskId: string, actionItemId?: string, claim?: string): Promise<NoteRecord>;
}

/** The most a note may hold (the column keeps 64 KB; formatting takes some of it). */
const MAX_BODY_BYTES = 60_000;

/**
 * A note's body as it is kept: plain text trimmed; formatted text cleaned into its one safe form
 * (see lib/rich-text.ts). Refuses a note with no words and one too long to keep.
 */
function prepareBody(raw: string, format: NoteBodyFormat): string {
  let body: string;
  if (format === 'RICH') {
    const blocks = parseRichHtml(raw);
    if (isRichEmpty(blocks)) throw new ValidationError('A note needs some content.');
    body = renderRichHtml(blocks);
  } else {
    body = raw.trim();
    if (!body) throw new ValidationError('A note needs some content.');
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw new ValidationError('This note is too long. Split it into two notes.');
  return body;
}

/** What a decider is compared by: the same people in another order are no change, and a name never counts. */
const deciderKey = (d: DeciderInput): string => (d.userId ? `u:${d.userId}` : `g:${d.attendeeId ?? ''}`);
const deciderKeys = (list: unknown): unknown =>
  Array.isArray(list) ? list.map((d) => (d && typeof d === 'object' ? deciderKey(d as DeciderInput) : String(d))).sort() : list === null || list === undefined ? [] : list;

const NOT_A_DECISION = 'Only a decision can say who decided it.';
const NOT_ON_MEETING = '“Decided by” can only name people on this meeting.';

const trim = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

export function createNoteService(deps: NoteServiceDeps): NoteService {
  const { notes } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireInMeeting(meetingId: string, noteId: string): Promise<NoteRecord> {
    const rec = await notes.findById(noteId);
    if (!rec || rec.meetingId !== meetingId) throw new NotFoundError('Note not found.');
    return rec;
  }

  /**
   * The people chosen, checked and as they are stored: each on the meeting now — or already named on this note
   * (someone taken off the meeting since keeps their place, with the name they had). Anyone else is refused — or, in
   * a change made offline (`leaveOut`), left out: the note's words must not be lost because a name no longer fits.
   */
  async function resolveDeciders(meetingId: string, wanted: DeciderInput[], had: NoteDeciderData[], leaveOut = false): Promise<NoteDeciderData[]> {
    if (!wanted.length) return [];
    const people: MeetingDeciders = deps.decidersFor ? await deps.decidersFor(meetingId) : { userIds: new Set(), attendees: new Map() };
    const out = new Map<string, NoteDeciderData>();
    for (const w of wanted) {
      const row = w.attendeeId && !w.userId ? people.attendees.get(w.attendeeId) : undefined;
      const userId = w.userId ?? row?.userId ?? null;
      let found: NoteDeciderData | undefined;
      if (userId) found = people.userIds.has(userId) ? { userId, attendeeId: null, guestName: null, guestEmail: null } : undefined;
      else if (row && w.attendeeId) found = { userId: null, attendeeId: w.attendeeId, guestName: trim(row.name) ?? trim(row.email), guestEmail: trim(row.email) };
      found ??= had.find((h) => deciderKey(h) === deciderKey({ userId, attendeeId: w.attendeeId }));
      if (!found && leaveOut) continue;
      if (!found) throw new ValidationError(NOT_ON_MEETING);
      out.set(deciderKey(found), found);
    }
    return [...out.values()];
  }

  return {
    canEditMeeting: (userId, roles, meetingId) => (deps.canEditMeeting ? deps.canEditMeeting(userId, roles, meetingId) : Promise.resolve(true)),

    async listNotes(meetingId) {
      return (await notes.listByMeeting(meetingId)).map(outward);
    },

    async getNote(meetingId, noteId) {
      return outward(await requireInMeeting(meetingId, noteId));
    },

    async addNote(meetingId, authorId, input) {
      const format = input.format ?? 'PLAIN';
      const body = prepareBody(input.body ?? '', format);
      const type = input.type ?? 'DISCUSSION';
      if (!TYPES.includes(type)) throw new ValidationError('Invalid note type.');
      const first = async (): Promise<never> => {
        const was = input.clientId && notes.findByClientId ? await notes.findByClientId(authorId, input.clientId) : null;
        if (!was) throw new ConflictError('That id was already used.', 'CLIENT_ID_IN_USE');
        if (was.meetingId !== meetingId) throw new ConflictError('That id was already used for a note in another meeting.', 'CLIENT_ID_IN_USE');
        throw new RepeatedCreateError(outward(was));
      };
      if (input.clientId && notes.findByClientId && (await notes.findByClientId(authorId, input.clientId))) await first();
      if (input.decidedBy?.length && type !== 'DECISION') throw new ValidationError(NOT_A_DECISION);
      const decidedBy = input.decidedBy?.length ? await resolveDeciders(meetingId, input.decidedBy, [], !!input.createdAt) : [];
      let rec: NoteRecord;
      try {
        rec = await notes.add({
          meetingId,
          authorId,
          body,
          bodyFormat: format,
          type,
          agendaItemId: trim(input.agendaItemId),
          highlighted: input.highlighted ?? false,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
          ...(input.clientId ? { clientId: input.clientId } : {}),
          ...(decidedBy.length ? { decidedBy } : {}),
        });
      } catch (err) {
        // Another send of the same create saved first.
        if (err instanceof ClientIdTakenError && input.clientId) return first();
        throw err;
      }
      deps.onChanged?.(meetingId);
      return outward(rec);
    },

    async findByClientId(authorId, clientId) {
      const rec = notes.findByClientId ? await notes.findByClientId(authorId, clientId) : null;
      return rec ? outward(rec) : null;
    },

    async updateNote(meetingId, noteId, patch, editorId, check = {}) {
      if (patch.body !== undefined && !patch.body.trim()) throw new ValidationError('A note needs some content.');
      if (patch.type !== undefined && !TYPES.includes(patch.type)) throw new ValidationError('Invalid note type.');
      const sentPatch = patch;
      for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        const current = await requireInMeeting(meetingId, noteId);
        // Made offline, and no longer a decision since: the rest of the change is still saved.
        const madeOffline = check.base !== undefined;
        patch = madeOffline && sentPatch.decidedBy?.length && (sentPatch.type ?? current.type) !== 'DECISION' ? { ...sentPatch, decidedBy: undefined } : sentPatch;
        const currentFormat = current.bodyFormat ?? 'PLAIN';
        // A new format comes with the text in that format.
        if (patch.format !== undefined && patch.format !== currentFormat && patch.body === undefined) {
          throw new ValidationError('Send the note’s text along with its new format.');
        }
        const format = patch.format ?? currentFormat;
        const wantedBody = patch.body !== undefined ? prepareBody(patch.body, format) : undefined;
        const wantedAgenda = patch.agendaItemId !== undefined ? trim(patch.agendaItemId) : undefined;
        if (patch.decidedBy?.length && (patch.type ?? current.type) !== 'DECISION') throw new ValidationError(NOT_A_DECISION);
        const wantedDeciders = patch.decidedBy ? await resolveDeciders(meetingId, patch.decidedBy, patch.decidedBy.length && notes.decidersOf ? await notes.decidersOf(noteId) : [], madeOffline) : undefined;

        // Offline app: which of the changed fields someone else changed since the person's copy.
        const wanted: Record<string, unknown> = {
          ...(wantedBody !== undefined ? { body: wantedBody } : {}),
          ...(patch.type !== undefined ? { type: patch.type } : {}),
          ...(patch.highlighted !== undefined ? { highlighted: patch.highlighted } : {}),
          ...(wantedAgenda !== undefined ? { agendaItemId: wantedAgenda } : {}),
          ...(wantedDeciders ? { decidedBy: deciderKeys(wantedDeciders) } : {}),
        };
        let apply = wanted;
        let clashes: Clash[] = [];
        const versionMoved = check.baseVersion !== undefined && current.version !== undefined && check.baseVersion !== current.version;
        if (check.base ? check.baseVersion === undefined || versionMoved : versionMoved) {
          // With `base`: the fields it names are checked. With only a moved version: every changed field is.
          const sent = check.base ?? Object.fromEntries(Object.keys(wanted).map((f) => [f, UNKNOWN_BASE]));
          const base = 'decidedBy' in sent ? { ...sent, decidedBy: deciderKeys(sent.decidedBy) } : sent;
          ({ apply, clashes } = splitClashes({ ...current, decidedBy: deciderKeys(current.decidedBy) } as unknown as Record<string, unknown>, base, wanted, { kinds: FIELD_KINDS }));
          // A "Decided by" clash goes out as people with their names, not as what they were compared by.
          for (const c of clashes) {
            if (c.field !== 'decidedBy') continue;
            c.mine = patch.decidedBy;
            c.theirs = current.decidedBy ?? [];
          }
        }
        if (clashes.length) {
          const editor = current.editedById ?? (current.editedAt ? current.authorId : null);
          const at = (current.editedAt ?? current.updatedAt)?.toISOString() ?? null;
          for (const c of clashes) {
            const content = c.field === 'body' || c.field === 'type' || c.field === 'agendaItemId';
            c.changedBy = content && editor ? { id: editor, name: '' } : null;
            c.changedAt = at;
          }
        }

        const body = apply.body as string | undefined;
        const type = apply.type as MeetingNoteType | undefined;
        const agendaItemId = apply.agendaItemId as string | null | undefined;
        // Only a change to what the note says marks it "edited" — highlighting it doesn't, nor does filling in who
        // decided it (often done by someone else, later: the words stay their author's).
        const contentChanged =
          (body !== undefined && (body !== current.body || format !== currentFormat)) ||
          (type !== undefined && type !== current.type) ||
          (agendaItemId !== undefined && agendaItemId !== current.agendaItemId);
        const data: UpdateNoteData = {
          ...(body !== undefined ? { body, bodyFormat: format } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(apply.highlighted !== undefined ? { highlighted: apply.highlighted as boolean } : {}),
          ...(agendaItemId !== undefined ? { agendaItemId } : {}),
          ...(apply.decidedBy !== undefined && wantedDeciders ? { decidedBy: wantedDeciders } : {}),
          ...(contentChanged ? { editedAt: new Date(), ...(editorId ? { editedById: editorId } : {}) } : {}),
        };
        if (clashes.length && Object.keys(apply).length === 0) throw new EditConflictError(clashes, []);
        // One conditional write (still at the version we read), so nobody's save slips in between.
        let rec: NoteRecord | null;
        if (notes.updateIfVersion && current.version !== undefined) rec = await notes.updateIfVersion(noteId, current.version, data);
        else rec = await notes.update(noteId, data);
        if (!rec) continue; // someone saved meanwhile: read again and check again
        deps.onChanged?.(meetingId);
        if (clashes.length) throw new EditConflictError(clashes, Object.keys(apply));
        return outward(rec);
      }
      throw new ConflictError('This note changed while it was being saved. Try again.', 'VERSION_CONFLICT');
    },

    async removeNote(meetingId, noteId) {
      await requireInMeeting(meetingId, noteId);
      await notes.remove(noteId);
      deps.onChanged?.(meetingId);
    },

    async getDeletedNote(meetingId, noteId) {
      const rec = await notes.findDeleted(noteId);
      if (!rec || rec.meetingId !== meetingId) throw new NotFoundError('Note not found.');
      return outward(rec);
    },

    async restoreNote(meetingId, noteId) {
      const rec = await notes.findDeleted(noteId);
      if (!rec || rec.meetingId !== meetingId) throw new NotFoundError('Note not found.');
      const restored = await notes.restore(noteId);
      deps.onChanged?.(meetingId);
      return outward(restored);
    },

    async claimForTask(meetingId, noteId, opts) {
      const rec = await requireInMeeting(meetingId, noteId);
      const hasTask = () => new ConflictError('A task has already been created from this note.', 'NOTE_HAS_TASK');
      if (rec.taskId && !isTaskClaim(rec.taskId)) throw hasTask();
      const fresh = (): TaskClaim => {
        const taskId = newRowId();
        return { marker: `${TASK_CLAIM_PREFIX}${now().getTime()}:${taskId}`, taskId, made: false };
      };
      if (!rec.taskId) {
        const claim = fresh();
        if (await notes.claimTask(noteId, claim.marker)) return claim;
        throw hasTask(); // claimed (or converted) at this very moment by another request
      }
      // Review fix #19: an earlier conversion's claim. Its task saved (the link failed after): link that one.
      const old = rec.taskId;
      const { at, taskId } = parseTaskClaim(old);
      if (taskId && opts?.taskExists && (await opts.taskExists(taskId))) return { marker: old, taskId, made: true };
      // Its task not made yet: still under way — unless it has timed out (an old-style claim always has).
      if (at !== null && now().getTime() - at < TASK_CLAIM_TIMEOUT_MS) {
        throw new ConflictError('A task is being created from this note right now. Try again in a moment.', 'NOTE_HAS_TASK');
      }
      const claim = fresh();
      if (await notes.claimTask(noteId, claim.marker, old)) return claim;
      throw hasTask();
    },

    async releaseTaskClaim(noteId, claim) {
      await notes.releaseTaskClaim(noteId, claim);
    },

    async linkTask(meetingId, noteId, taskId, actionItemId, claim) {
      await requireInMeeting(meetingId, noteId);
      let rec: NoteRecord;
      if (claim && notes.linkClaimedTask) {
        // Review fix #19: only while this conversion's claim is in place.
        if (!(await notes.linkClaimedTask(noteId, claim, taskId, actionItemId))) {
          const current = await requireInMeeting(meetingId, noteId);
          // Another try of this same conversion linked it already: done. Anything else: not this task's note.
          if (current.taskId !== taskId) throw new ConflictError('A task has already been created from this note.', 'NOTE_HAS_TASK');
          if (actionItemId && !current.actionItemId) await notes.update(noteId, { actionItemId });
        }
        rec = await requireInMeeting(meetingId, noteId);
      } else {
        rec = await notes.update(noteId, { taskId, ...(actionItemId ? { actionItemId } : {}) });
      }
      deps.onChanged?.(meetingId);
      return outward(rec);
    },
  };
}
