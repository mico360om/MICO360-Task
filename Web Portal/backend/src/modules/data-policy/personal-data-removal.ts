import { randomBytes, randomInt } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { ConflictError, HttpError, NotFoundError } from '../../lib/http-errors';
import { hashPassword as defaultHashPassword } from '../../lib/password';

/**
 * Data policy (docs/DATA-POLICY.md, owner 12 Dec 2026): "Remove personal data…" for a former member of staff.
 * An administrator, from Edit user, for an account that is already deactivated (INACTIVE). Irreversible.
 *
 *  - Their name becomes "Former user NNNN"; email, username, photo, job title, SMS number, phone, organisation and
 *    password are replaced with placeholders.
 *  - Their sign-ins, devices, push subscriptions, trusted browsers, emailed codes, calendar link, bookmarks, stars, room
 *    PIN, Microsoft Teams connection, MICO AI chats and their own notifications are deleted.
 *  - Copies of their details the app wrote elsewhere (the audit log, task activity, other people's notifications,
 *    the email log, minutes "Sent" logs, meeting reminder sends, training certificates, SMS records) are rewritten
 *    to the placeholders; the rows themselves stay.
 *  - Their tasks, comments, files and meeting records stay as they are, now shown as "Former user NNNN".
 *  - The cached PDFs of the management reports they prepared or approved (their name is on the cover) are deleted;
 *    a PDF is made again, without it, when someone next asks.
 * Text people typed themselves (a comment that names them, a task description) is not rewritten.
 */
export const FORMER_FIRST_NAME = 'Former user';
export const REMOVED_EMAIL_DOMAIN = 'removed.invalid';
/** The SMS log masks numbers; a removed one shows as dots. */
const REMOVED_PHONE = 'removed';

export const REMOVAL_WORDS = {
  notDeactivated: 'Deactivate this person first. Personal data can only be removed from a deactivated account.',
  emailMismatch: 'Type the person’s current email address exactly to confirm.',
  alreadyRemoved: 'This person’s personal data has already been removed.',
} as const;

export interface PersonalDataRemoverDeps {
  prisma: PrismaClient;
  /** Their tasks are indexed again for search (their name is in the index). */
  onRenamed?: (userId: string) => Promise<void>;
  /** Deletes one cached PDF of a management report from the private folder. */
  removeReportPdf?: (key: string) => Promise<void>;
  hashPassword?: (plain: string) => Promise<string>;
}

export interface PersonalDataRemoval {
  formerName: string;
  /** The photo they had (the caller deletes the file and its face copy). */
  oldAvatarUrl: string | null;
}

