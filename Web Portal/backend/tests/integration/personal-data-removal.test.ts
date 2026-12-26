import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { createPersonalDataRemover } from '../../src/modules/data-policy/personal-data-removal';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Data policy (owner, 12 Dec 2026): "Remove personal data…" on a real database (TEST_DATABASE_URL, migrations applied).
// Only this file's people (emails ending in @erase-dev.test) and rows are made and removed.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const DOMAIN = '@erase-dev.test';

// Distinctive values, so a search of the whole database finds only what this test wrote.
const OLD = {
  email: `zephyrine.quillfeather${DOMAIN}`,
  username: 'zephyrine-quillfeather-77',
  firstName: 'Zephyrine',
  lastName: 'Quillfeather',
  jobTitle: 'Chief Contoso Surveyor',
  smsPhone: '+96891234567',
  phone: '+96899876543',
  organisation: 'Fabrikam Survey Bureau',
  avatarUrl: '/uploads/avatars/zephyrine-photo.png',
};
const FULL_NAME = `${OLD.firstName} ${OLD.lastName}`;

async function clean() {
  const people = await prisma.user.findMany({ where: { OR: [{ email: { endsWith: DOMAIN } }, { email: { startsWith: 'former-user-' }, lastName: { startsWith: 'erase' } }] }, select: { id: true } });
  const all = await prisma.user.findMany({ where: { OR: [{ email: { endsWith: DOMAIN } }, { username: { startsWith: 'erase-dev-' } }] }, select: { id: true } });
  const ids = [...new Set([...people, ...all].map((p) => p.id))];
  await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { entityId: { in: ids } }, { module: 'erase-dev' }] } });
  await prisma.emailLog.deleteMany({ where: { OR: [{ template: 'erase-dev' }, { toAddress: { endsWith: DOMAIN } }] } });
  await prisma.smsMessage.deleteMany({ where: { dedupeKey: { startsWith: 'erase-dev:' } } });
  await prisma.trainingCertificate.deleteMany({ where: { code: { startsWith: 'ERASEDEV' } } });
  await prisma.meeting.deleteMany({ where: { title: 'erase-dev meeting' } });
  await prisma.task.deleteMany({ where: { title: 'erase-dev task' } });
  await prisma.project.deleteMany({ where: { code: 'ERASEDEV' } });
  await prisma.micoAiChat.deleteMany({ where: { userId: { in: ids } } });
  await prisma.microsoftConnection.deleteMany({ where: { userId: { in: ids } } });
  await prisma.endedSession.deleteMany({ where: { userId: { in: ids } } });
  await prisma.activity.deleteMany({ where: { userId: { in: ids } } });
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.comment.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

/** Every text-like column of every table in the test database that holds `needle` (table.column list). */
async function whereFound(needle: string): Promise<string[]> {
  const cols = await prisma.$queryRaw<{ t: string; c: string }[]>`
    SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE IN ('char','varchar','tinytext','text','mediumtext','longtext','json')`;
  const found: string[] = [];
  for (const { t, c } of cols) {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint | number }[]>(`SELECT COUNT(*) AS n FROM \`${t}\` WHERE LOWER(CAST(\`${c}\` AS CHAR)) LIKE ?`, `%${needle.toLowerCase()}%`);
    if (Number(rows[0]?.n ?? 0) > 0) found.push(`${t}.${c}`);
  }
  return found;
}

