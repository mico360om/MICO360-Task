/**
 * What MICO AI's tools read, and nothing else: there are no write methods here, so a tool can never
 * create, change or delete anything. Every method that lists things takes the scope the person may
 * see (project ids from the same project-access rule as the rest of the app; null for an admin),
 * and the tools check the results again before using them.
 */
import type { ExternalContactFields } from '../tasks/external-contacts';

export interface Viewer {
  userId: string;
  roles: string[];
  /**
   * companies: the company picked in the top bar when the question was asked (X-Company-Id; null or
   * absent = all their companies). It goes with the question into its background answer: every
   * tool and every proposed change answers from that company's projects only.
   */
  pick?: string | null;
  /** 17 Dec 2026 (rule lookups): the asker's language, so a rule's words come back in it. Absent: English. */
  lang?: 'en' | 'ar';
  /**
   * 24 Dec 2026: the task or project this question was asked from ("Ask MICO AI"), already checked as theirs to open. The
   * lookups may read this one record even when the picked company or "Show my projects only" leaves it out of their lists.
   */
  focus?: { type: 'task' | 'project'; id: string; projectId: string };
}

/** companies: a viewer with the pick the question was asked under. */
export type MicoAiViewer = Viewer & { pick: string | null };

export interface AiProjectRec {
  id: string;
  code: string;
  number: string | null;
  name: string;
  status: string;
  clientName: string | null;
  description: string | null;
  startDate: Date | null;
  targetDate: Date | null;
  managerId: string | null;
  ownerId: string | null;
}

export interface AiTaskRec {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  /** The column's name ("In review"): its status as the team calls it. */
  columnName: string;
  /** BACKLOG | TODO | IN_PROGRESS | BLOCKED | REVIEW | DONE */
  category: string;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  progress: number;
  isMilestone: boolean;
  assigneeIds: string[];
  /** Waiting for approval since then (task approvals): not overdue while it waits (owner, 30 Oct). */
  approvalRequestedAt?: Date | null;
  /** Task archive: when it was archived (null/absent: it isn't) — found by search, marked; out of open lists; figures keep it only when done. */
  archivedAt?: Date | null;
}

export interface AiTaskLink {
  id: string;
  key: string;
  title: string;
  projectId: string;
  category: string;
  columnName: string;
}

export interface AiActivityRec {
  id: string;
  taskId: string | null;
  projectId: string | null;
  userId: string;
  action: string;
  meta: unknown;
  createdAt: Date;
  task: { id: string; key: string; title: string } | null;
}

export interface AiTaskExtras {
  description: string | null;
  checklist: Array<{ text: string; done: boolean }>;
  /** The people outside the company responsible for it, in order (MICO AI may read them, never change them). */
  externalContacts: ExternalContactFields[];
  /** 1.24: its categories' names (MICO AI may read them; its actions never set them). */
  categories?: string[];
  comments: Array<{ userId: string; body: string; createdAt: Date }>;
  /** Newest first. */
  activity: AiActivityRec[];
  blockedBy: AiTaskLink[];
  blocks: AiTaskLink[];
  meeting: { id: string; title: string; startAt: Date } | null;
}

export interface AiMeetingRec {
  id: string;
  title: string;
  projectId: string | null;
  organizerId: string;
  createdById: string;
  attendeeUserIds: string[];
  startAt: Date;
  endAt: Date | null;
  status: string;
  location: string | null;
  decisions: number;
  openActionItems: number;
  /**
   * companies: the companies it belongs to — its project's active companies, or (no project) its own
   * company. Absent (older sources): no company rule applies to it.
   */
  companyIds?: string[];
}

export interface AiMeetingDetail extends AiMeetingRec {
  description: string | null;
  timeZone: string | null;
  attendees: Array<{ userId: string | null; name: string | null; response: string; attendance: string }>;
  agenda: Array<{ title: string; ownerId: string | null; minutes: number | null; completed: boolean }>;
  notes: Array<{ type: string; text: string; authorId: string; agendaTitle: string | null; createdAt: Date }>;
  actionItems: Array<{ description: string; assigneeId: string | null; dueDate: Date | null; status: string; taskId: string | null; taskKey: string | null }>;
  decisionsList: Array<{ title: string; description: string | null; status: string }>;
  finalMinutes: {
    status: 'DRAFT' | 'APPROVED';
    summary: string;
    discussion: Array<{ topic: string; text: string }>;
    decisions: string[];
    risks: string[];
    nextSteps: string[];
  } | null;
}

export interface AiActionItemRec {
  id: string;
  description: string;
  assigneeId: string | null;
  dueDate: Date | null;
  status: string;
  meetingId: string;
  taskId: string | null;
  taskKey: string | null;
}

