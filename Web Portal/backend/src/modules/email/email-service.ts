import { birthdayGreetingEmail } from '../birthdays/birthday-email';
import type { Transport, EmailAttachment, EmailAddress } from './mailer';
import { EmailDeliveryError, EmailNotConfiguredError } from './delivery-error';
import { classifyFailure, encodeStoredEmail, retryAt, type FailureVerdict } from './email-retry';
import type { Lang } from '../../lib/i18n-core';
import {
  meetingInviteEmail,
  meetingReminderEmail,
  meetingCancelledEmail,
  meetingMinutesEmail,
  type MeetingEmailParams,
  otpCodeEmail,
  taskAssignedEmail,
  passwordResetEmail,
  welcomeEmail,
  accountActivationEmail,
  invitationEmail,
  approvalEmail,
  rejectionEmail,
  reminderEmail,
  taskReminderEmail,
  smsNotDeliveredEmail,
  courseReminderEmail,
  workflowNotificationEmail,
  reportReadyEmail,
  alertEmail,
  mentionEmail,
  passwordChangedEmail,
  accountLockedEmail,
  genericNotificationEmail,
  clientInvitationEmail,
  clientCodeEmail,
  clientReplyEmail,
  clientNoticeEmail,
  signInCodeEmail,
  trustedBrowserEmail,
  emailChangedEmail,
  type EmailChangedParams,
  type PasswordResetEmailOptions,
  type SignInCodeOptions,
  type TrustedBrowserParams,
  type ClientInvitationParams,
  type ClientCodeParams,
  type ClientReplyParams,
  type ClientNoticeParams,
  type EmailContent,
  type TemplateOptions,
  type LoginCodeOptions,
  type WelcomeEmailParams,
} from './email-templates';

/** One row per send attempt in email_log. */
export interface EmailLogEntry {
  toAddress: string;
  template: string;
  subject: string;
  /** QUEUED: a temporary failure waiting to be tried again ("Waiting to retry"). */
  status: 'SENT' | 'FAILED' | 'QUEUED';
  providerMessageId?: string;
  error?: string;
  /** Tries so far (1 when absent). */
  attempts?: number;
  /** QUEUED: when the retry sweep tries it again. */
  nextAttemptAt?: Date;
  /** The rendered email (email-retry encodeStoredEmail), for a retry or Send again; never with a secret link or code. */
  payload?: string;
}

export interface EmailLogStore {
  record(entry: EmailLogEntry): Promise<void>;
  /** It keeps rendered copies (payload): temporary failures are queued and tried again, failed ones can be sent again. */
  keepsContent?: boolean;
}

export interface EmailLogger {
  info(msg: string, ctx?: Record<string, unknown>): void;
  warn(msg: string, ctx?: Record<string, unknown>): void;
}

export interface EmailServiceDeps {
  transport: Transport;
  /** Optional check to skip addresses that hard-bounced / marked spam (T20.5). */
  isSuppressed?: (email: string) => Promise<boolean>;
  /** Where every send attempt is recorded (SENT / FAILED). */
  log?: EmailLogStore;
  logger?: EmailLogger;
  now?: () => Date;
  /**
   * Arabic version (Dec 2026): the language of the person an address belongs to (English for an address that isn't
   * anyone's). Every email is written in its RECIPIENT's language unless the caller names one (opts.locale).
   * Absent: English.
   */
  langOf?: (email: string) => Promise<Lang>;
}

/** The To and Cc lines of one email to several people. */
export interface MailLines {
  to: EmailAddress[];
  cc: EmailAddress[];
}

/** How a send went: it went, or the address is blocked (suppressed) and it was skipped. */
export type DeliveryResult = 'sent' | 'suppressed';
/** Send reminder (20 Dec 2026): also 'queued' — it failed for a temporary reason and the retry sweep tries again. */
export type DeliveryOutcome = DeliveryResult | 'queued';

interface DeliverOptions {
  attachments?: EmailAttachment[];
  /** Sign-in and recovery mail: never silently dropped because of an old bounce. */
  essential?: boolean;
  /** It carries a secret link or code: the provider must not click-track it (see SendEmailInput). */
  secretLinks?: boolean;
  /** Companies: the sender name it goes out with (a company's); omitted = MAIL_FROM's. */
  fromName?: string;
  /**
   * False: a failure is never queued nor its copy kept (the daily and weekly emails keep their own retry and log).
   * Emails with secretLinks are never kept either.
   */
  retry?: boolean;
}