async function seed() {
  const admin = await prisma.user.create({ data: { email: `admin${DOMAIN}`, username: 'erase-dev-admin', passwordHash: 'x', firstName: 'Acme', lastName: 'Admin' } });
  const mate = await prisma.user.create({ data: { email: `mate${DOMAIN}`, username: 'erase-dev-mate', passwordHash: 'x', firstName: 'Northwind', lastName: 'Mate' } });
  const zee = await prisma.user.create({ data: { ...OLD, passwordHash: '$2a$10$abcdefghijklmnopqrstuv', status: 'INACTIVE', smsUrgent: true, birthMonth: 3, birthDay: 15, birthYear: 1990, birthdayShared: false } });
  // Birthdays (20 Dec 2026): this year's greeting record.
  await prisma.birthdayGreeting.create({ data: { userId: zee.id, year: 2026, day: '2026-03-15', toldCount: 4 } });
  // Birthday improvements (21 Dec 2026): who was told, what they were told, when they were asked.
  await prisma.birthdayNotice.createMany({ data: [{ userId: zee.id, year: 2026, recipientId: admin.id, bell: 'SENT' }, { userId: admin.id, year: 2026, recipientId: zee.id, bell: 'SENT' }] });
  await prisma.birthdayAsk.create({ data: { userId: zee.id, askedAt: new Date(), askedById: admin.id } });
  // Complete your profile (21 Dec 2026): when the window was shown and the reminders.
  await prisma.profileSetup.create({ data: { userId: zee.id, startedAt: new Date(), guideShownAt: new Date(), reminders: 2 } });
  const project = await prisma.project.create({ data: { name: 'Contoso tower', code: 'ERASEDEV', createdById: admin.id } as Prisma.ProjectUncheckedCreateInput });
  const column = await prisma.kanbanColumn.create({ data: { projectId: project.id, name: 'To do', position: 0 } as Prisma.KanbanColumnUncheckedCreateInput });
  const task = await prisma.task.create({ data: { title: 'erase-dev task', projectId: project.id, columnId: column.id, createdById: zee.id, key: 'ERASEDEV-1' } as unknown as Prisma.TaskUncheckedCreateInput });
  const comment = await prisma.comment.create({ data: { taskId: task.id, userId: zee.id, body: 'The survey is done.' } as Prisma.CommentUncheckedCreateInput });
  const meeting = await prisma.meeting.create({ data: { title: 'erase-dev meeting', organizerId: zee.id, createdById: zee.id, startAt: new Date() } as Prisma.MeetingUncheckedCreateInput });

  // Their sign-ins, devices and private things.
  await prisma.refreshToken.create({ data: { userId: zee.id, tokenHash: `erase-dev-${Date.now()}`, expiresAt: new Date(Date.now() + 86400000), userAgent: 'Firefox' } });
  await prisma.loginOtp.create({ data: { userId: zee.id, codeHash: 'x', expiresAt: new Date(Date.now() + 60000) } });
  await prisma.signInChallenge.create({ data: { userId: zee.id, kind: 'SIGN_IN', tokenHash: `erase-dev-c-${Date.now()}`, codeHash: 'x', sentTo: OLD.email, lastSentAt: new Date(), expiresAt: new Date(Date.now() + 60000) } });
  await prisma.trustedBrowser.create({ data: { userId: zee.id, sessionVersion: 0, label: 'Chrome on Windows', expiresAt: new Date(Date.now() + 86400000) } as Prisma.TrustedBrowserUncheckedCreateInput });
  await prisma.deviceToken.create({ data: { userId: zee.id, token: `erase-dev-dt-${Date.now()}` } });
  await prisma.webPushSubscription.create({ data: { userId: zee.id, endpointHash: `e${Date.now()}`.padEnd(64, '0'), endpoint: 'https://push.example/1', p256dh: 'k', auth: 'a' } });
  await prisma.calendarFeed.create({ data: { userId: zee.id, tokenHash: `f${Date.now()}`.padEnd(64, '0'), tokenEnc: 'sealed' } });
  await prisma.bookmark.create({ data: { userId: zee.id, taskId: task.id, target: `task:${task.id}`, note: 'mine' } });
  await prisma.taskStar.create({ data: { userId: zee.id, taskId: task.id } });
  await prisma.learningPerson.create({ data: { userId: zee.id, goalMinutes: 15 } });
  await prisma.learningDay.create({ data: { userId: zee.id, day: '2026-12-20', seconds: 600, goalMinutes: 15 } });
  await prisma.learningCourseDay.create({ data: { userId: zee.id, courseId: 'c1', day: '2026-12-20', seconds: 600 } });
  await prisma.learningMilestone.create({ data: { userId: zee.id, scope: 'c1', step: 25, state: 'SENT' } });
  await prisma.projectStar.create({ data: { userId: zee.id, projectId: task.projectId } });
  await prisma.roomPin.create({ data: { userId: zee.id, pinHash: 'h' } });
  await prisma.microsoftConnection.create({ data: { userId: zee.id, tenantId: 't', microsoftUserId: 'm', email: OLD.email, displayName: FULL_NAME } });
  await prisma.micoAiChat.create({ data: { userId: zee.id, title: 'My chat' } as Prisma.MicoAiChatUncheckedCreateInput });
  await prisma.notification.create({ data: { userId: zee.id, type: 'TASK_COMMENT', title: 'For them' } });

  // Copies of their details the app wrote elsewhere.
  await prisma.notification.create({ data: { userId: mate.id, type: 'TASK_ASSIGNED', title: `${FULL_NAME} assigned you a task`, body: `From ${FULL_NAME}` } });
  await prisma.auditLog.create({ data: { module: 'users', action: 'user.update', entityId: zee.id, userId: admin.id, oldValue: { jobTitle: 'Surveyor' }, newValue: { jobTitle: OLD.jobTitle, email: OLD.email, username: OLD.username, smsPhone: OLD.smsPhone, phone: OLD.phone, organisation: OLD.organisation, firstName: OLD.firstName, lastName: OLD.lastName } } });
  await prisma.auditLog.create({ data: { module: 'erase-dev', action: 'task.assign', userId: admin.id, newValue: { assignee: FULL_NAME, to: OLD.email } } });
  await prisma.activity.create({ data: { userId: zee.id, taskId: task.id, action: 'assigned', meta: { name: FULL_NAME } } });
  await prisma.emailLog.create({ data: { toAddress: OLD.email, template: 'erase-dev', subject: 'Task assigned', status: 'SENT' } });
  await prisma.smsMessage.create({ data: { dedupeKey: 'erase-dev:1', userId: zee.id, kind: 'TEST', phone: OLD.smsPhone, text: 'Super Urgent: Contoso', status: 'SENT', nextAttemptAt: new Date() } });
  await prisma.trainingCertificate.create({ data: { code: `ERASEDEV${Date.now() % 100000}`, userId: zee.id, courseId: 'c', learnerName: FULL_NAME, courseTitle: 'Safety' } as Prisma.TrainingCertificateUncheckedCreateInput });
  await prisma.meetingMinutesSend.create({ data: { meetingId: meeting.id, sentById: admin.id, toAddresses: [{ email: OLD.email, name: FULL_NAME, userId: zee.id }], ccAddresses: [], results: [{ email: OLD.email, ok: true }] } });
  // Decisions list (27 Dec 2026): named on a decision as a guest of that meeting, by their own email.
  const decision = await prisma.meetingNote.create({ data: { meetingId: meeting.id, authorId: admin.id, type: 'DECISION', body: 'Survey again' } });
  await prisma.meetingNoteDecider.create({ data: { noteId: decision.id, attendeeId: 'gone', guestName: FULL_NAME, guestEmail: OLD.email } });
  // Named before their email was filled in on the meeting.
  const guest = await prisma.meetingAttendee.create({ data: { meetingId: meeting.id, externalEmail: OLD.email, externalName: FULL_NAME } });
  await prisma.meetingNoteDecider.create({ data: { noteId: decision.id, attendeeId: guest.id, guestName: FULL_NAME } });
  await prisma.meetingReminderSend.create({ data: { meetingId: meeting.id, userId: zee.id, email: OLD.email, recipientKey: `user:${zee.id}`, channel: 'EMAIL', offsetMinutes: 15, startAt: meeting.startAt } as unknown as Prisma.MeetingReminderSendUncheckedCreateInput });
  return { admin, mate, zee, task, comment, meeting };
}

