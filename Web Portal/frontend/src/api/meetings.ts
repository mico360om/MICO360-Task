import type { MeetingRoomInfo, RoomClashInfo } from './rooms';
import type { ApiClient } from '../lib/api-client';
import type { CompanyPersonOption } from './companies';
import type { RecurrenceRule } from '../lib/recurrence';
import type { TeamsNotice } from './microsoft';

export type { RecurrenceRule };

export type MeetingStatus = 'DRAFT' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type AttendeeRole = 'REQUIRED' | 'OPTIONAL';
export type AttendanceStatus = 'INVITED' | 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
export type MeetingNoteType = 'DISCUSSION' | 'DECISION' | 'ACTION' | 'ISSUE' | 'QUESTION' | 'INFORMATION';
/** The answer to the invitation — separate from the role (required/optional) and from attendance on the day. */
export type InvitationResponse = 'PENDING' | 'ACCEPTED' | 'TENTATIVE' | 'DECLINED';

/** One meeting of a repeating series, or all its upcoming meetings. */
/** 1.25.3 Duplicate: what happens to the original's tasks. */
export type DuplicateTasks = 'none' | 'link' | 'new';

export type SeriesScope = 'one' | 'series';

/** A meeting's series: its first meeting, the rule and the zone the rule runs in. */
export interface MeetingSeries {
  id: string;
  rule: RecurrenceRule;
  timeZone: string;
}

/** The final minutes of a meeting (the "Final MOM"), as the organizer approves and sends them. */
export interface FinalMinutesContent {
  summary: string;
  /** What was discussed, per agenda item (and "Other points"). */
  discussion: Array<{ topic: string; text: string }>;
  decisions: string[];
  /** Risks, issues and open questions. */
  risks: string[];
  nextSteps: string[];
}

export interface FinalMinutes {
  /** NONE: not written (or, for an attendee, not final yet); DRAFT: being written; FINAL: approved. */
  status: 'NONE' | 'DRAFT' | 'FINAL';
  content: FinalMinutesContent | null;
  savedAt: string | null;
  approvedBy: { id: string; name: string | null } | null;
  approvedAt: string | null;
  /** The signed-in person may write them (1.26: the organizers and the people invited). */
  canEdit: boolean;
  /** 1.26: …and mark them final or reopen them (the organizers). Older servers leave it out: as canEdit. */
  canFinalize?: boolean;
  /** 1.22: the AI's work on them, running in the background (editors only; null: nothing to show). */
  aiDraft?: AiDraftState | null;
}

/**
 * 1.22: "Draft with AI" running in the background (mirrors the server's AiDraftView):
 * - running / waiting: drafting, or waiting to try again at nextTryAt (try `attempt` of `maxAttempts`);
 * - ready: the AI's draft, kept beside minutes someone saved meanwhile ('changed') or marked final ('final');
 * - saved: it was saved as the draft, and nobody has saved since;
 * - failed: it failed for good.
 */
export type AiDraftState =
  | {
      id: string;
      status: 'running' | 'waiting';
      attempt: number;
      maxAttempts: number;
      nextTryAt: string | null;
      error: string | null;
      requestedAt: string;
      requestedBy: { id: string; name: string | null };
      mine: boolean;
    }
  | { id: string; status: 'ready'; reason: 'changed' | 'final'; content: FinalMinutesContent; finishedAt: string }
  | { id: string; status: 'saved'; finishedAt: string }
  | { id: string; status: 'failed'; error: string; finishedAt: string };