/** Companies: the sender name in a send's options, when one is given (else nothing, as before). */
const sender = (opts?: { fromName?: string }): { fromName?: string } => (opts?.fromName ? { fromName: opts.fromName } : {});

/**
 * High-level email sender. Every method renders a branded template and sends HTML + text.
 * A send that doesn't reach the provider throws — `EmailNotConfiguredError` when no provider is
 * configured, `EmailDeliveryError` when the provider rejects it or can't be reached — so callers
 * can report real outcomes instead of "sent". Suppressed addresses are skipped without an error.
 * Exception (12 Dec 2026): with a log that keeps copies, a one-person email that fails for a temporary reason
 * (network, timeout, Mailjet 429/5xx) is queued and tried again by the retry sweep (email-retry.ts) instead of
 * throwing — except emails with a secret link or code, the daily/weekly emails and the minutes, which fail as before.
 */
export function createEmailService({ transport, isSuppressed, log, logger, now = () => new Date(), langOf }: EmailServiceDeps) {
  const isConfigured = () => transport.configured !== false;

  /** The recipient's language (English when it can't be told). */
  async function langOfAddress(email: string): Promise<Lang> {
    if (!langOf) return 'en';
    try {
      return (await langOf(email)) === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  }

  /** The options with the recipient's language: the caller's own locale wins; without a lookup, as given. */
  async function forReader<O extends TemplateOptions>(email: string, opts: O | undefined): Promise<O | undefined> {
    if (opts?.locale || !langOf) return opts;
    const locale = await langOfAddress(email);
    return locale === 'en' ? opts : ({ ...(opts ?? {}), locale } as O);
  }

  /**
   * One email to several people, each in their language: with everyone's the same, one email as before; else one
   * email per language (its own To and Cc lines, the Cc moving up when a language has no To). A language's email
   * that fails while another's went is reported in `failed` (its addresses), not thrown; all failing throws.
   */
  async function deliverToManyByLang(
    template: string,
    lines: MailLines,
    render: (opts: TemplateOptions | undefined) => EmailContent,
    opts: TemplateOptions | undefined,
    deliverOpts: DeliverOptions,
  ): Promise<{ suppressed: string[]; failed?: string[] }> {
    if (opts?.locale || !langOf) return deliverToMany(template, lines, render(opts), deliverOpts);
    const langs = new Map<string, Lang>();
    for (const a of [...lines.to, ...lines.cc]) langs.set(a.email.toLowerCase(), await langOfAddress(a.email));
    const used = [...new Set(langs.values())];
    if (used.length <= 1) {
      const only = used[0] ?? 'en';
      return deliverToMany(template, lines, render(only === 'en' ? opts : { ...(opts ?? {}), locale: only }), deliverOpts);
    }
    const suppressed: string[] = [];
    const failed: string[] = [];
    let firstError: unknown = null;
    let anySent = false;
    for (const lang of used) {
      const of = (list: EmailAddress[]) => list.filter((a) => langs.get(a.email.toLowerCase()) === lang);
      const part: MailLines = { to: of(lines.to), cc: of(lines.cc) };
      const content = render(lang === 'en' ? opts : { ...(opts ?? {}), locale: lang });
      try {
        const r = await deliverToMany(template, part, content, deliverOpts);
        suppressed.push(...r.suppressed);
        anySent = true;
      } catch (err) {
        firstError ??= err;
        failed.push(...[...part.to, ...part.cc].map((a) => a.email));
      }
    }
    if (!anySent && firstError) throw firstError;
    return failed.length ? { suppressed, failed } : { suppressed };
  }

  async function record(entry: EmailLogEntry): Promise<void> {
    try {
      await log?.record(entry);
    } catch (err) {
      logger?.warn('could not write the email log', { err });
    }
  }

  /**
   * A failed one-person send. A temporary failure of an email that may be kept is queued: true, the caller sees no
   * error and the retry sweep sends it later ('sent' means handed over for delivery). Otherwise it is recorded FAILED
   * with its plain reason (with its copy, so an administrator can Send again, unless it carries a secret) and false is
   * returned: the caller throws as before. A queued row that can't be written counts as failed, so no email is lost
   * silently.
   */
  async function queueOrRecord(base: { toAddress: string; template: string; subject: string }, verdict: FailureVerdict, content: EmailContent, opts: DeliverOptions): Promise<boolean> {
    const keep = Boolean(log?.keepsContent) && !opts.secretLinks && opts.retry !== false;
    const payload = keep
      ? encodeStoredEmail({ subject: content.subject, html: content.html, text: content.text, attachments: opts.attachments, fromName: opts.fromName, essential: opts.essential })
      : undefined;
    if (keep && verdict.kind === 'temporary') {
      try {
        await log!.record({ ...base, status: 'QUEUED', attempts: 1, nextAttemptAt: retryAt(1, now())!, error: verdict.reason, payload });
        logger?.info('email queued to be tried again', { template: base.template, to: base.toAddress, reason: verdict.reason });
        return true;
      } catch (err) {
        logger?.warn('could not queue the email to be tried again', { err });
      }
    }
    await record({ ...base, status: 'FAILED', error: verdict.reason, ...(payload ? { payload } : {}) });
    return false;
  }

  /** Sends one email: 'sent', or 'suppressed' when the address is blocked (and the email was skipped). */
  async function deliverResult(template: string, email: string, content: EmailContent, opts: DeliverOptions = {}): Promise<DeliveryResult> {
    const r = await deliverOutcome(template, email, content, opts);
    return r === 'queued' ? 'sent' : r;
  }

  /** As deliverResult, saying 'queued' when a temporary failure was queued for the retry sweep. */
  async function deliverOutcome(template: string, email: string, content: EmailContent, opts: DeliverOptions = {}): Promise<DeliveryOutcome> {
    const base = { toAddress: email, template, subject: content.subject };
    if (!isConfigured()) {
      await record({ ...base, status: 'FAILED', error: 'Email sending is not configured.' });
      throw new EmailNotConfiguredError(email);
    }
    if (isSuppressed && (await isSuppressed(email))) {
      if (!opts.essential) {
        logger?.info('email skipped: address is suppressed', { template, to: email });
        return 'suppressed';
      }
      logger?.warn('sending a sign-in email to a suppressed address', { template, to: email });
    }

    let result;
    try {
      result = await transport.send({
        to: email,
        subject: content.subject,
        html: content.html,
        text: content.text,
        ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
        ...(opts.secretLinks ? { secretLinks: true } : {}),
        ...sender(opts),
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger?.warn('email could not be sent', { template, to: email, error });
      if (await queueOrRecord(base, classifyFailure({ thrown: err }), content, opts)) return 'queued';
      if (err instanceof EmailDeliveryError) throw err;
      throw new EmailDeliveryError(email, undefined, `Email could not be delivered: ${error}`);
    }

    if (!result.ok) {
      const error = result.error ?? `HTTP ${result.status}`;
      logger?.warn('email rejected by the provider', { template, to: email, status: result.status, error });
      if (await queueOrRecord(base, classifyFailure({ status: result.status, error: result.error }), content, opts)) return 'queued';
      throw new EmailDeliveryError(email, result.status, `Email could not be delivered (HTTP ${result.status}).`);
    }
    await record({ ...base, status: 'SENT', ...(result.messageId ? { providerMessageId: result.messageId } : {}) });
    return 'sent';
  }

  async function deliver(template: string, email: string, content: EmailContent, opts: DeliverOptions = {}): Promise<void> {
    await deliverResult(template, email, content, opts);
  }

  /**
   * ONE email to several people, everyone seeing who got it (its To and Cc lines). A blocked address
   * is left out (and returned in `suppressed`); with every To address blocked the Cc line moves up to
   * To. Each address gets its own row in the email log. Throws, as one-person sends do, when it isn't
   * delivered — for every address on it.
   */
  async function deliverToMany(template: string, lines: MailLines, content: EmailContent, opts: DeliverOptions = {}): Promise<{ suppressed: string[] }> {
    const all = [...lines.to, ...lines.cc];
    const rows = (addresses: EmailAddress[], entry: Omit<EmailLogEntry, 'toAddress' | 'template' | 'subject'>, ids: Record<string, string> = {}) =>
      Promise.all(
        addresses.map((a) => {
          const id = ids[a.email.toLowerCase()] ?? entry.providerMessageId;
          return record({ toAddress: a.email, template, subject: content.subject, ...entry, ...(id ? { providerMessageId: id } : {}) });
        }),
      );
    if (!isConfigured()) {
      await rows(all, { status: 'FAILED', error: 'Email sending is not configured.' });
      throw new EmailNotConfiguredError(all[0]?.email ?? '');
    }
    const suppressed: string[] = [];
    const keep = async (addresses: EmailAddress[]) => {
      const kept: EmailAddress[] = [];
      for (const a of addresses) {
        if (isSuppressed && (await isSuppressed(a.email))) {
          logger?.info('email skipped: address is suppressed', { template, to: a.email });
          suppressed.push(a.email);
        } else kept.push(a);
      }
      return kept;
    };
    let to = await keep(lines.to);
    let cc = await keep(lines.cc);
    if (to.length === 0) [to, cc] = [cc, []];
    const first = to[0];
    if (!first) return { suppressed };
    const sent = [...to, ...cc];

    let result;
    try {
      result = await transport.send({
        to: first.email,
        toAll: to,
        cc,
        subject: content.subject,
        html: content.html,
        text: content.text,
        ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
        ...(opts.secretLinks ? { secretLinks: true } : {}),
        ...sender(opts),
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await rows(sent, { status: 'FAILED', error });
      logger?.warn('email could not be sent', { template, to: first.email, recipients: sent.length, error });
      if (err instanceof EmailDeliveryError) throw err;
      throw new EmailDeliveryError(first.email, undefined, `Email could not be delivered: ${error}`);
    }
    if (!result.ok) {
      const error = result.error ?? `HTTP ${result.status}`;
      await rows(sent, { status: 'FAILED', error });
      logger?.warn('email rejected by the provider', { template, to: first.email, recipients: sent.length, status: result.status, error });
      throw new EmailDeliveryError(first.email, result.status, `Email could not be delivered (HTTP ${result.status}).`);
    }
    await rows(sent, { status: 'SENT', ...(result.messageId ? { providerMessageId: result.messageId } : {}) }, result.messageIds);
    return { suppressed };
  }

  return {
    /** False when no mail provider is configured, so nothing can be sent. */
    isConfigured,
    /** True when emails to the address are blocked (it bounced or was marked as spam). */
    isBlocked: async (email: string): Promise<boolean> => (isSuppressed ? isSuppressed(email) : false),

    // Every send is written in the recipient's language (forReader: opts.locale, else langOf by address).

    // Auth & account
    // Secret links and codes are never click-tracked (secretLinks).
    sendLoginCode: async (email: string, code: string, opts?: LoginCodeOptions) =>
      deliver('otp', email, otpCodeEmail(code, await forReader(email, opts)), { ...sender(opts), essential: true, secretLinks: true }),
    sendPasswordReset: async (email: string, link: string, opts?: PasswordResetEmailOptions) =>
      deliver('password-reset', email, passwordResetEmail(link, await forReader(email, opts)), { ...sender(opts), essential: true, secretLinks: true }),
    /** Onboarding: the code that finishes a sign-in (confirming the email address). */
    sendSignInCode: async (email: string, code: string, opts: SignInCodeOptions) =>
      deliver('sign-in-code', email, signInCodeEmail(code, (await forReader(email, opts))!), { ...sender(opts), essential: true, secretLinks: true }),
    /** 1.24 two-step sign-in: "New trusted browser for your account" (sign-in mail: never dropped for an old bounce). */
    sendTrustedBrowser: async (email: string, params: TrustedBrowserParams, opts?: TemplateOptions) =>
      deliver('trusted-browser', email, trustedBrowserEmail(params, await forReader(email, opts)), { ...sender(opts), essential: true }),
    /** Onboarding: to the old address when an administrator changes it. */
    sendEmailChanged: async (email: string, params: EmailChangedParams, opts?: TemplateOptions) =>
      deliver('email-changed', email, emailChangedEmail(params, await forReader(email, opts)), { ...sender(opts), essential: true }),
    sendActivation: async (email: string, username: string, link: string, opts?: TemplateOptions) =>
      deliver('activation', email, accountActivationEmail(username, link, await forReader(email, opts)), { ...sender(opts), essential: true, secretLinks: true }),
    /**
     * An administrator's welcome email with its "Set your password" link: 'sent', or 'suppressed' when
     * the address is blocked (never sent to it). The email log records the subject, never the link.
     */
    sendWelcome: async (email: string, params: WelcomeEmailParams, opts?: TemplateOptions): Promise<DeliveryResult> =>
      deliverResult('welcome', email, welcomeEmail(params, await forReader(email, opts)), { ...sender(opts), secretLinks: true }),
    sendPasswordChanged: async (email: string, username: string, opts?: TemplateOptions) =>
      deliver('password-changed', email, passwordChangedEmail(username, await forReader(email, opts)), sender(opts)),
    sendAccountLocked: async (email: string, username: string, resetLink: string, opts?: TemplateOptions) =>
      deliver('account-locked', email, accountLockedEmail(username, resetLink, await forReader(email, opts)), sender(opts)),

    // Collaboration & workflow
    sendTaskAssigned: async (email: string, taskTitle: string, taskKey: string, opts?: TemplateOptions & { link?: string }) =>
      deliver('task-assigned', email, taskAssignedEmail(taskTitle, taskKey, await forReader(email, opts)), sender(opts)),
    sendMention: async (email: string, params: Parameters<typeof mentionEmail>[0], opts?: TemplateOptions) =>
      deliver('mention', email, mentionEmail(params, await forReader(email, opts)), sender(opts)),
    sendInvitation: async (email: string, params: Parameters<typeof invitationEmail>[0], opts?: TemplateOptions) =>
      deliver('invitation', email, invitationEmail(params, await forReader(email, opts)), sender(opts)),
    sendApproval: async (email: string, params: Parameters<typeof approvalEmail>[0], opts?: TemplateOptions) =>
      deliver('approval', email, approvalEmail(params, await forReader(email, opts)), sender(opts)),
    sendRejection: async (email: string, params: Parameters<typeof rejectionEmail>[0], opts?: TemplateOptions) =>
      deliver('rejection', email, rejectionEmail(params, await forReader(email, opts)), sender(opts)),
    sendReminder: async (email: string, params: Parameters<typeof reminderEmail>[0], opts?: TemplateOptions) =>
      deliver('reminder', email, reminderEmail(params, await forReader(email, opts)), sender(opts)),
    /**
     * Send reminder (20 Dec 2026): 'sent', 'queued' (a temporary failure: the retry sweep tries again) or 'suppressed'
     * (the address is blocked after a bounce); throws when it can't go at all. Goes whatever the person's own email
     * switches say (owner): the sender chose to remind them.
     */
    /** Learning Hub tracking: a reminder to finish courses, sent by hand. */
    sendCourseReminder: async (email: string, params: Parameters<typeof courseReminderEmail>[0], opts?: TemplateOptions): Promise<DeliveryOutcome> =>
      deliverOutcome('course-reminder', email, courseReminderEmail(params, await forReader(email, opts)), sender(opts)),
    sendTaskReminder: async (email: string, params: Parameters<typeof taskReminderEmail>[0], opts?: TemplateOptions): Promise<DeliveryOutcome> =>
      deliverOutcome('task-reminder', email, taskReminderEmail(params, await forReader(email, opts)), sender(opts)),
    sendWorkflowNotification: async (email: string, params: Parameters<typeof workflowNotificationEmail>[0], opts?: TemplateOptions) =>
      deliver('workflow', email, workflowNotificationEmail(params, await forReader(email, opts)), sender(opts)),

    // Reports & alerts
    sendReport: async (email: string, params: Parameters<typeof reportReadyEmail>[0], opts?: TemplateOptions) =>
      deliver('report', email, reportReadyEmail(params, await forReader(email, opts)), sender(opts)),
    sendAlert: async (email: string, params: Parameters<typeof alertEmail>[0], opts?: TemplateOptions) =>
      deliver('alert', email, alertEmail(params, await forReader(email, opts)), sender(opts)),
    sendNotification: async (email: string, params: Parameters<typeof genericNotificationEmail>[0], opts?: TemplateOptions) =>
      deliver('notification', email, genericNotificationEmail(params, await forReader(email, opts)), sender(opts)),
    /** A Super Urgent SMS that didn't reach the person: the whole task by email (31 Dec 2026). */
    sendSmsNotDelivered: async (email: string, params: Parameters<typeof smsNotDeliveredEmail>[0], opts?: TemplateOptions) =>
      deliver('sms-not-delivered', email, smsNotDeliveredEmail(params, await forReader(email, opts)), sender(opts)),
    /** Birthdays (21 Dec 2026): the person's greeting, with their company's card when it is on; says what became of it. */
    sendBirthdayGreeting: async (email: string, params: Parameters<typeof birthdayGreetingEmail>[0], opts?: TemplateOptions): Promise<DeliveryOutcome> =>
      deliverOutcome('birthday-greeting', email, birthdayGreetingEmail(params, opts), sender(opts)),
    /**
     * An email already built elsewhere (the daily task emails), logged under its own template name.
     * 'suppressed': the address is blocked after a bounce or spam complaint, so nothing was sent.
     */
    sendPrepared: (template: string, email: string, content: EmailContent, opts?: { fromName?: string; attachments?: EmailAttachment[] }): Promise<DeliveryResult> =>
      deliverResult(template, email, content, { ...sender(opts), ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}), retry: false }),

    // Meetings — invitations, reminders, cancellations, minutes (with .ics / PDF attachments)
    sendMeetingInvite: async (email: string, params: MeetingEmailParams, ics: EmailAttachment, opts?: TemplateOptions) =>
      deliver('meeting-invite', email, meetingInviteEmail(params, await forReader(email, opts)), { ...sender(opts), attachments: [ics] }),
    // Meeting reminders keep their own retry (the next sweep, while the reminder is still due): never queued.
    sendMeetingReminder: async (email: string, params: MeetingEmailParams & { startsInLabel: string }, opts?: TemplateOptions) =>
      deliver('meeting-reminder', email, meetingReminderEmail(params, await forReader(email, opts)), { ...sender(opts), retry: false }),
    sendMeetingCancelled: async (email: string, params: MeetingEmailParams, ics: EmailAttachment, opts?: TemplateOptions) =>
      deliver('meeting-cancelled', email, meetingCancelledEmail(params, await forReader(email, opts)), { ...sender(opts), attachments: [ics] }),
    /**
     * The minutes: ONE email to its To and Cc lines (everyone sees who got it); `suppressed`: blocked addresses left
     * out. Arabic version: with readers of both languages, one email per language (each its own lines); `failed`:
     * addresses whose language's email failed while the other went.
     */
    sendMeetingMinutes: (lines: MailLines, params: MeetingEmailParams, pdf: EmailAttachment, opts?: TemplateOptions) =>
      deliverToManyByLang('meeting-minutes', lines, (o) => meetingMinutesEmail(params, o), opts, { ...sender(opts), attachments: [pdf] }),

    // Client view — a client following one project. The invitation is skipped for a blocked address
    // ('suppressed'); the code is sign-in mail, never dropped because of an old bounce.
    sendClientInvitation: async (email: string, params: ClientInvitationParams, opts?: TemplateOptions): Promise<DeliveryResult> =>
      deliverResult('client-invitation', email, clientInvitationEmail(params, await forReader(email, opts)), { ...sender(opts), secretLinks: true }),
    sendClientCode: async (email: string, params: ClientCodeParams, opts?: TemplateOptions) =>
      deliver('client-code', email, clientCodeEmail(params, await forReader(email, opts)), { ...sender(opts), essential: true, secretLinks: true }),
    // 1.23 Client portal: a team reply marked "Visible to client" on a client account's comment.
    sendClientReply: async (email: string, params: ClientReplyParams, opts?: TemplateOptions): Promise<DeliveryResult> =>
      deliverResult('client-reply', email, clientReplyEmail(params, await forReader(email, opts)), sender(opts)),
    // 1.23.7 Client portal notifications: a task ready for their sign-off, a new document shown to them.
    sendClientNotice: async (email: string, kind: 'client-sign-off' | 'client-document', params: ClientNoticeParams, opts?: TemplateOptions): Promise<DeliveryResult> =>
      deliverResult(kind, email, clientNoticeEmail(params, await forReader(email, opts)), sender(opts)),
  };
}

export type EmailService = ReturnType<typeof createEmailService>;
