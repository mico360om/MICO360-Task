import { meetingHasEnded } from './meeting-end';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { createMeetingAccess, type MeetingAccess, type MeetingEditFacts, type MeetingRights } from './meeting-access';
import type { DuplicateOptions, DuplicateTaskNote, DuplicateTasksMode, MeetingDuplicator } from './meeting-duplicate';
import type {
  MeetingRecord,
  CreateMeetingData,
  UpdateMeetingData,
  MeetingListFilter,
  MeetingRepository,
  MeetingStatus,
} from './meeting-repository';

export type MeetingChangeKind = 'created' | 'updated' | 'cancelled' | 'deleted';

export interface MeetingServiceDeps {
  meetings: MeetingRepository;
  /** Fired after a meeting is created/updated/cancelled/deleted (realtime refresh, activity). */
  onChanged?: (meeting: MeetingRecord, event: MeetingChangeKind) => void | Promise<void>;
  /**
   * Who may change a meeting. Defaults to organizer / creator / admin; server.ts passes the full
   * check (which also lets the meeting's project manager edit it).
   */
  access?: Pick<MeetingAccess, 'canEditMeeting' | 'canEditMeetingRecord' | 'canManageMeeting' | 'canManageMeetingRecord' | 'editFlags'>;
  /** Company time zone: stored on new meetings that don't name one, and shown for legacy ones. */
  defaultTimeZone?: string;
  /** Is this an existing, active user? Guards the organizer field (no organizer can be invented). */
  isActiveUser?: (userId: string) => Promise<boolean>;
  /**
   * Security review (1.23): is this a client account? A client is never a meeting's organizer (its
   * calendar file would name them, and everyone's calendar replies would go to them). Absent: never.
   */
  isClientAccount?: (userId: string) => Promise<boolean>;
  /** 1.25.3: copies everything in a meeting with it (attendees, agenda, notes, action items, minutes). Absent: the core only. */
  duplicator?: Pick<MeetingDuplicator, 'copy'>;
  now?: () => Date;
}

/** A meeting title's longest (the database's VARCHAR(191)). */
const TITLE_MAX = 191;

/** "Copy of …", shortened with "…" when it would no longer fit (1.25.3: a long title made Duplicate fail). */
function copyTitle(title: string): string {
  const full = `Copy of ${title}`;
  return [...full].length <= TITLE_MAX ? full : `${[...full].slice(0, TITLE_MAX - 1).join('').trimEnd()}…`;
}

