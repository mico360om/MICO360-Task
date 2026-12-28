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
  /** What this person wrote on monthly reports: their comments, and their reasons for returning or reopening one. */
  monthlyReportComments: unknown[];
  /** The files this person added to monthly reports (their names and sizes). */
  monthlyReportFiles: unknown[];
  /** Birthdays: this person's greetings, when they were asked for it, and whose birthdays they were told about. */
  birthdays: { greetings: unknown[]; lastAsked: Date | null; toldAbout: unknown[] };
  /** Learning goals: this person's goal and reminder choices, their minutes by day, and the messages sent. */
  learning: { choices: unknown; days: unknown[]; milestones: unknown[]; courseReminders: unknown[] };
  /** Starred items: the projects and tasks this person starred (their own stars only). */
  starredProjects: unknown[];
  starredTasks: unknown[];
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
        // Complete your profile (21 Dec 2026): their designation and mobile number, and when they were shown the window
        // or reminded.
        jobTitle: true,
        smsPhone: true,
        profileSetup: { select: { startedAt: true, guideShownAt: true, lastReminderAt: true, reminders: true } },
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
        birthdayDeclined: true,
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

    const [projects, assigned, created, comments, attachments, chatMessages, meetingNotes, actionItems, activity, accountEvents, micoAiChats, monthlyReports, starredProjects, starredTasks] = await Promise.all([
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
      prisma.projectStar.findMany({
        where: { userId, project: { deletedAt: null } },
        select: { createdAt: true, project: { select: { code: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.taskStar.findMany({
        where: { userId, task: { deletedAt: null } },
        select: { createdAt: true, task: { select: { key: true, title: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    // Prepared or approved by them, or sent to them (their own row of the sending only).
    const managementReports = await prisma.managementReport.findMany({
      where: { OR: [{ builtById: userId }, { approvedById: userId }, { sends: { some: { people: { some: { userId } } } } }] },
      select: { month: true, version: true, builtById: true, approvedById: true, sends: { where: { people: { some: { userId } } }, select: { sentAt: true, people: { where: { userId }, select: { role: true, email: true, via: true, result: true } } }, orderBy: { sentAt: 'desc' } } },
      take: MAX_ROWS,
      orderBy: [{ month: 'desc' }, { id: 'desc' }],
    });
    const reportOf = { select: { month: true, projectId: true, departmentId: true } } as const;
    const [reportWords, reportFiles] = await Promise.all([
      prisma.monthlyReportEvent.findMany({
        where: { actorId: userId, body: { not: null } },
        select: { type: true, body: true, createdAt: true, report: reportOf },
        take: MAX_ROWS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      prisma.monthlyReportFile.findMany({
        where: { uploadedById: userId },
        select: { name: true, mime: true, size: true, createdAt: true, report: reportOf },
        take: MAX_ROWS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const targets = [...monthlyReports, ...reportWords.map((w) => w.report), ...reportFiles.map((x) => x.report)];
    const [projectNames, departmentNames] = await Promise.all([
      prisma.project.findMany({ where: { id: { in: [...new Set(targets.map((r) => r.projectId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
      prisma.department.findMany({ where: { id: { in: [...new Set(targets.map((r) => r.departmentId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } }),
    ]);
    const targetName = new Map([...projectNames, ...departmentNames].map((x) => [x.id, x.name]));

    const [greetings, greetingNotices, ask, told] = await Promise.all([
      prisma.birthdayGreeting.findMany({ where: { userId }, select: { year: true, day: true, sentAt: true, toldCount: true }, orderBy: { year: 'desc' }, take: MAX_ROWS }),
      prisma.birthdayNotice.findMany({ where: { userId, recipientId: userId }, select: { year: true, bell: true, push: true, email: true } }),
      prisma.birthdayAsk.findUnique({ where: { userId }, select: { askedAt: true } }),
      prisma.birthdayNotice.findMany({
        where: { recipientId: userId, userId: { not: userId } },
        select: { sentAt: true, bell: true, push: true, user: { select: { firstName: true, lastName: true } } },
        orderBy: { sentAt: 'desc' },
        take: MAX_ROWS,
      }),
    ]);
    const [learningChoices, learningDays, learningMilestones, courseReminders] = await Promise.all([
      prisma.learningPerson.findUnique({ where: { userId }, select: { goalMinutes: true, goalOff: true, frequency: true, remindAt: true, wellDone: true, lastReminderDay: true } }),
      prisma.learningDay.findMany({ where: { userId }, select: { day: true, seconds: true, goalMinutes: true }, orderBy: { day: 'desc' }, take: MAX_ROWS }),
      prisma.learningMilestone.findMany({ where: { userId, state: 'SENT' }, select: { scope: true, step: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: MAX_ROWS }),
      prisma.trainingCourseReminder.findMany({ where: { userId, state: 'SENT' }, select: { courseId: true, day: true, kind: true, note: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: MAX_ROWS }),
    ]);
    const channels = new Map(greetingNotices.map(({ year, ...c }) => [year, c]));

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
      monthlyReportComments: reportWords.map(({ report, ...w }) => ({ month: report.month, target: targetName.get(report.projectId ?? report.departmentId ?? '') ?? null, ...w })),
      monthlyReportFiles: reportFiles.map(({ report, ...x }) => ({ month: report.month, target: targetName.get(report.projectId ?? report.departmentId ?? '') ?? null, ...x })),
      birthdays: {
        greetings: greetings.map((g) => ({ ...g, ...(channels.get(g.year) ?? {}) })),
        lastAsked: ask?.askedAt ?? null,
        toldAbout: told.map(({ user: u, ...n }) => ({ name: `${u.firstName} ${u.lastName}`.trim(), ...n })),
      },
      learning: { choices: learningChoices, days: learningDays, milestones: learningMilestones, courseReminders },
      starredProjects: starredProjects.map((s) => ({ project: s.project, starredAt: s.createdAt })),
      starredTasks: starredTasks.map((s) => ({ task: s.task, starredAt: s.createdAt })),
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
