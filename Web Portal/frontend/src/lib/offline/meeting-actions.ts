import { sameDeciders } from '../decided-by';
import type { QueryClient } from '@tanstack/react-query';
import { ATTENDANCE_LABELS, type ActionItem, type ActionItemPatch, type AttendanceStatus, type MeetingNote, type NewActionItemInput, type NewNoteInput, type NotePatch } from '../../api/meetings';
import { applyChange, type QueuedChange } from './optimistic';
import type { OutboxItem } from './outbox';
import { currentOfflineSession } from './sync';
import type { OfflineAction } from './task-actions';

/**
 * Offline app (design §5, Task 12): a meeting's notes, action items and attendance changed in the installed app
 * without a connection — shown at once, marked "Waiting to send", kept in the outbox (runOrQueue). Payloads follow
 * send.ts: a create's target is its meeting; a note edit carries `meetingId`, an attendance change `attendeeId`
 * (routing ids, not sent); an action item update carries `meetingId` too (only to find it on screen). A note or
 * action item edit carries `baseVersion` (the version the person saw) and `base` (each changed field as seen), so
 * the server can tell a colleague's change apart (409 EDIT_CONFLICT → Keep mine / Keep theirs / Keep both).
 */

type Bag = Record<string, unknown>;
const isRecord = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v);

/** The change applied with the signed-in person as its maker. */
const applying = (change: QueuedChange) => (qc: QueryClient) =>
  applyChange(qc, { ...change, madeAt: new Date().toISOString() }, { meId: currentOfflineSession()?.userId ?? null });

const cache = (): QueryClient | null => currentOfflineSession()?.qc ?? null;

/** The meeting's title as the person sees it (the Sync panel's words), else "A meeting". */
function titleOf(meetingId: string | null | undefined): string {
  const qc = cache();
  if (!qc || !meetingId) return 'A meeting';
  const own = qc.getQueryData(['meeting', meetingId]);
  if (isRecord(own) && typeof own.title === 'string' && own.title) return own.title;
  for (const q of qc.getQueryCache().findAll({ queryKey: ['meetings'] })) {
    const list = q.state.data;
    const hit = Array.isArray(list) ? list.find((m) => isRecord(m) && m.id === meetingId) : undefined;
    if (isRecord(hit) && typeof hit.title === 'string' && hit.title) return hit.title;
  }
  return 'A meeting';
}

// ---- notes ----

export function noteAddAction<T>(meetingId: string, input: NewNoteInput, clientId: string, online: () => Promise<T>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'note.add', target: { type: 'meeting', id: meetingId }, payload: { ...input }, clientId };
  return { ...change, online, apply: applying(change), label: `${titleOf(meetingId)}: note` };
}

/** The note as the person saw it when they started editing it (its version, and what it said). */
export type NoteSeen = Partial<Pick<MeetingNote, 'body' | 'bodyFormat' | 'type' | 'highlighted' | 'agendaItemId' | 'decidedBy'>> & { version?: number };

const NOTE_FIELDS = ['body', 'type', 'highlighted', 'agendaItemId'] as const;

/** A change that ends as another category names nobody (the server takes "Decided by" on a decision only). */
function onlyDecisionsDecided(payload: Bag): Bag {
  if (payload.type === undefined || payload.type === 'DECISION') return payload;
  const rest = { ...payload };
  delete rest.decidedBy;
  return rest;
}

/** The fields a note change sets (no routing id, no version). */
function noteFieldsOf(payload: unknown): Bag {
  const out: Bag = isRecord(payload) ? { ...payload } : {};
  delete out.meetingId;
  delete out.baseVersion;
  return out;
}

/**
 * A note edited (or its key-point star toggled). Only what changed from `seen` goes, each with its value as seen
 * (`base`) and the note's version then (`baseVersion`): a colleague's change to another field is not undone, and
 * one to the same field is a clash. Saved again while the first still waits: the same change, its base kept.
 */
export function noteEditAction<T>(meetingId: string, noteId: string, patch: NotePatch, seen: NoteSeen, online: () => Promise<T>): OfflineAction<T> {
  const fields: Bag = {};
  const base: Bag = {};
  for (const f of NOTE_FIELDS) {
    const mine = patch[f];
    if (mine === undefined || mine === seen[f]) continue;
    fields[f] = mine;
    base[f] = seen[f] ?? null;
  }
  if (patch.decidedBy !== undefined && !sameDeciders(patch.decidedBy, seen.decidedBy)) {
    fields.decidedBy = patch.decidedBy;
    base.decidedBy = seen.decidedBy ?? [];
  }
  const seenFormat = seen.bodyFormat ?? 'PLAIN';
  if (patch.format !== undefined && patch.format !== seenFormat && fields.body === undefined && patch.body !== undefined) {
    // A new format comes with its text (the server asks for both).
    fields.body = patch.body;
    base.body = seen.body ?? null;
  }
  if (fields.body !== undefined) {
    // The body as the editor gave it, with its format (the server cleans it, as online).
    fields.format = patch.format ?? seenFormat;
    base.format = seenFormat;
  }
  const payload: Bag = { meetingId, ...fields, ...(typeof seen.version === 'number' ? { baseVersion: seen.version } : {}) };
  const change: QueuedChange = { kind: 'note.edit', target: { type: 'note', id: noteId }, payload };
  const what = fields.body !== undefined || fields.type !== undefined ? 'edited a note' : fields.highlighted === true ? 'marked a key point' : fields.highlighted === false ? 'unmarked a key point' : 'changed a note';
  const label = `${titleOf(meetingId)}: ${what}`;
  return {
    ...change,
    base,
    online,
    apply: applying(change),
    label,
    fold: {
      // The same note's change still waiting: its edit, or (a note made offline) its create.
      match: (it: OutboxItem) => (it.kind === 'note.edit' && it.target.id === noteId) || (it.kind === 'note.add' && it.clientId === noteId),
      merge: (old: OutboxItem) => {
        const before = isRecord(old.payload) ? old.payload : {};
        // Still a new note (its own label).
        if (old.kind === 'note.add') return { payload: onlyDecisionsDecided({ ...before, ...noteFieldsOf(payload) }) };
        // The first base wins (what the person started from); a field changed only now brings its own.
        const firstVersion = typeof before.baseVersion === 'number' ? { baseVersion: before.baseVersion } : {};
        const next: Bag = onlyDecisionsDecided({ ...before, ...noteFieldsOf(payload), meetingId, ...firstVersion });
        if (!('baseVersion' in firstVersion)) delete next.baseVersion;
        // What the change now is: the newest words when they say the same kind of thing, else an edit of the note.
        const kindOf = (l: string) => (l.endsWith('key point') ? 'star' : l.endsWith('changed a note') ? 'other' : 'edit');
        const now = kindOf(old.label) === kindOf(label) ? label : `${titleOf(meetingId)}: edited a note`;
        return { payload: next, base: { ...base, ...(isRecord(old.base) ? old.base : {}) }, label: now };
      },
    },
  };
}