const likeOf = (value: string) => `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createPersonalDataRemover({ prisma, onRenamed, removeReportPdf, hashPassword = defaultHashPassword }: PersonalDataRemoverDeps) {
  /** A free "Former user NNNN" (4 digits, more if the 4-digit ones are taken). */
  async function freeNumber(): Promise<string> {
    for (let i = 0; i < 40; i++) {
      const n = String(i < 30 ? randomInt(1000, 10000) : randomInt(10000, 1000000));
      const taken = await prisma.user.count({ where: { OR: [{ email: `former-user-${n}@${REMOVED_EMAIL_DOMAIN}` }, { username: `former-user-${n}` }] } });
      if (!taken) return n;
    }
    return String(randomInt(1000000, 100000000));
  }

  /** Replaces `from` with `to` in one text or JSON column, in the rows holding it. */
  async function rewrite(table: string, column: string, from: string, to: string, extra: Prisma.Sql = Prisma.empty): Promise<void> {
    if (!from) return;
    await prisma.$executeRaw`UPDATE ${Prisma.raw(`\`${table}\``)} SET ${Prisma.raw(`\`${column}\``)} = REPLACE(${Prisma.raw(`\`${column}\``)}, ${from}, ${to}) WHERE ${Prisma.raw(`\`${column}\``)} LIKE ${likeOf(from)} ${extra}`;
  }

  async function remove(userId: string, confirmEmail: string): Promise<PersonalDataRemoval> {
    const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null } });
    if (!u) throw new NotFoundError('User not found.');
    if (u.firstName === FORMER_FIRST_NAME && u.email.endsWith(`@${REMOVED_EMAIL_DOMAIN}`)) throw new ConflictError(REMOVAL_WORDS.alreadyRemoved, 'ALREADY_REMOVED');
    if (u.status !== 'INACTIVE') throw new ConflictError(REMOVAL_WORDS.notDeactivated, 'NOT_DEACTIVATED');
    if (confirmEmail.trim().toLowerCase() !== u.email.trim().toLowerCase()) throw new HttpError(REMOVAL_WORDS.emailMismatch, 'EMAIL_MISMATCH', 400);

    const n = await freeNumber();
    const formerName = `${FORMER_FIRST_NAME} ${n}`;
    const email = `former-user-${n}@${REMOVED_EMAIL_DOMAIN}`;
    const username = `former-user-${n}`;
    const passwordHash = await hashPassword(randomBytes(32).toString('base64url'));
    const fullName = `${u.firstName} ${u.lastName}`.trim();

    const pdfKeys = await prisma.$transaction(async (tx) => {
      // Re-read inside: a reactivation meanwhile stops it.
      const now = await tx.user.updateMany({
        where: { id: userId, status: 'INACTIVE', email: u.email },
        data: {
          firstName: FORMER_FIRST_NAME,
          lastName: n,
          email,
          username,
          passwordHash,
          avatarUrl: null,
          jobTitle: null,
          smsPhone: null,
          smsUrgent: false,
          phone: null,
          organisation: null,
          preferredTimeZone: null,
          // Birthdays: the date goes; the share switch back to its default.
          birthMonth: null,
          birthDay: null,
          birthYear: null,
          birthdayShared: true,
          birthdayDeclined: false,
          notificationPrefs: Prisma.DbNull,
          dashboardLayout: Prisma.DbNull,
          mustChangePassword: false,
          temporaryPasswordSetAt: null,
          temporaryPasswordExpiresAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
        },
      });
      if (now.count !== 1) throw new ConflictError(REMOVAL_WORDS.notDeactivated, 'NOT_DEACTIVATED');
      const mine = { userId };
      await tx.refreshToken.deleteMany({ where: mine });
      await tx.loginOtp.deleteMany({ where: mine });
      await tx.signInChallenge.deleteMany({ where: mine });
      await tx.trustedBrowser.deleteMany({ where: mine });
      await tx.endedSession.deleteMany({ where: mine });
      await tx.deviceToken.deleteMany({ where: mine });
      await tx.webPushSubscription.deleteMany({ where: mine });
      await tx.calendarFeed.deleteMany({ where: mine });
      await tx.bookmark.deleteMany({ where: mine });
      await tx.projectStar.deleteMany({ where: mine });
      await tx.taskStar.deleteMany({ where: mine });
      // Department Management: their Head roles go too (design §8).
      await tx.departmentHead.deleteMany({ where: mine });
      // Birthdays: the record of their greetings.
      await tx.birthdayGreeting.deleteMany({ where: mine });
      // …who was told about them, what they were told about others, and when they were asked for it.
      await tx.birthdayNotice.deleteMany({ where: { OR: [{ userId }, { recipientId: userId }] } });
      await tx.birthdayAsk.deleteMany({ where: mine });
      // Complete your profile: when the window was shown and the reminders.
      await tx.profileSetup.deleteMany({ where: mine });
      // Learning goals: their choices, minutes and milestones (progress and certificates stay with the training record).
      await tx.learningPerson.deleteMany({ where: mine });
      await tx.learningDay.deleteMany({ where: mine });
      await tx.learningCourseDay.deleteMany({ where: mine });
      await tx.learningMilestone.deleteMany({ where: mine });
      // Course reminders: those they got go; those they sent stay without their name or words.
      await tx.trainingCourseReminder.deleteMany({ where: mine });
      await tx.trainingCourseReminder.updateMany({ where: { sentById: userId }, data: { sentById: null, note: null } });
      // Monthly reports: they stop being a submitter or reviewer and drop off every distribution list. Their past entries
      // stay, shown as "Removed person" (a report left with no active submitter is kept as it is).
      await tx.reportAssignmentPerson.deleteMany({ where: mine });
      await tx.reportDistribution.deleteMany({ where: mine });
      // Off every CC list too, also where their address was typed in as an outside person's.
      await tx.reportCc.deleteMany({ where: { OR: [{ userId }, { email: u.email }] } });
      await tx.reportCc.updateMany({ where: { addedById: userId }, data: { addedById: null } });
      // The record of each sending keeps how many it went to, not who they were.
      await tx.managementReportRecipient.updateMany({ where: { OR: [{ userId }, { email: u.email }] }, data: { userId: null, name: formerName, email } });
      // Their name is on the cover of the PDFs of the reports they prepared or approved: no cached one stays.
      const covers = { pdfKey: { not: null }, OR: [{ builtById: userId }, { approvedById: userId }] };
      const pdfs = await tx.managementReport.findMany({ where: covers, select: { pdfKey: true } });
      await tx.managementReport.updateMany({ where: covers, data: { pdfKey: null } });
      await tx.managementReport.updateMany({ where: { approvedById: userId }, data: { approvedById: null } });
      await tx.reportTemplate.updateMany({ where: { draftById: userId }, data: { draftById: null } });
      await tx.monthlyReport.updateMany({ where: { lockedById: userId }, data: { lockedById: null, lockedUntil: null } });
      await tx.monthlyReport.updateMany({ where: { submittedById: userId }, data: { submittedById: null } });
      await tx.monthlyReport.updateMany({ where: { approvedById: userId }, data: { approvedById: null } });
      await tx.monthlyReportEvent.updateMany({ where: { actorId: userId }, data: { actorId: null } });
      await tx.monthlyReportFile.updateMany({ where: { uploadedById: userId }, data: { uploadedById: null } });
      await tx.managementReport.updateMany({ where: { builtById: userId }, data: { builtById: null } });
      await tx.managementReportSend.updateMany({ where: { sentById: userId }, data: { sentById: null } });
      await tx.reportScopeSettings.updateMany({ where: { autoById: userId }, data: { autoById: null } });
      // Nobody is charged for automatic AI summaries any more (the switch goes off: automatic builds are plain until an administrator switches it on again).
      await tx.reportScopeSettings.updateMany({ where: { autoAiById: userId }, data: { autoAiById: null, autoAi: false } });
      await tx.roomPin.deleteMany({ where: mine });
      await tx.microsoftConnection.deleteMany({ where: mine });
      await tx.micoAiChat.deleteMany({ where: mine });
      await tx.aiFeedback.deleteMany({ where: mine }); // their ratings of AI answers
      await tx.notification.deleteMany({ where: mine });
      await tx.clientNotice.deleteMany({ where: mine });
      // Copies with their own column for the person.
      await tx.smsMessage.updateMany({ where: { OR: [{ userId }, ...(u.smsPhone ? [{ phone: u.smsPhone }] : [])] }, data: { phone: REMOVED_PHONE } });
      await tx.trainingCertificate.updateMany({ where: { userId }, data: { learnerName: formerName } });
      if (fullName) await tx.trainingCertificate.updateMany({ where: { issuerName: fullName }, data: { issuerName: formerName } });
      await tx.meetingReminderSend.updateMany({ where: { userId, email: { not: null } }, data: { email } });
      // First, while the guest rows still have the address: a decision may name one from before it was filled in.
      const asGuest = (await tx.meetingAttendee.findMany({ where: { externalEmail: u.email }, select: { id: true } })).map((a) => a.id);
      await tx.meetingAttendee.updateMany({ where: { externalEmail: u.email }, data: { externalEmail: email, externalName: formerName } });
      await tx.meetingNoteDecider.updateMany({ where: { OR: [{ guestEmail: u.email }, ...(asGuest.length ? [{ attendeeId: { in: asGuest } }] : [])] }, data: { guestEmail: email, guestName: formerName } });
      await tx.emailLog.updateMany({ where: { toAddress: u.email }, data: { toAddress: email } });
      await tx.clientShare.updateMany({ where: { email: u.email }, data: { email } });
      return pdfs.map((p) => p.pdfKey!);
    });
    for (const key of pdfKeys) await removeReportPdf?.(key);

    // Copies inside text and JSON (outside the transaction: these scan whole tables). First the rows about them,
    // where any of their values can be rewritten exactly as a JSON string; then everywhere, their email, full name
    // and numbers (distinctive enough never to match anyone else's words).
    const aboutThem = Prisma.sql`AND entityId = ${userId}`;
    const exact: [string | null, string][] = [
      [u.email, email],
      [u.username, username],
      [u.firstName, FORMER_FIRST_NAME],
      [u.lastName, n],
      [u.jobTitle, ''],
      [u.smsPhone, REMOVED_PHONE],
      [u.phone, REMOVED_PHONE],
      [u.organisation, ''],
      [u.avatarUrl, ''],
    ];
    for (const column of ['oldValue', 'newValue']) {
      for (const [from, to] of exact) if (from) await rewrite('audit_logs', column, JSON.stringify(from), JSON.stringify(to), aboutThem);
    }
    const anywhere: [string | null, string][] = [
      [u.email, email],
      [u.email.toLowerCase() !== u.email ? u.email.toLowerCase() : null, email],
      [fullName.length >= 5 ? fullName : null, formerName],
      [u.smsPhone, REMOVED_PHONE],
      [u.phone, REMOVED_PHONE],
    ];
    const places: [string, string][] = [
      ['audit_logs', 'oldValue'],
      ['audit_logs', 'newValue'],
      ['task_activity', 'meta'],
      ['notifications', 'title'],
      ['notifications', 'body'],
      ['meeting_minutes_sends', 'toAddresses'],
      ['meeting_minutes_sends', 'ccAddresses'],
      ['meeting_minutes_sends', 'results'],
    ];
    for (const [table, column] of places) for (const [from, to] of anywhere) if (from) await rewrite(table, column, from, to);

    await onRenamed?.(userId);
    return { formerName, oldAvatarUrl: u.avatarUrl };
  }

  return { remove };
}

export type PersonalDataRemover = ReturnType<typeof createPersonalDataRemover>;