beforeAll(async () => prisma.$connect());
beforeEach(clean);
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

describe('Remove personal data (anonymise a former member of staff)', () => {
  it('leaves no old personal value in any column, and keeps their work as "Former user NNNN"', async () => {
    const w = await seed();
    const renamed: string[] = [];
    const remover = createPersonalDataRemover({ prisma, onRenamed: async (id) => void renamed.push(id) });
    // The search sees the seeded copies before the removal.
    expect(await whereFound(OLD.email)).toEqual(expect.arrayContaining(['users.email', 'audit_logs.newValue', 'email_log.toAddress', 'meeting_minutes_sends.results', 'meeting_reminder_sends.email']));
    expect(await whereFound(FULL_NAME)).toEqual(expect.arrayContaining(['notifications.title', 'task_activity.meta', 'training_certificates.learnerName']));
    expect(await whereFound(OLD.smsPhone)).toEqual(expect.arrayContaining(['users.smsPhone', 'sms_messages.phone']));

    const r = await remover.remove(w.zee.id, ` ${OLD.email.toUpperCase()} `);

    expect(r.formerName).toMatch(/^Former user \d{4,}$/);
    expect(r.oldAvatarUrl).toBe(OLD.avatarUrl);
    for (const value of [OLD.email, OLD.username, FULL_NAME, OLD.firstName, OLD.lastName, OLD.jobTitle, OLD.smsPhone, OLD.phone, OLD.organisation, OLD.avatarUrl, 'zephyrine-photo']) {
      expect({ value, found: await whereFound(value) }).toEqual({ value, found: [] });
    }

    const after = await prisma.user.findUniqueOrThrow({ where: { id: w.zee.id } });
    expect(`${after.firstName} ${after.lastName}`).toBe(r.formerName);
    expect(after).toMatchObject({ status: 'INACTIVE', avatarUrl: null, jobTitle: null, smsPhone: null, smsUrgent: false, phone: null, organisation: null });
    // Birthdays: the date and the greeting record go; the share switch is back to its default.
    expect(after).toMatchObject({ birthMonth: null, birthDay: null, birthYear: null, birthdayShared: true });
    expect(await prisma.birthdayGreeting.count({ where: { userId: w.zee.id } })).toBe(0);
    expect(await prisma.birthdayNotice.count({ where: { OR: [{ userId: w.zee.id }, { recipientId: w.zee.id }] } })).toBe(0);
    expect(await prisma.birthdayAsk.count({ where: { userId: w.zee.id } })).toBe(0);
    expect(await prisma.profileSetup.count({ where: { userId: w.zee.id } })).toBe(0);
    expect(after.email).toMatch(/^former-user-\d{4,}@removed\.invalid$/);
    expect(after.passwordHash).not.toBe(w.zee.passwordHash);
    expect(after.tokenVersion).toBeGreaterThan(w.zee.tokenVersion);

    // Their work stays, now under the new name.
    expect(await prisma.task.count({ where: { id: w.task.id, createdById: w.zee.id } })).toBe(1);
    expect(await prisma.comment.count({ where: { id: w.comment.id, userId: w.zee.id } })).toBe(1);
    expect(await prisma.meeting.count({ where: { id: w.meeting.id, organizerId: w.zee.id } })).toBe(1);
    expect(await prisma.smsMessage.count({ where: { dedupeKey: 'erase-dev:1' } })).toBe(1);
    expect(await prisma.emailLog.count({ where: { template: 'erase-dev' } })).toBe(1);

    // Sign-ins, devices and private things are gone.
    const id = w.zee.id;
    expect(await prisma.refreshToken.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.loginOtp.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.signInChallenge.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.trustedBrowser.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.deviceToken.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.webPushSubscription.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.calendarFeed.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.bookmark.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.taskStar.count({ where: { userId: id } })).toBe(0);
    for (const t of [prisma.learningPerson, prisma.learningDay, prisma.learningCourseDay, prisma.learningMilestone] as unknown as { count(a: object): Promise<number> }[]) expect(await t.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.projectStar.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.roomPin.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.microsoftConnection.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.micoAiChat.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: id } })).toBe(0);
    // Search finds their tasks under the new name.
    expect(renamed).toEqual([id]);
  });

  it('refuses a person who is still active, and a confirmation that is not their current email', async () => {
    const w = await seed();
    const remover = createPersonalDataRemover({ prisma });
    await expect(remover.remove(w.mate.id, `mate${DOMAIN}`)).rejects.toMatchObject({ status: 409, code: 'NOT_DEACTIVATED' });
    await expect(remover.remove(w.zee.id, 'someone@else.test')).rejects.toMatchObject({ status: 400 });
    await expect(remover.remove('no-such-person', 'x@y.test')).rejects.toMatchObject({ status: 404 });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.zee.id } })).email).toBe(OLD.email);
  });

  it('cannot be done twice (it is already removed)', async () => {
    const w = await seed();
    const remover = createPersonalDataRemover({ prisma });
    const r = await remover.remove(w.zee.id, OLD.email);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: w.zee.id } });
    await expect(remover.remove(w.zee.id, after.email)).rejects.toMatchObject({ status: 409, code: 'ALREADY_REMOVED' });
    expect(r.formerName).toBe(`${after.firstName} ${after.lastName}`);
  });
});