export interface AiConversationRec {
  id: string;
  kind: 'PROJECT' | 'DIRECT';
  projectId: string | null;
  /** For a direct conversation: the people in it. */
  participantIds: string[];
}

export interface AiChatMessageRec {
  id: string;
  conversationId: string;
  userId: string;
  body: string;
  createdAt: Date;
}

export interface AiPersonRec {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  active: boolean;
}

export interface AiMembershipRec {
  projectId: string;
  userId: string;
  role: 'OWNER' | 'MANAGER' | 'MEMBER';
}

/** Some of the rows that matched, and how many matched in all. */
export interface Page<T> {
  rows: T[];
  total: number;
}

/** An action item with the facts of its meeting (so its visibility can be checked again). */
export interface AiActionItemWithMeeting extends AiActionItemRec {
  meeting: AiMeetingRec;
}

export interface MicoAiDataPort {
  /** The project-access rule the task, board and project pages use: null = admin (every project). */
  accessibleProjectIds(viewer: Viewer): Promise<string[] | null>;
  /** 1.22: does this administrator list like a team member ("Show my projects only")? Absent: never. */
  myProjectsOnly?(viewer: Viewer): Promise<boolean>;
  /**
   * 1.22 (owner, 4 Nov — "always show my own"): the projects the asker's OWN tasks are listed from —
   * accessibleProjectIds with "Show my projects only" never applied. Absent: accessibleProjectIds.
   */
  ownProjectIds?(viewer: Viewer): Promise<string[] | null>;
  projects(ids: string[] | null): Promise<AiProjectRec[]>;
  tasks(filter: { projectIds: string[] | null; projectId?: string; assigneeId?: string }): Promise<AiTaskRec[]>;
  /** One task by id, or by its number however it is typed ("mico 142", "MICO142") now or before it moved, within the scope; or null. */
  findTask(projectIds: string[] | null, keyOrId: string): Promise<AiTaskRec | null>;
  /** The project of each of these (not deleted) tasks: to check results kept from earlier questions. */
  taskProjectIds(taskIds: string[]): Promise<Map<string, string>>;
  taskExtras(taskId: string): Promise<AiTaskExtras>;
  /** Newest first within the period; `total` counts every match. */
  activity(filter: { projectIds: string[] | null; projectId?: string; from: Date; to: Date; limit: number }): Promise<Page<AiActivityRec>>;
  /**
   * Meetings the viewer may see (the meeting-access rule) starting in the range, nearest to `around`
   * first: those at or after it soonest first, then earlier ones latest first. `text` narrows by title.
   */
  meetings(viewer: Viewer, filter: { projectIds: string[] | null; projectId?: string; from: Date; to: Date; limit: number; around: Date; text?: string }): Promise<Page<AiMeetingRec>>;
  /** These meetings' facts, whoever may see them (the caller applies the meeting rule). */
  meetingsByIds(ids: string[]): Promise<AiMeetingRec[]>;
  /** The meeting pages' own checks: who may see it, and who may change it (a draft Final MOM is theirs only). */
  canViewMeeting(viewer: Viewer, meetingId: string): Promise<boolean>;
  canEditMeeting(viewer: Viewer, meetingId: string): Promise<boolean>;
  meetingDetail(meetingId: string): Promise<AiMeetingDetail | null>;
  /** Action items of meetings the viewer may see that start in the range, the latest meetings first. */
  actionItems(
    viewer: Viewer,
    filter: { projectIds: string[] | null; projectId?: string; from: Date; to: Date; assigneeId?: string; status?: 'open' | 'done'; limit: number },
  ): Promise<Page<AiActionItemWithMeeting>>;
  /** The conversations the chat module lets the viewer open (their direct ones and their projects' channels). */
  conversations(viewer: Viewer): Promise<AiConversationRec[]>;
  /** Newest first; `total` counts every match. */
  chatMessages(filter: { conversationIds: string[]; text?: string; senderIds?: string[]; from?: Date; to?: Date; limit: number }): Promise<Page<AiChatMessageRec>>;
  /**
   * The people this person may know (names and usernames only): companies — colleagues, teammates
   * on projects they see and direct-chat partners; an administrator everyone. Without a viewer: everyone.
   */
  people(viewer?: Viewer): Promise<AiPersonRec[]>;
  /** companies: this person's active companies (a meeting they were only invited to shows no notes). Absent: no such rule. */
  companiesOf?(viewer: Viewer): Promise<string[]>;
  /** Owners, managers and members of these projects (null: all). */
  memberships(projectIds: string[] | null): Promise<AiMembershipRec[]>;
}