// ---- action items ----

export function actionItemAddAction<T>(meetingId: string, input: NewActionItemInput, clientId: string, online: () => Promise<T>): OfflineAction<T> {
  const change: QueuedChange = { kind: 'actionItem.add', target: { type: 'meeting', id: meetingId }, payload: { ...input }, clientId };
  return { ...change, online, apply: applying(change), label: `${titleOf(meetingId)}: action item “${input.description}”` };
}

/** An action item as some page shows it: its meeting's list, or My Action Items. */
function cachedItem(itemId: string): (Partial<ActionItem> & { version?: number }) | undefined {
  const qc = cache();
  if (!qc) return undefined;
  const queries = [...qc.getQueryCache().findAll({ queryKey: ['meeting'] }).filter((q) => q.queryKey[2] === 'action-items'), ...qc.getQueryCache().findAll({ queryKey: ['my-action-items'] })];
  for (const q of queries) {
    const list = q.state.data;
    const hit = Array.isArray(list) ? list.find((i) => isRecord(i) && i.id === itemId) : undefined;
    if (isRecord(hit)) return hit as Partial<ActionItem> & { version?: number };
  }
  return undefined;
}

const ITEM_WORDS: Record<string, string> = { status: 'status', dueDate: 'due date', assigneeId: 'owner', priority: 'priority', description: 'description', agendaItemId: 'topic', progress: 'progress' };

/** `seen`: the item as the page showed it (a table row, a carried item), when it isn't in a cached list. */
export function actionItemUpdateAction<T>(itemId: string, patch: ActionItemPatch, online: () => Promise<T>, seen?: Partial<ActionItem> & { version?: number }): OfflineAction<T> {
  const row = (seen ?? cachedItem(itemId)) as Bag | undefined;
  const meetingId = row && typeof row.meetingId === 'string' ? row.meetingId : null;
  const fields = Object.keys(patch).filter((f) => (patch as Bag)[f] !== undefined);
  const base: Bag = {};
  for (const f of fields) base[f] = row && row[f] !== undefined ? row[f] : null;
  const version = row && typeof row.version === 'number' ? row.version : undefined;
  const payload: Bag = { ...(meetingId ? { meetingId } : {}), ...patch, ...(version !== undefined ? { baseVersion: version } : {}) };
  const change: QueuedChange = { kind: 'actionItem.update', target: { type: 'actionItem', id: itemId }, payload };
  const what = fields.map((f) => ITEM_WORDS[f] ?? f).join(', ');
  const name = row && typeof row.description === 'string' ? ` “${row.description}”` : '';
  return { ...change, base, online, apply: applying(change), label: `${titleOf(meetingId)}: changed ${what} of action item${name}` };
}

// ---- attendance ----

/** Who's at the meeting as the page shows it: its roster, else the meeting's own copy. */
function attendanceSeen(meetingId: string, attendeeId: string): AttendanceStatus | undefined {
  const qc = cache();
  if (!qc) return undefined;
  const lists = [qc.getQueryData(['meeting', meetingId, 'attendees'])];
  const meeting = qc.getQueryData(['meeting', meetingId]);
  if (isRecord(meeting)) lists.push(meeting.attendees);
  for (const list of lists) {
    const hit = Array.isArray(list) ? list.find((a) => isRecord(a) && a.id === attendeeId) : undefined;
    if (isRecord(hit) && typeof hit.attendance === 'string') return hit.attendance as AttendanceStatus;
  }
  return undefined;
}

/** Attendance recorded (only attendance: answers, roles and the rest need internet). Base = the attendance seen. */
export function attendanceAction<T>(meetingId: string, attendeeId: string, attendance: AttendanceStatus, online: () => Promise<T>, seen?: AttendanceStatus): OfflineAction<T> {
  const was = seen ?? attendanceSeen(meetingId, attendeeId);
  const change: QueuedChange = { kind: 'attendance.set', target: { type: 'meeting', id: meetingId }, payload: { attendeeId, attendance } };
  return { ...change, ...(was ? { base: { attendance: was } } : {}), online, apply: applying(change), label: `${titleOf(meetingId)}: attendance ${ATTENDANCE_LABELS[attendance] ?? attendance}` };
}