const VALID_STATUS: MeetingStatus[] = ['DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];

export function createMeetingService({ meetings, onChanged, access, defaultTimeZone, isActiveUser, isClientAccount, duplicator, now = () => new Date() }: MeetingServiceDeps) {
  const permissions = access ?? createMeetingAccess({ meetings });
  const withZone = (m: MeetingRecord): MeetingRecord => (m.timeZone || !defaultTimeZone ? m : { ...m, timeZone: defaultTimeZone });

  async function load(id: string): Promise<MeetingRecord> {
    const m = await meetings.findById(id);
    if (!m) throw new NotFoundError('Meeting not found.');
    return m;
  }

  async function getMeeting(id: string): Promise<MeetingRecord> {
    return withZone(await load(id));
  }

  async function assertOrganizer(organizerId: string): Promise<void> {
    if (isActiveUser && !(await isActiveUser(organizerId))) {
      throw new ValidationError('The organizer must be an active user.');
    }
    if (isClientAccount && (await isClientAccount(organizerId))) throw new ConflictError('A client account can’t organize a meeting. Choose someone on the team.', 'NOT_STAFF');
  }

  async function createMeeting(input: CreateMeetingData): Promise<MeetingRecord> {
    if (!input.title.trim()) throw new ValidationError('A meeting title is required.');
    if (input.endAt && input.endAt < input.startAt) throw new ValidationError('The meeting cannot end before it starts.');
    await assertOrganizer(input.organizerId);
    const created = await meetings.create({
      ...input,
      title: input.title.trim(),
      timeZone: input.timeZone || defaultTimeZone || null,
    });
    await onChanged?.(created, 'created');
    return withZone(created);
  }

  /**
   * `opts.roomCheckedIn` (1.34.1 final review, 10 Dec 2026): the meeting's room booking is checked in after this
   * change (the caller held the room for the new time and it kept its check-in). Left out: no room, the old rule.
   */
  async function updateMeeting(id: string, patch: UpdateMeetingData, opts: { roomCheckedIn?: boolean } = {}): Promise<MeetingRecord> {
    const current = await load(id);
    if (patch.status && !VALID_STATUS.includes(patch.status)) throw new ValidationError('Invalid meeting status.');
    if (patch.title !== undefined && !patch.title.trim()) throw new ValidationError('A meeting title is required.');
    const start = patch.startAt ?? current.startAt;
    const end = patch.endAt !== undefined ? patch.endAt : current.endAt;
    if (end && end < start) throw new ValidationError('The meeting cannot end before it starts.');
    if (patch.organizerId !== undefined && patch.organizerId !== current.organizerId) await assertOrganizer(patch.organizerId);
    // A meeting closed because its time had passed (it may never have happened), moved to a time
    // still to come, is scheduled again.
    const timeMoved = patch.startAt !== undefined || patch.endAt !== undefined;
    // 1.34.1 (review 7 Dec 2026, row 39): so is one marked In progress (checked in at the door) and then moved to a
    // start still to come — otherwise it gets no reminders for its new time.
    // 1.34.1 (final review, 10 Dec 2026): not while its room stays checked in (moved a little later, the people are in
    // the room) — it is still In progress.
    const started =
      current.status === 'IN_PROGRESS' && patch.status === undefined && start.getTime() !== current.startAt.getTime() && start.getTime() > now().getTime() && opts.roomCheckedIn !== true;
    const reopen = (current.status === 'COMPLETED' && patch.status === undefined && timeMoved && !meetingHasEnded({ startAt: start, endAt: end }, now())) || started;
    let updated = await meetings.update(id, {
      ...patch,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(reopen ? { status: 'SCHEDULED' as const } : {}),
    });
    // A rescheduled meeting needs a fresh reminder for its new time.
    const rescheduled = patch.startAt !== undefined && patch.startAt.getTime() !== current.startAt.getTime();
    if (rescheduled && current.reminderSentAt) {
      await meetings.markReminderSent(id, null);
      updated = { ...updated, reminderSentAt: null };
    }
    const cancelled = patch.status === 'CANCELLED' && current.status !== 'CANCELLED';
    await onChanged?.(updated, cancelled ? 'cancelled' : 'updated');
    return withZone(updated);
  }

  async function cancelMeeting(id: string): Promise<MeetingRecord> {
    await load(id);
    const updated = await meetings.update(id, { status: 'CANCELLED' });
    await onChanged?.(updated, 'cancelled');
    return withZone(updated);
  }

  /**
   * Duplicate a meeting into a fresh DRAFT. N4 (owner, 13 Nov): the copy is the duplicator's own — its organizer
   * and creator — so its invitations go out in their name and the original's organizer has no organizer rights
   * over it; the original is unchanged. 1.25.3: with the duplicator, everything in it comes along too (see
   * meeting-duplicate.ts); `taskNotes` are the copied notes to make new tasks from ('new').
   */
  async function duplicateMeeting(id: string, actorId: string, tasks: DuplicateTasksMode = 'none', opts: DuplicateOptions = { draftMinutes: false }): Promise<MeetingRecord & { taskNotes?: DuplicateTaskNote[] }> {
    const src = await load(id);
    const data: CreateMeetingData = {
      title: copyTitle(src.title),
      description: src.description,
      category: src.category,
      status: 'DRAFT',
      projectId: src.projectId,
      companyId: src.companyId ?? null,
      organizerId: actorId,
      location: src.location,
      // 1.23: a Teams-made link belongs to its own meeting — the copy can make its own.
      onlineLink: src.onlineMeetingProvider === 'TEAMS' ? null : src.onlineLink,
      startAt: src.startAt,
      endAt: src.endAt,
      timeZone: src.timeZone || defaultTimeZone || null,
      // A duplicate is a one-off draft — it does not inherit the recurrence.
      createdById: actorId,
    };
    if (duplicator) {
      const made = await duplicator.copy(src.id, data, actorId, tasks, opts);
      const copy = await load(made.meetingId);
      await onChanged?.(copy, 'created');
      return { ...withZone(copy), ...(made.taskNotes.length ? { taskNotes: made.taskNotes } : {}) };
    }
    const copy = await meetings.create(data);
    await onChanged?.(copy, 'created');
    return withZone(copy);
  }

  async function listMeetings(filter: MeetingListFilter): Promise<MeetingRecord[]> {
    return (await meetings.list(filter)).map(withZone);
  }

  /** Soft-delete a meeting; returns the record as it was, so callers can notify its invitees. */
  async function deleteMeeting(id: string): Promise<MeetingRecord> {
    const current = await load(id);
    await meetings.softDelete(id);
    await onChanged?.(current, 'deleted');
    return withZone(current);
  }

  /** EDIT (1.26): may this user update the meeting (details, agenda, action items, Final MOM draft, notes)? */
  function canEditMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean> {
    return permissions.canEditMeeting(userId, roles, meetingId);
  }

  /** The same check for a meeting that's already loaded. */
  function canEditMeetingRecord(meeting: MeetingEditFacts, userId: string, roles: string[]): Promise<boolean> {
    return permissions.canEditMeetingRecord(meeting, userId, roles);
  }

  /** MANAGE (1.26): may this user run it (delete, cancel, invitations, people, send minutes, approve the Final MOM)? */
  function canManageMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean> {
    return permissions.canManageMeeting(userId, roles, meetingId);
  }

  function canManageMeetingRecord(meeting: MeetingEditFacts, userId: string, roles: string[]): Promise<boolean> {
    return permissions.canManageMeetingRecord(meeting, userId, roles);
  }

  /** Both answers for a list (`canEdit` / `canManage` on each meeting). */
  function editFlags(userId: string, roles: string[], list: ReadonlyArray<MeetingEditFacts & { id: string }>): Promise<Map<string, MeetingRights>> {
    return permissions.editFlags(userId, roles, list);
  }

  return {
    getMeeting,
    createMeeting,
    updateMeeting,
    cancelMeeting,
    duplicateMeeting,
    listMeetings,
    deleteMeeting,
    canEditMeeting,
    canEditMeetingRecord,
    canManageMeeting,
    canManageMeetingRecord,
    editFlags,
  };
}

export type MeetingService = ReturnType<typeof createMeetingService>;