export interface Meeting {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  status: MeetingStatus;
  projectId: string | null;
  organizerId: string;
  location: string | null;
  onlineLink: string | null;
  /** 1.23: 'TEAMS' when the online link was (or is to be) made by Microsoft Teams; null for a pasted link. */
  onlineMeetingProvider?: 'TEAMS' | null;
  /** 1.23: a Teams link was asked for but couldn't be made yet (Make Teams link). */
  teamsLinkPending?: boolean;
  /** 1.23 (the answer to a save): why the Teams link wasn't made — the meeting is saved either way. */
  teamsNotice?: TeamsNotice;
  /** 1.28 Meeting rooms: the room it is in (its booking follows the meeting). */
  roomId?: string | null;
  /** 1.28 stage 1b: "Private" — the door screen shows only "Booked". */
  roomPrivate?: boolean;
  room?: MeetingRoomInfo['room'];
  roomBooking?: MeetingRoomInfo['roomBooking'];
  /** 1.28 (the answer to a save): dates whose room was taken by someone else (they have no room). */
  roomClashes?: RoomClashInfo[];
  startAt: string;
  endAt: string | null;
  timeZone: string | null;
  /** On the first meeting of a series: the series' rule. */
  recurrenceRule: RecurrenceRule | null;
  /** On the other meetings of a series: the first meeting's id. */
  recurrenceParentId: string | null;
  /** A series meeting's place in its series (the start its rule gave it). */
  recurrenceStart?: string | null;
  /** The meeting's series (single-meeting responses; null for a one-off; older servers leave it out). */
  series?: MeetingSeries | null;
  templateId: string | null;
  transcript: string | null;
  invitesSentAt: string | null;
  reminderSentAt: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Whether the signed-in user may update this meeting (details, agenda, action items, the Final MOM
   * draft, anyone's notes) — 1.26: its organizers and the people invited to it. Missing on older servers: `true`.
   */
  canEdit?: boolean;
  /**
   * 1.26: …and run it (delete, cancel, invitations, people and co-organizers, send minutes, mark the
   * Final MOM final) — its organizers, co-organizers, the project manager, an admin. Missing: as `canEdit`.
   */
  canManage?: boolean;
  /** List only: how many people are on the meeting (older servers leave it out). */
  attendeeCount?: number;
  /** List only: action items still to do. */
  openActionItemCount?: number;
  /** List only: the first few attendees' names (older servers leave it out). */
  attendees?: string[];
  /** List only: the same first few as faces — name and photo (null: initials; older servers leave it out). */
  attendeeFaces?: MeetingFace[];
  /** List only: how far the minutes are. */
  minutes?: MinutesState;
  /** List only: notes recorded as decisions. */
  decisionCount?: number;
  /** companies: a meeting without a project belongs to one company (a project meeting: null — its project's decide). */
  companyId?: string | null;
  /**
   * companies (GET /meetings/:id): 'invitee' — invited from outside its project's companies, so only
   * the meeting, its people and agenda, the approved minutes and their own action items; else 'full'.
   */
  view?: 'full' | 'invitee';
  /** 1.23: the named series it is in (api/meeting-series.ts), or null — not its repeat (`series`). */
  seriesId?: string | null;
  /** 1.23, list only: that series' name (the cards' Series chip). */
  seriesName?: string | null;
}

export interface Attendee {
  id: string;
  meetingId: string;
  userId: string | null;
  externalName: string | null;
  externalEmail: string | null;
  role: AttendeeRole;
  attendance: AttendanceStatus;
  /** Older servers leave these out (treat as no answer / not invited). */
  response?: InvitationResponse;
  respondedAt?: string | null;
  /** When this person's own invitation was delivered (null = not invited yet). */
  invitedAt?: string | null;
  department: string | null;
  /** 1.26: a co-organizer (the organizer's rights). Older servers leave it out. */
  isOrganizer?: boolean;
  createdAt: string;
  /** Offline app: attendance recorded on this device, not sent yet (never sent by the server). */
  offlinePending?: boolean;
}

export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type ActionItemStatus = 'OPEN' | 'IN_PROGRESS' | 'PENDING' | 'COMPLETED' | 'CANCELLED';

export const ACTION_STATUS_LABELS: Record<ActionItemStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In Progress',
  PENDING: 'Pending',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export interface ActionItem {
  id: string;
  meetingId: string | null;
  agendaItemId: string | null;
  sourceNoteId: string | null;
  projectId: string | null;
  description: string;
  assigneeId: string | null;
  priority: Priority;
  status: ActionItemStatus;
  dueDate: string | null;
  progress: number;
  completedAt: string | null;
  taskId: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  /** Computed by the server: past due and still actionable. */
  overdue: boolean;
  /** Board key of the linked task (null when there is none). */
  taskKey?: string | null;
  /** Import from previous MOM: the item this one was copied from (null: an original). */
  copiedFromId?: string | null;
  /** QA 1.28: the earlier meeting it was copied from (meeting lists only; null when an original or gone). */
  copiedFrom?: { meetingId: string; title: string; startAt: string } | null;
  /** Offline app: the item's version (a change made offline says which one it was made against). */
  version?: number;
  /** Offline app: made or changed on this device, not sent yet (never sent by the server). */
  offlinePending?: boolean;
}

/** Import from previous MOM: a meeting that can be imported from (related ones come first). */
export interface ImportSource {
  id: string;
  title: string;
  startAt: string;
  status: MeetingStatus;
  projectId: string | null;
  projectName: string | null;
  /** Listed first because it is in the same series, or the same project. */
  related: 'series' | 'project' | null;
}

/** Import from previous MOM: what an earlier meeting offers, with what is already in this one marked. */
export interface ImportPreview {
  source: { id: string; title: string; startAt: string; projectId: string | null };
  /** People can be added (the meeting's organizers only). */
  canImportPeople: boolean;
  /** This meeting's Final MOM is final: discussion points and decisions wait until it is reopened. */
  finalMinutesLocked: boolean;
  attendees: Array<{ id: string; userId: string | null; externalName: string | null; externalEmail: string | null; role: 'REQUIRED' | 'OPTIONAL'; department: string | null; already: boolean; invitable: boolean }>;
  agendaItems: Array<{ id: string; title: string; ownerId: string | null; expectedMinutes: number | null; already: boolean }>;
  actionItems: Array<{ id: string; description: string; assigneeId: string | null; dueDate: string | null; priority: Priority; status: ActionItemStatus; done: boolean; agendaTitle: string | null; already: boolean }>;
  discussion: Array<{ index: number; topic: string; text: string; already: boolean }>;
  decisions: Array<{ index: number; text: string; already: boolean }>;
}

export interface ImportChoice {
  sourceId: string;
  attendeeIds: string[];
  agendaItemIds: string[];
  actionItems: Array<{ id: string; assigneeId: string | null; dueDate: string | null }>;
  discussion: number[];
  decisions: number[];
}

export interface ImportCounts {
  attendees: number;
  agendaItems: number;
  actionItems: number;
  discussion: number;
  decisions: number;
  /** Chosen but already in the meeting (left out). */
  skipped: number;
}

export interface NewActionItemInput {
  description: string;
  assigneeId?: string | null;
  priority?: Priority;
  dueDate?: string | null;
  /** 1.23.0: the agenda topic it belongs to (one of the meeting's), or none. */
  agendaItemId?: string | null;
}

export interface ActionItemPatch {
  description?: string;
  /** 1.23.0: move it under another of the meeting's agenda topics, or (null) none. */
  agendaItemId?: string | null;
  assigneeId?: string | null;
  priority?: Priority;
  dueDate?: string | null;
  progress?: number;
  status?: ActionItemStatus;
}

export interface CreateTaskFromNoteInput {
  title?: string;
  description?: string | null;
  projectId?: string | null;
  columnId?: string | null;
  priority?: Priority;
  dueDate?: string | null;
  assigneeId?: string | null;
}

export interface NoteTask {
  id: string;
  key: string;
  title: string;
  projectId: string;
}

/** 27 Dec 2026: someone a decision was decided by — a portal user, or a guest by their row on the meeting. */
export interface NoteDecider {
  userId: string | null;
  attendeeId: string | null;
  name: string;
}

export interface MeetingNote {
  /** Who decided it (shown while it is a Decision). Absent from older servers. */
  decidedBy?: NoteDecider[];
  id: string;
  meetingId: string;
  agendaItemId: string | null;
  authorId: string;
  type: MeetingNoteType;
  body: string;
  /** RICH: `body` is formatted text (a safe, fixed HTML form — shown with RichNoteView). PLAIN when absent. */
  bodyFormat?: 'PLAIN' | 'RICH';
  highlighted: boolean;
  taskId: string | null;
  /** 1.22.3: the current number of the task it became (null without one, or while it isn't known). */
  taskKey?: string | null;
  actionItemId: string | null;
  decisionId: string | null;
  createdAt: string;
  editedAt: string | null;
  /** 1.22.1: who last changed what it says (the author, the meeting's organizer or an administrator). */
  editedById?: string | null;
  /** Offline app: the note's version (an edit made offline says which one it was made against). */
  version?: number;
  /** Offline app: written or changed on this device, not sent yet (never sent by the server). */
  offlinePending?: boolean;
}

/**
 * Files on meetings (12 Dec 2026): a drawing, site photo or document on one of the meeting's notes (a decision is a
 * note too). Its `url` is a private link signed for the reader (as a task's files).
 */
export interface MeetingFile {
  id: string;
  noteId: string;
  meetingId: string;
  uploadedById: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
  /** Offline app: attached without a connection and not uploaded yet — "Waiting to upload" (never from the server). */
  offlinePending?: boolean;
  /** Offline app: the saved file on this device (its preview until it is uploaded). */
  localBlobId?: string;
}

export interface NewNoteInput {
  decidedBy?: NoteDecider[];
  body: string;
  /** RICH: `body` is the editor's HTML (the server cleans it). */
  format?: 'PLAIN' | 'RICH';
  type?: MeetingNoteType;
  agendaItemId?: string | null;
  highlighted?: boolean;
}

export interface NotePatch {
  /** The whole list; left out when it wasn't changed. */
  decidedBy?: NoteDecider[];
  body?: string;
  format?: 'PLAIN' | 'RICH';
  type?: MeetingNoteType;
  agendaItemId?: string | null;
  highlighted?: boolean;
}

export const NOTE_TYPE_LABELS: Record<MeetingNoteType, string> = {
  DISCUSSION: 'Discussion',
  DECISION: 'Decision',
  ACTION: 'Action Item',
  ISSUE: 'Issue',
  QUESTION: 'Question',
  INFORMATION: 'Information',
};

export interface AgendaItem {
  id: string;
  meetingId: string;
  title: string;
  ownerId: string | null;
  expectedMinutes: number | null;
  position: number;
  completed: boolean;
  linkedPrevActionId: string | null;
  createdAt: string;
}

export interface NewAgendaInput {
  title: string;
  ownerId?: string | null;
  expectedMinutes?: number | null;
}

export interface AgendaPatch {
  title?: string;
  ownerId?: string | null;
  expectedMinutes?: number | null;
  completed?: boolean;
}

export interface NewMeetingInput {
  title: string;
  /** 1.28: the room (organizers pick it; it fills the place and an end time). */
  roomId?: string | null;
  /** 1.28 stage 1b: the door screen shows only "Booked". */
  roomPrivate?: boolean;
  /** 1.28 "Make it a meeting": the room-only booking the new meeting takes over (keeps the room and time). */
  fromBookingId?: string;
  description?: string | null;
  category?: string | null;
  status?: MeetingStatus;
  projectId?: string | null;
  organizerId?: string;
  location?: string | null;
  onlineLink?: string | null;
  startAt: string;
  endAt?: string | null;
  timeZone?: string | null;
  recurrenceRule?: RecurrenceRule | null;
  /** companies: a meeting without a project — one of my companies (left out: the picked, else my primary one). */
  companyId?: string | null;
  /** 1.23: "Create a Teams link" (true: made with the organizer's own account; false: taken away). */
  teamsLink?: boolean;
  /** People invited from the new-meeting form, saved with the meeting (all or nothing). */
  attendees?: Array<{ userId?: string; externalName?: string; externalEmail?: string; role?: AttendeeRole; isOrganizer?: boolean }>;
  /** The new-meeting form's agenda, saved with the meeting. */
  agendaItems?: Array<{ title: string; ownerId?: string | null; expectedMinutes?: number | null }>;
  /** 1.23 "New meeting in this series": the named series it joins (same project or company). */
  seriesId?: string;
}

export type MeetingPatch = Partial<Omit<NewMeetingInput, 'startAt' | 'attendees' | 'agendaItems' | 'seriesId' | 'fromBookingId'>> & { startAt?: string };

export interface FreeTimesInput {
  /** The invited portal users, the organizer included. */
  userIds: string[];
  startAt: string;
  minutes: number;
  recurrenceRule?: RecurrenceRule | null;
  /** The meeting being edited: its own time isn't a clash. */
  excludeMeetingId?: string;
  /** companies: the meeting's project (its main company's working hours)… */
  projectId?: string;
  /** …or, without a project, the meeting's company. */
  companyId?: string;
}

export interface FreeTimesReply {
  /** Up to three start times (ISO) when everyone is free, inside working hours. */
  suggestions: string[];
  /** Who already has a meeting at the chosen time (the repeat's first four meetings are checked). */
  clashes: Array<{ userId: string; name: string; date: string; start: string; end: string; title: string | null }>;
  /** The chosen day's busy blocks, per person. A null title is a meeting the requester can't see. */
  day: Array<{ userId: string; name: string; blocks: Array<{ start: string; end: string; title: string | null }> }>;
  workingHours: { days: number[]; start: string; end: string };
}

/** 1.26: one change in a meeting's History (see meeting-history.ts on the server for the actions). */
export interface MeetingHistoryEntry {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  /** Sign in as (12 Dec 2026): the administrator who made it as `actorId` (sent to administrators only). */
  actedById?: string | null;
}

export interface MeetingHistoryPage {
  entries: MeetingHistoryEntry[];
  next: string | null;
  /** People named in the entries (who did it, organizers, people added). */
  names: Record<string, string>;
  projects: Record<string, string>;
}

export interface NewAttendeeInput {
  userId?: string | null;
  externalName?: string | null;
  externalEmail?: string | null;
  role?: AttendeeRole;
  attendance?: AttendanceStatus;
  department?: string | null;
  /** 1.26: add them as a co-organizer (staff only). */
  isOrganizer?: boolean;
}

export type RecipientKind = 'organizer' | 'member' | 'guest';

export interface Recipient {
  name: string;
  email: string;
  kind: RecipientKind;
  attendeeIds: string[];
  alreadyInvited: boolean;
}

export interface SendProblem {
  /** 'error' blocks sending; 'warning' can be sent anyway. */
  level: 'error' | 'warning';
  message: string;
}

export interface InvitePreview {
  recipients: Recipient[];
  missingEmail: { name: string; attendeeId: string }[];
  problems: SendProblem[];
  invitesSentAt: string | null;
}

/**
 * Which copy of the minutes one of the meeting's people gets: the shared email, their own email
 * (invited from another company), later (theirs once the minutes are final) or none (no access).
 */
export type MinutesCopy = 'shared' | 'own' | 'later' | 'none' | 'off';

export interface MinutesPreview {
  subject: string;
  html: string;
  text: string;
  attachmentName: string;
  /** The meeting's people; newer servers add each one's account and copy. */
  recipients: Array<Recipient & { userId?: string; copy?: MinutesCopy }>;
  missingEmail: { name: string; attendeeId: string }[];
  /** The approved final minutes go out (else the draft minutes). */
  final?: boolean;
}

/** Someone the minutes go to: a colleague picked by name, or an email address. */
export type MinutesAddressee = { userId: string } | { email: string };

/** One address of a sent minutes email, with how it went. */
export interface MinutesSentAddress {
  email: string;
  name: string | null;
  userId?: string;
  /** The shared email, or their own (someone from another company). */
  copy: 'shared' | 'own';
  ok: boolean;
  /** 1.23.7: nothing was sent to them on purpose (a client's minutes are off); `error` says why. */
  notSent?: boolean;
  error?: string;
}

/** One emailing of the minutes, as the meeting's "Sent" log shows it. */
export interface MinutesSend {
  id: string;
  sentAt: string;
  sentBy: { id: string; name: string | null } | null;
  final: boolean;
  to: MinutesSentAddress[];
  cc: MinutesSentAddress[];
}

/** What happened to each email of a send. Older servers answer with the totals only. */
export interface SendReport {
  sent: number;
  failed?: number;
  recipients?: { name: string; email: string; kind: RecipientKind; ok: boolean; error?: string; line?: 'to' | 'cc'; copy?: 'shared' | 'own'; notSent?: boolean }[];
  skipped?: { name: string; reason: string }[];
}

export interface MeetingListFilter {
  projectId?: string;
  status?: MeetingStatus;
  mine?: boolean;
  /** A calendar range: meetings starting in [from, to) (ISO instants). */
  from?: string;
  to?: string;
}

/** The id of a meeting's series (its first meeting), or null for a one-off meeting. */
export function seriesIdOf(m: Pick<Meeting, 'id' | 'recurrenceParentId' | 'recurrenceRule'>): string | null {
  return m.recurrenceParentId ?? (m.recurrenceRule ? m.id : null);
}

export type MeetingPhase = 'upcoming' | 'ongoing' | 'completed' | 'cancelled';
/** A face on a meeting card (avatar hotfix): an attendee's name and photo (a guest, or no photo: null). */
export interface MeetingFace {
  name: string;
  avatarUrl: string | null;
}

/** How far a meeting's minutes are: none, notes taken, final minutes drafted, final minutes approved. */
export type MinutesState = 'NONE' | 'NOTES' | 'DRAFT' | 'FINAL';

export interface ProjectMeeting {
  id: string;
  title: string;
  status: MeetingStatus;
  startAt: string;
  endAt: string | null;
  timeZone: string | null;
  location: string | null;
  onlineLink: string | null;
  recurrenceRule: RecurrenceRule | null;
  recurrenceParentId: string | null;
  organizerId: string;
  seriesId: string | null;
  phase: MeetingPhase;
  attendeeCount: number;
  /** The first few attendees' names. */
  attendees: string[];
  /** The same first few as faces — name and photo (null: initials; older servers leave it out). */
  attendeeFaces?: MeetingFace[];
  minutes: MinutesState;
  decisionCount: number;
  openActionItemCount: number;
}

/** A project's meetings for its dashboard. */
export interface ProjectMeetingsOverview {
  meetings: ProjectMeeting[];
  decisions: Array<{ id: string; text: string; meetingId: string; meetingTitle: string | null; at: string }>;
  actionItems: Array<{
    id: string;
    description: string;
    status: ActionItemStatus;
    priority: Priority;
    dueDate: string | null;
    overdue: boolean;
    assignee: { id: string; name: string } | null;
    meetingId: string | null;
    meetingTitle: string | null;
  }>;
  /** Each repeating series once; `firstStartAt` is when it started (the day a weekly repeat follows). */
  series: Array<{ id: string; title: string; rule: RecurrenceRule; firstStartAt?: string; nextMeetingId: string | null; nextStartAt: string | null; upcoming: number }>;
  stats: {
    upcoming: number;
    ongoing: number;
    completed: number;
    cancelled: number;
    nextMeetingId: string | null;
    openActionItems: number;
    overdueActionItems: number;
    decisions: number;
  };
}

export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export const RESPONSE_LABELS: Record<InvitationResponse, string> = {
  PENDING: 'No response',
  ACCEPTED: 'Accepted',
  TENTATIVE: 'Maybe',
  DECLINED: 'Declined',
};

/** Attendance on the day. INVITED is simply "not recorded yet" — the invitation itself is the response. */
export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  INVITED: 'Not recorded',
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  EXCUSED: 'Excused',
};

function queryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `?${s}` : '';
}

/** One of a meeting's people as its roster names them (companies). */
export interface MeetingPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** 1.23: a client account (the roster marks them "Client"). */
  client?: boolean;
}

export function meetingsApi(client: ApiClient) {
  return {
    list: (filter: MeetingListFilter = {}) =>
      client
        .get<{ data: Meeting[] }>(
          `/meetings${queryString({ projectId: filter.projectId, status: filter.status, mine: filter.mine ? 'true' : undefined, from: filter.from, to: filter.to })}`,
        )
        .then((r) => r.data),
    get: (id: string) => client.get<{ data: Meeting }>(`/meetings/${id}`).then((r) => r.data),
    create: (input: NewMeetingInput) => client.post<{ data: Meeting }>('/meetings', input).then((r) => r.data),
    /**
     * companies: who may be invited to a meeting of this project, or (without a project) of this
     * company — the project's companies' people I can see, or my colleagues in that company.
     */
    inviteCandidates: (target: { projectId?: string | null; companyId?: string | null }) =>
      client
        .get<{ data: CompanyPersonOption[] }>(
          `/meetings/invite-candidates${target.projectId ? `?projectId=${encodeURIComponent(target.projectId)}` : `?companyId=${encodeURIComponent(target.companyId ?? '')}`}`,
        )
        .then((r) => r.data),
    /** Free times for a meeting being scheduled: suggestions, clashes and the chosen day's busy blocks. */
    freeTimes: (body: FreeTimesInput) => client.post<{ data: FreeTimesReply }>('/meetings/free-times', body).then((r) => r.data),
    /** `scope: 'series'` changes every upcoming meeting of the meeting's series. */
    update: (id: string, patch: MeetingPatch, scope: SeriesScope = 'one') =>
      client.put<{ data: Meeting }>(`/meetings/${id}${scope === 'series' ? '?scope=series' : ''}`, patch).then((r) => r.data),
    cancel: (id: string, scope: SeriesScope = 'one') =>
      client.post<{ data: Meeting }>(`/meetings/${id}/cancel${scope === 'series' ? '?scope=series' : ''}`).then((r) => r.data),
    /**
     * 1.25.3: a copy of everything in the meeting, as a new draft. `tasks`: what happens to notes and action items
     * that became tasks — copied without them (default), linked to the same tasks, or given new ones.
     */
    duplicate: (id: string, tasks: DuplicateTasks = 'none') =>
      client.post<{ data: Meeting & { tasksMade?: number; tasksNotMade?: number } }>(`/meetings/${id}/duplicate`, { tasks }).then((r) => r.data),
    /** 1.25.3: how many tasks the meeting's notes and action items are linked to (Duplicate asks only when some). */
    duplicateInfo: (id: string) => client.get<{ data: { linkedTasks: number } }>(`/meetings/${id}/duplicate`).then((r) => r.data),
    /** Import from previous MOM: meetings to import from (same series and project first, newest first). */
    importSources: (id: string, q = '') =>
      client.get<{ data: ImportSource[] }>(`/meetings/${id}/import-sources${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then((r) => r.data),
    importPreview: (id: string, sourceId: string) => client.get<{ data: ImportPreview }>(`/meetings/${id}/import-sources/${sourceId}`).then((r) => r.data),
    importFrom: (id: string, choice: ImportChoice) => client.post<{ data: ImportCounts }>(`/meetings/${id}/import`, choice).then((r) => r.data),
    /** 1.26: the meeting's History — who changed what, newest first (pass `next` for older entries). */
    history: (id: string, before?: string | null) =>
      client.get<{ data: MeetingHistoryPage }>(`/meetings/${id}/history${before ? `?before=${encodeURIComponent(before)}` : ''}`).then((r) => r.data),
    remove: (id: string, scope: SeriesScope = 'one') => client.del<void>(`/meetings/${id}${scope === 'series' ? '?scope=series' : ''}`),
    /** A project's meetings, decisions and action items (its dashboard). */
    projectOverview: (projectId: string, opts: { glance?: boolean } = {}) =>
      // Speed (Dec 2026): `glance` = the Overview's one meeting (under way, next, latest held) and the figures only.
      client.get<{ data: ProjectMeetingsOverview }>(`/projects/${projectId}/meetings-overview${opts.glance ? '?view=glance' : ''}`).then((r) => r.data),

    // Attendees (sub-resource)
    listAttendees: (meetingId: string) => client.get<{ data: Attendee[] }>(`/meetings/${meetingId}/attendees`).then((r) => r.data),
    /**
     * companies: the roster and the meeting's people by name (its organizer first) — someone invited
     * from another company doesn't find them in their directory. `people` is empty from an older server.
     */
    listAttendeesWithPeople: (meetingId: string) =>
      client.get<{ data: Attendee[]; people?: MeetingPerson[] }>(`/meetings/${meetingId}/attendees`).then((r) => ({ attendees: r.data, people: Array.isArray(r.people) ? r.people : [] })),
    addAttendee: (meetingId: string, input: NewAttendeeInput) =>
      client.post<{ data: Attendee }>(`/meetings/${meetingId}/attendees`, input).then((r) => r.data),
    /** `externalEmail`: a guest's address, added later ("Add email"). */
    updateAttendee: (meetingId: string, attendeeId: string, patch: { role?: AttendeeRole; attendance?: AttendanceStatus; response?: InvitationResponse; department?: string | null; externalEmail?: string; isOrganizer?: boolean }) =>
      client.patch<{ data: Attendee }>(`/meetings/${meetingId}/attendees/${attendeeId}`, patch).then((r) => r.data),
    removeAttendee: (meetingId: string, attendeeId: string) => client.del<void>(`/meetings/${meetingId}/attendees/${attendeeId}`),
    suggestAttendees: (meetingId: string, previousMeetingIds: string[]) =>
      client.get<{ data: string[] }>(`/meetings/${meetingId}/attendees/suggestions${queryString({ from: previousMeetingIds.join(',') || undefined })}`).then((r) => r.data),

    // Agenda (sub-resource)
    listAgenda: (meetingId: string) => client.get<{ data: AgendaItem[] }>(`/meetings/${meetingId}/agenda`).then((r) => r.data),
    addAgendaItem: (meetingId: string, input: NewAgendaInput) =>
      client.post<{ data: AgendaItem }>(`/meetings/${meetingId}/agenda`, input).then((r) => r.data),
    updateAgendaItem: (meetingId: string, itemId: string, patch: AgendaPatch) =>
      client.patch<{ data: AgendaItem }>(`/meetings/${meetingId}/agenda/${itemId}`, patch).then((r) => r.data),
    removeAgendaItem: (meetingId: string, itemId: string) => client.del<void>(`/meetings/${meetingId}/agenda/${itemId}`),
    reorderAgenda: (meetingId: string, orderedIds: string[]) =>
      client.put<{ data: AgendaItem[] }>(`/meetings/${meetingId}/agenda/reorder`, { orderedIds }).then((r) => r.data),

    // Live meeting notes (sub-resource)
    listNotes: (meetingId: string) => client.get<{ data: MeetingNote[] }>(`/meetings/${meetingId}/notes`).then((r) => r.data),
    /** `clientId` (offline app): sent as X-Client-Id, so a try whose answer was lost and the queued copy make one note. */
    addNote: (meetingId: string, input: NewNoteInput, clientId?: string) =>
      client.post<{ data: MeetingNote }>(`/meetings/${meetingId}/notes`, input, clientId ? { headers: { 'X-Client-Id': clientId } } : undefined).then((r) => r.data),
    updateNote: (meetingId: string, noteId: string, patch: NotePatch) =>
      client.patch<{ data: MeetingNote }>(`/meetings/${meetingId}/notes/${noteId}`, patch).then((r) => r.data),
    removeNote: (meetingId: string, noteId: string) => client.del<void>(`/meetings/${meetingId}/notes/${noteId}`),
    /** Files on meetings: every file on the meeting's notes, newest first. */
    listFiles: (meetingId: string) => client.get<{ data: MeetingFile[] }>(`/meetings/${meetingId}/files`).then((r) => r.data),
    /**
     * Add one file to a note; `onProgress` hears how much has been sent (0–1). `ids` (offline app, installed): the
     * file's X-Client-Id and Idempotency-Key, the same the kept copy is sent with later (one file, whatever happens).
     */
    uploadNoteFile: (meetingId: string, noteId: string, file: File, onProgress?: (fraction: number) => void, ids?: { clientId?: string; idempotencyKey?: string }) => {
      const form = new FormData();
      form.append('file', file, file.name);
      const headers: Record<string, string> = {};
      if (ids?.clientId) headers['X-Client-Id'] = ids.clientId;
      if (ids?.idempotencyKey) headers['Idempotency-Key'] = ids.idempotencyKey;
      const opts = { ...(onProgress ? { onProgress } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
      return client.upload<{ data: MeetingFile }>(`/meetings/${meetingId}/notes/${noteId}/files`, form, Object.keys(opts).length ? opts : undefined).then((r) => r.data);
    },
    removeFile: (meetingId: string, fileId: string) => client.del<void>(`/meetings/${meetingId}/files/${fileId}`),
    /** Undo a note delete (notes are soft-deleted on the server). */
    restoreNote: (meetingId: string, noteId: string) =>
      client.post<{ data: MeetingNote }>(`/meetings/${meetingId}/notes/${noteId}/restore`, {}).then((r) => r.data),

    /** ⭐ Promote a note into a board task; returns the created task and the back-linked note. */
    createTaskFromNote: (meetingId: string, noteId: string, input: CreateTaskFromNoteInput) =>
      // `assigneeError`: the task was created, but assigning it failed (e.g. the person can't see the project).
      // `actionItem`: an action note is also tracked as an action item linked to the task.
      client.post<{ data: { task: NoteTask; note: MeetingNote; assigneeError?: string; actionItem?: ActionItem; actionItemError?: string } }>(`/meetings/${meetingId}/notes/${noteId}/task`, input).then((r) => r.data),

    /** Download the Minutes of Meeting as a PDF blob: the working minutes, or the approved final minutes. */
    exportMinutesPdf: (meetingId: string, version: 'working' | 'final' = 'working') =>
      client.getBlob(`/meetings/${meetingId}/minutes.pdf${version === 'final' ? '?version=final' : ''}`),

    // Final minutes (Final MOM): drafted (AI or notes), edited, then marked final.
    getFinalMinutes: (meetingId: string) => client.get<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes`).then((r) => r.data),
    /** A first draft to edit (not kept until saved). */
    draftFinalMinutes: (meetingId: string, source: 'ai' | 'notes') =>
      client.post<{ data: { content: FinalMinutesContent; source: 'ai' | 'notes' } }>(`/meetings/${meetingId}/final-minutes/draft`, { source }).then((r) => r.data),
    /** 1.22: ask the AI for a draft in the background — answered at once; it is saved (or offered) when ready. */
    draftFinalMinutesWithAi: (meetingId: string) =>
      client
        .post<{ data: { source: 'ai'; joined: boolean; aiDraft: AiDraftState | null } }>(`/meetings/${meetingId}/final-minutes/draft`, { source: 'ai', background: true })
        .then((r) => r.data),
    /** Use the AI's offered draft: it becomes the draft. */
    useAiDraft: (meetingId: string, jobId: string) =>
      client.post<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes/ai-draft/${encodeURIComponent(jobId)}/use`, {}).then((r) => r.data),
    /** Put the AI's offered draft (or a failure's notice) away. */
    discardAiDraft: (meetingId: string, jobId: string) =>
      client.post<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes/ai-draft/${encodeURIComponent(jobId)}/discard`, {}).then((r) => r.data),
    saveFinalMinutes: (meetingId: string, content: FinalMinutesContent) =>
      client.put<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes`, { content }).then((r) => r.data),
    /** Mark them final: with the content on screen, or what was saved. */
    approveFinalMinutes: (meetingId: string, content?: FinalMinutesContent) =>
      client.post<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes/approve`, content ? { content } : {}).then((r) => r.data),
    reopenFinalMinutes: (meetingId: string) => client.post<{ data: FinalMinutes }>(`/meetings/${meetingId}/final-minutes/reopen`, {}).then((r) => r.data),

    // Action items (register + cross-meeting "My Action Items")
    listActionItems: (meetingId: string) => client.get<{ data: ActionItem[] }>(`/meetings/${meetingId}/action-items`).then((r) => r.data),
    /** `clientId` (offline app): sent as X-Client-Id, so a try whose answer was lost and the queued copy make one item. */
    addActionItem: (meetingId: string, input: NewActionItemInput, clientId?: string) =>
      client.post<{ data: ActionItem }>(`/meetings/${meetingId}/action-items`, input, clientId ? { headers: { 'X-Client-Id': clientId } } : undefined).then((r) => r.data),
    updateActionItem: (id: string, patch: ActionItemPatch) => client.patch<{ data: ActionItem }>(`/action-items/${id}`, patch).then((r) => r.data),
    removeActionItem: (id: string) => client.del<void>(`/action-items/${id}`),
    listMyActionItems: (filter: { status?: ActionItemStatus; openOnly?: boolean } = {}) => {
      const qs = new URLSearchParams();
      if (filter.status) qs.set('status', filter.status);
      if (filter.openOnly) qs.set('openOnly', 'true');
      const s = qs.toString();
      return client.get<{ data: ActionItem[] }>(`/me/action-items${s ? `?${s}` : ''}`).then((r) => r.data);
    },

    /** Who an invitation would go to, and anything to fix first (sends nothing). */
    previewInvites: (meetingId: string) => client.get<{ data: InvitePreview }>(`/meetings/${meetingId}/invites/preview`).then((r) => r.data),
    /**
     * Send calendar invitations (.ics): to everyone, or only to people not invited yet. Once
     * invitations went out, sending everyone again needs `resend` (the server answers 409 otherwise).
     */
    sendInvites: (meetingId: string, opts: { onlyNew?: boolean; resend?: boolean } = {}) =>
      client.post<{ data: SendReport }>(`/meetings/${meetingId}/invites`, opts).then((r) => r.data),
    /** The minutes email as it will be sent, and to whom (sends nothing). */
    previewMinutes: (meetingId: string) => client.get<{ data: MinutesPreview }>(`/meetings/${meetingId}/minutes/preview`).then((r) => r.data),
    /** Email the branded minutes PDF: ONE email to its To and Cc lines (the meeting's people by email). */
    sendMinutes: (meetingId: string, lines: { to: MinutesAddressee[]; cc: MinutesAddressee[] }) =>
      client.post<{ data: SendReport }>(`/meetings/${meetingId}/minutes/send`, lines).then((r) => r.data),
    /** The meeting's "Sent" log, newest first (for the people who may send). */
    listMinutesSends: (meetingId: string) => client.get<{ data: MinutesSend[] }>(`/meetings/${meetingId}/minutes/sends`).then((r) => r.data),
    /** The Cc picker's suggestions: addresses used in earlier sends of this project's meetings. */
    minutesSuggestions: (meetingId: string) =>
      client.get<{ data: Array<{ email: string; name: string | null }> }>(`/meetings/${meetingId}/minutes/suggestions`).then((r) => r.data),
  };
}
