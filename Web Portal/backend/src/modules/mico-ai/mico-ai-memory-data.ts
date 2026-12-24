import type {
  AiActionItemRec,
  AiActivityRec,
  AiChatMessageRec,
  AiConversationRec,
  AiMeetingDetail,
  AiMembershipRec,
  AiPersonRec,
  AiProjectRec,
  AiTaskExtras,
  AiTaskRec,
  MicoAiDataPort,
  Viewer,
} from './mico-ai-data';

/**
 * An in-memory MICO AI data port (the quality check's made-up company, and the tests), following the app's rules: a project is visible to its
 * owner, manager, creator and members (admins see all); a meeting to its organizer, creator and
 * attendees and its project's people; a conversation to its people (direct) or its project's people.
 */
export interface MemoryData {
  projects: Array<AiProjectRec & { createdById: string }>;
  members: AiMembershipRec[];
  tasks: AiTaskRec[];
  extras?: Record<string, Partial<AiTaskExtras>>;
  activity?: AiActivityRec[];
  meetings?: AiMeetingDetail[];
  actionItems?: AiActionItemRec[];
  conversations?: AiConversationRec[];
  messages?: AiChatMessageRec[];
  people: AiPersonRec[];
}

const isAdmin = (v: Viewer) => v.roles.includes('ADMIN');
const inRange = (d: Date, from?: Date, to?: Date) => (!from || d >= from) && (!to || d <= to);

