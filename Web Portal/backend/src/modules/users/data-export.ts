import type { PrismaClient } from '@prisma/client';

/**
 * "Download my data" (docs/DATA-POLICY.md, subject requests): everything the system holds that is
 * about or by one person, as one JSON document. Shared work other people created is left out except
 * where it gives context (a task's key and title). Deleted items are left out. Large histories are
 * capped at the most recent MAX_ROWS entries per section.
 */

export const MAX_ROWS = 5000;

export interface UserDataExport {
  exportedAt: string;
  profile: Record<string, unknown>;
  projects: unknown[];
  tasksAssignedToMe: unknown[];
  tasksICreated: unknown[];
  comments: unknown[];
  attachments: unknown[];
  chatMessages: unknown[];
  meetingNotes: unknown[];
  actionItems: unknown[];
  activity: unknown[];
  accountEvents: unknown[];
  /** The person's own MICO AI chats: titles, questions and the answers' words. */
  micoAiChats: unknown[];
  /** Monthly reports this person submitted or approved: month, target and status only. */
  monthlyReports: unknown[];
  /** Management reports this person prepared, approved or was sent: month and version only (never the other people). */
  managementReports: unknown[];
}

export type DataExporter = (userId: string) => Promise<UserDataExport | null>;

export function createPrismaDataExporter(prisma: PrismaClient): DataExporter {
  const taskSelect = {
    key: true,
    title: true,
    description: true,
    priority: true,
    startDate: true,
    dueDate: true,
    progress: true,
    completedAt: true,
    createdAt: true,
    project: { select: { code: true, name: true } },
    column: { select: { name: true, category: true } },
  } as const;

  return async (userId) => {
    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        status: true,
        timezone: true,
        locale: true,
        dateFormat: true,
        theme: true,
        // Birthdays: the person's own date and share switch.
        birthMonth: true,
        birthDay: true,
        birthYear: true,
        birthdayShared: true,
        notificationPrefs: true,
        lastActiveAt: true,
        lastLoginAt: true,
        welcomeSentAt: true,
        createdAt: true,
        updatedAt: true,
        roles: { select: { role: { select: { name: true } } } },
      },
    });
    if (!user) return null;

    const [projects, assigned, created, comments, attachments, chatMessages, meetingNotes, actionItems, activity, accountEvents, micoAiChats, monthlyReports] = await Promise.all([
      prisma.projectMember.findMany({
        where: { userId, project: { deletedAt: null } },
        select: { role: true, addedAt: true, project: { select: { code: true, name: true, status: true } } },
      }),
      prisma.taskAssignee.findMany({
        where: { userId, task: { deletedAt: null } },
        select: { assignedAt: true, task: { select: taskSelect } },
        take: MAX_ROWS,
        orderBy: { assignedAt: 'desc' },
      }),
      prisma.task.findMany({ where: { createdById: userId, deletedAt: null }, select: taskSelect, take: MAX_ROWS, orderBy: { createdAt: 'desc' } }),
      prisma.comment.findMany({
        where: { userId, deletedAt: null },
        select: { body: true, createdAt: true, editedAt: true, task: { select: { key: true, title: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.attachment.findMany({
        where: { uploadedById: userId },
        select: { filename: true, mimeType: true, sizeBytes: true, url: true, createdAt: true, task: { select: { key: true, title: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.chatMessage.findMany({
        where: { userId, deletedAt: null },
        select: { body: true, createdAt: true, editedAt: true, conversationId: true, conversation: { select: { kind: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.meetingNote.findMany({
        where: { authorId: userId, deletedAt: null },
        // bodyFormat says whether the body is plain text or formatted (HTML).
        select: { type: true, body: true, bodyFormat: true, createdAt: true, editedAt: true, meeting: { select: { title: true, startAt: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.actionItem.findMany({
        where: { OR: [{ assigneeId: userId }, { createdById: userId }] },
        select: { description: true, status: true, priority: true, dueDate: true, completedAt: true, createdAt: true, assigneeId: true, meeting: { select: { title: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.activity.findMany({
        where: { userId },
        select: { action: true, meta: true, createdAt: true, task: { select: { key: true } }, project: { select: { code: true } } },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.auditLog.findMany({
        where: { OR: [{ userId }, { entityId: userId }] },
        select: { action: true, module: true, createdAt: true, ip: true },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.micoAiChat.findMany({
        where: { userId },
        select: {
          title: true,
          createdAt: true,
          messages: { select: { role: true, text: true, status: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: MAX_ROWS },
        },
        take: MAX_ROWS,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.monthlyReport.findMany({
        where: { OR: [{ submittedById: userId }, { approvedById: userId }] },
        select: { month: true, kind: true, status: true, projectId: true, departmentId: true, submittedById: true, approvedById: true },
        take: MAX_ROWS,
        orderBy: [{ month: 'desc' }, { id: 'desc' }],
      }),
    ]);
    // Prepared or approved by them, or sent to them (their own row of the sending only).
    const managementReports = await prisma.managementReport.findMany({
      where: { OR: [{ builtById: userId }, { approvedById: userId }, { sends: { some: { people: { some: { userId } } } } }] },
      select: { month: true, version: true, builtById: true, approvedById: true, sends: { where: { people: { some: { userId } } }, select: { sentAt: true, people: { where: { userId }, select: { role: true, email: true, via: true, result: true } } }, orderBy: { sentAt: 'desc' } } },
      take: MAX_ROWS,
      orderBy: [{ month: 'desc' }, { id: 'desc' }],
    });
    const [projectNames, departmentNames] = await Promise.all([
      prisma.project.findMany({ where: { id: { in: monthlyReports.map((r) => r.projectId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      prisma.department.findMany({ where: { id: { in: monthlyReports.map((r) => r.departmentId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const targetName = new Map([...projectNames, ...departmentNames].map((x) => [x.id, x.name]));

    const { roles, ...profile } = user;
    return {
      exportedAt: new Date().toISOString(),
      profile: { ...profile, roles: roles.map((r) => r.role.name) },
      projects,
      tasksAssignedToMe: assigned.map(({ assignedAt, task }) => ({ ...task, assignedAt })),
      tasksICreated: created,
      comments,
      attachments,
      chatMessages: chatMessages.map(({ conversation, ...m }) => ({ ...m, conversationKind: conversation.kind })),
      meetingNotes,
      actionItems: actionItems.map(({ assigneeId, ...a }) => ({ ...a, assignedToMe: assigneeId === userId })),
      activity,
      accountEvents,
      micoAiChats,
      monthlyReports: monthlyReports.map((r) => ({
        month: r.month,
        target: targetName.get(r.projectId ?? r.departmentId ?? '') ?? null,
        kind: r.kind,
        status: r.status,
        iSubmitted: r.submittedById === userId,
        iApproved: r.approvedById === userId,
      })),
      managementReports: managementReports.map((r) => ({
        month: r.month,
        version: r.version,
        iPrepared: r.builtById === userId,
        iApproved: r.approvedById === userId,
        sentToMe: r.sends.flatMap((s) => s.people.map((p) => ({ sentAt: s.sentAt, ...p }))),
      })),
    };
  };
}