export function createMemoryMicoAiData(d: MemoryData): MicoAiDataPort & { calls: string[] } {
  const calls: string[] = [];
  const visible = (v: Viewer): string[] | null =>
    isAdmin(v)
      ? null
      : d.projects
          .filter((p) => p.ownerId === v.userId || p.managerId === v.userId || d.members.some((m) => m.projectId === p.id && m.userId === v.userId))
          .map((p) => p.id);
  const within = (ids: string[] | null, projectId: string | null) => ids === null || (!!projectId && ids.includes(projectId));
  const meetingVisible = (v: Viewer, m: AiMeetingDetail) =>
    isAdmin(v) || m.organizerId === v.userId || m.createdById === v.userId || m.attendeeUserIds.includes(v.userId) || (!!m.projectId && (visible(v) ?? []).includes(m.projectId));
  /** Owner, named manager or a MANAGER member: the projects whose meetings a person may change. */
  const manages = (userId: string, projectId: string | null) => {
    const p = d.projects.find((x) => x.id === projectId);
    return !!p && (p.ownerId === userId || p.managerId === userId || d.members.some((m) => m.projectId === p.id && m.userId === userId && m.role === 'MANAGER'));
  };
  /** Nearest to `around` first: at or after it soonest first, then earlier ones latest first. */
  const nearest = (around: Date) => (a: { startAt: Date }, b: { startAt: Date }) => {
    const fa = a.startAt >= around;
    const fb = b.startAt >= around;
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? a.startAt.getTime() - b.startAt.getTime() : b.startAt.getTime() - a.startAt.getTime();
  };
  const page = <T,>(rows: T[], limit: number) => ({ rows: rows.slice(0, limit), total: rows.length });

  return {
    calls,
    async accessibleProjectIds(v) {
      calls.push('accessibleProjectIds');
      return visible(v);
    },
    async projects(ids) {
      calls.push('projects');
      return d.projects.filter((p) => within(ids, p.id));
    },
    async tasks(f) {
      calls.push('tasks');
      return d.tasks.filter((t) => within(f.projectIds, t.projectId) && (!f.projectId || t.projectId === f.projectId) && (!f.assigneeId || t.assigneeIds.includes(f.assigneeId)));
    },
    async findTask(ids, keyOrId) {
      calls.push('findTask');
      return d.tasks.find((t) => within(ids, t.projectId) && (t.id === keyOrId || t.key.toLowerCase() === keyOrId.toLowerCase())) ?? null;
    },
    async taskProjectIds(ids) {
      calls.push('taskProjectIds');
      return new Map(d.tasks.filter((t) => ids.includes(t.id)).map((t) => [t.id, t.projectId]));
    },
    async taskExtras(taskId) {
      calls.push('taskExtras');
      const e = d.extras?.[taskId] ?? {};
      return { description: null, checklist: [], externalContacts: [], comments: [], activity: [], blockedBy: [], blocks: [], meeting: null, ...e };
    },
    async activity(f) {
      calls.push('activity');
      const rows = (d.activity ?? [])
        .filter((a) => within(f.projectIds, a.projectId) && (!f.projectId || a.projectId === f.projectId) && inRange(a.createdAt, f.from, f.to))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return page(rows, f.limit);
    },
    async meetings(v, f) {
      calls.push('meetings');
      const rows = (d.meetings ?? [])
        .filter((m) => meetingVisible(v, m) && (!f.projectId || m.projectId === f.projectId) && inRange(m.startAt, f.from, f.to) && (!f.text || m.title.toLowerCase().includes(f.text.toLowerCase())))
        .sort(nearest(f.around));
      return page(rows, f.limit);
    },
    async meetingsByIds(ids) {
      calls.push('meetingsByIds');
      return (d.meetings ?? []).filter((m) => ids.includes(m.id));
    },
    async canViewMeeting(v, id) {
      calls.push('canViewMeeting');
      // As the app's rule: an admin may view any meeting id, before anything checks that it exists.
      if (isAdmin(v)) return true;
      const m = (d.meetings ?? []).find((x) => x.id === id);
      return !!m && meetingVisible(v, m);
    },
    async canEditMeeting(v, id) {
      calls.push('canEditMeeting');
      if (isAdmin(v)) return true;
      const m = (d.meetings ?? []).find((x) => x.id === id);
      return !!m && (m.organizerId === v.userId || m.createdById === v.userId || manages(v.userId, m.projectId));
    },
    async meetingDetail(id) {
      calls.push('meetingDetail');
      return (d.meetings ?? []).find((m) => m.id === id) ?? null;
    },
    async actionItems(v, f) {
      calls.push('actionItems');
      const OPEN = ['OPEN', 'IN_PROGRESS', 'PENDING'];
      const rows = (d.actionItems ?? [])
        .map((a) => ({ ...a, meeting: (d.meetings ?? []).find((m) => m.id === a.meetingId)! }))
        .filter(
          (a) =>
            a.meeting &&
            meetingVisible(v, a.meeting) &&
            (!f.projectId || a.meeting.projectId === f.projectId) &&
            inRange(a.meeting.startAt, f.from, f.to) &&
            (!f.assigneeId || a.assigneeId === f.assigneeId) &&
            (!f.status || (f.status === 'open') === OPEN.includes(a.status)),
        )
        .sort((a, b) => b.meeting.startAt.getTime() - a.meeting.startAt.getTime());
      return page(rows, f.limit);
    },
    async conversations(v) {
      calls.push('conversations');
      const ids = visible(v);
      return (d.conversations ?? []).filter((c) => (c.kind === 'DIRECT' ? c.participantIds.includes(v.userId) : within(ids, c.projectId)));
    },
    async chatMessages(f) {
      calls.push('chatMessages');
      const rows = (d.messages ?? [])
        .filter(
          (m) =>
            f.conversationIds.includes(m.conversationId) &&
            (!f.text || m.body.toLowerCase().includes(f.text.toLowerCase())) &&
            (!f.senderIds || f.senderIds.includes(m.userId)) &&
            inRange(m.createdAt, f.from, f.to),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return page(rows, f.limit);
    },
    async people() {
      calls.push('people');
      return d.people;
    },
    async memberships(ids) {
      calls.push('memberships');
      const out: AiMembershipRec[] = [];
      for (const p of d.projects.filter((x) => within(ids, x.id))) {
        if (p.ownerId) out.push({ projectId: p.id, userId: p.ownerId, role: 'OWNER' });
        if (p.managerId && p.managerId !== p.ownerId) out.push({ projectId: p.id, userId: p.managerId, role: 'MANAGER' });
        for (const m of d.members.filter((x) => x.projectId === p.id)) if (!out.some((o) => o.projectId === p.id && o.userId === m.userId)) out.push(m);
      }
      return out;
    },
  };
}
