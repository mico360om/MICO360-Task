import { renderEmail, type Block, type EmailIdentity, type Tone } from './email-layout';
import { resolveBrand, type Brand } from './brand';
import type { Locale } from './i18n';

export interface EmailContent {
  subject: string;
  html: string;
  /** Plain-text alternative (deliverability + accessibility). */
  text: string;
}

export interface TemplateOptions {
  brand?: Partial<Brand>;
  locale?: Locale;
  /** Companies: the sender's name the email goes out with (the address stays MAIL_FROM's); the content ignores it. */
  fromName?: string;
}

/** Compose subject + rendered HTML/text from a heading, preheader and content blocks. */
function build(
  subject: string,
  preheader: string,
  heading: string,
  blocks: Block[],
  opts: TemplateOptions = {},
  identity?: EmailIdentity,
  reason?: string,
): EmailContent {
  const { html, text } = renderEmail({ preheader, heading, blocks, brand: opts.brand, locale: opts.locale, identity, reason });
  return { subject, html, text };
}

const productName = (opts?: TemplateOptions) => resolveBrand(opts?.brand).productName;

/** A "copy/paste this link" fallback block for links behind a button. */
function linkFallback(url: string): Block {
  return { kind: 'text', text: `Or copy and paste this link into your browser: ${url}` };
}

// ─────────────────────────────────────────────────────────────────────────────
// Authentication & account
// ─────────────────────────────────────────────────────────────────────────────

export interface LoginCodeOptions extends TemplateOptions {
  /** How long the code lasts (the server's OTP_TTL_SECONDS, in whole minutes). Default 10. */
  expiresInMinutes?: number;
}

export function otpCodeEmail(code: string, opts?: LoginCodeOptions): EmailContent {
  const minutes = Math.max(1, Math.round(opts?.expiresInMinutes ?? 10));
  return build(
    `Your ${productName(opts)} login code`,
    `Your one-time login code is ${code}`,
    'Your login code',
    [
      { kind: 'text', text: `Use this one-time code to finish signing in. It expires in ${minutes} minute${minutes === 1 ? '' : 's'}.` },
      { kind: 'code', code, note: 'Never share this code with anyone.' },
      { kind: 'callout', text: 'If you didn’t try to sign in, you can safely ignore this email — your account is still secure.', tone: 'info' },
    ],
    opts,
  );
}

export interface PasswordResetEmailOptions extends TemplateOptions {
  /** Onboarding: an administrator sent it (User Management's "Send password reset"), not a "Forgot password?". */
  byAdministrator?: boolean;
  /** How long the link works, in minutes (an administrator's: 60). */
  expiresInMinutes?: number;
}

export function passwordResetEmail(link: string, opts?: PasswordResetEmailOptions): EmailContent {
  const minutes = Math.max(1, Math.round(opts?.expiresInMinutes ?? 60));
  const intro = opts?.byAdministrator
    ? [
        { kind: 'text', text: `Your administrator sent you this link to choose a new password. It works once and expires in ${minutes} minutes.` },
        { kind: 'text', text: 'Until you use it, your current password keeps working. Setting a new one signs you out on your other devices.' },
      ]
    : [{ kind: 'text', text: 'We received a request to reset your password. Click the button below to choose a new one. This link expires in 60 minutes.' }];
  return build(
    `Reset your ${productName(opts)} password`,
    'Reset your password to regain access to your account',
    'Reset your password',
    [
      ...(intro as Block[]),
      { kind: 'button', label: 'Reset password', href: link },
      linkFallback(link),
      { kind: 'callout', text: 'Didn’t request this? You can ignore this email and your password will stay the same.', tone: 'warning' },
    ],
    opts,
  );
}

export interface SignInCodeOptions extends TemplateOptions {
  /** What the code is for: VERIFY_EMAIL (confirm the address at sign-in), TWO_STEP (1.24: an administrator's second step). */
  kind: 'VERIFY_EMAIL' | 'TWO_STEP';
  expiresInMinutes: number;
}

/**
 * Onboarding: the code that finishes a sign-in by confirming the email address; 1.24, an administrator's
 * two-step sign-in code ("Your MICO360 Tasks sign-in code"). The code is in the body only, never the
 * subject (the email log keeps subjects).
 */
export function signInCodeEmail(code: string, opts: SignInCodeOptions): EmailContent {
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(opts.expiresInMinutes));
  if (opts.kind === 'TWO_STEP') {
    return build(
      `Your ${product} sign-in code`,
      'Enter this code to finish signing in',
      'Your sign-in code',
      [
        { kind: 'text', text: `Enter this code on the sign-in page to finish signing in to ${product}. It expires in ${minutes} minutes and works once.` },
        { kind: 'code', code, note: 'Never share this code with anyone.' },
        { kind: 'callout', text: 'If you didn’t just sign in, someone may know your password: change it now.', tone: 'warning' },
      ],
      opts,
    );
  }
  return build(
    `Confirm your email address for ${product}`,
    'Enter this code to confirm your email address and finish signing in',
    'Confirm your email address',
    [
      { kind: 'text', text: `Enter this code on the sign-in page to confirm this is your email address and finish signing in to ${product}. It expires in ${minutes} minutes and works once.` },
      { kind: 'code', code, note: 'Never share this code with anyone.' },
      { kind: 'callout', text: 'If you didn’t just sign in, someone may know your password: change it, or tell your administrator.', tone: 'warning' },
    ],
    opts,
  );
}

export interface TrustedBrowserParams {
  /** "Chrome on Windows". */
  browser: string;
  /** "14 Nov 10:12", in the company's time. */
  when: string;
}

/** 1.24 two-step sign-in: an administrator or (12 Dec 2026) a Manager ticked "Trust this browser for 30 days" (no code, no link). */
export function trustedBrowserEmail(params: TrustedBrowserParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  return build(
    `New trusted browser for your ${product} account`,
    'Security notice: a browser was trusted for your account',
    'New trusted browser',
    [
      { kind: 'text', text: `New trusted browser for your account: ${params.browser}, ${params.when}. It won’t be asked for a sign-in code for 30 days.` },
      { kind: 'callout', text: 'If this wasn’t you, change your password. That also ends every trusted browser.', tone: 'warning' },
    ],
    opts,
  );
}

export interface EmailChangedParams {
  /** Greeting name (their first name or username). */
  firstName: string;
  /** The new address, masked ("s•••@new.com"). */
  newEmailMasked: string;
}

/** Onboarding: to the OLD address when an administrator changes a person's email address. */
export function emailChangedEmail(params: EmailChangedParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  return build(
    `Your ${product} email address was changed`,
    'Security notice: the email address on your account was changed',
    'Your email address was changed',
    [
      { kind: 'text', text: `Hi ${params.firstName}, an administrator changed the email address on your ${product} account to ${params.newEmailMasked}. Emails from ${product} go there from now on, and the next time you sign in we’ll ask you to confirm it with a code.` },
      { kind: 'callout', text: 'If you didn’t expect this, contact your administrator.', tone: 'warning' },
    ],
    opts,
  );
}

export function accountActivationEmail(username: string, activationLink: string, opts?: TemplateOptions): EmailContent {
  return build(
    `Activate your ${productName(opts)} account`,
    `Welcome ${username} — activate your account to get started`,
    'Activate your account',
    [
      { kind: 'text', text: `Hi ${username}, welcome to ${productName(opts)}! Confirm your email address to activate your account and start collaborating.` },
      { kind: 'button', label: 'Activate account', href: activationLink },
      linkFallback(activationLink),
    ],
    opts,
  );
}

export interface WelcomeEmailParams {
  /** Greeting name; the username is used when it's blank. */
  firstName: string;
  username: string;
  /** The one-time "Set your password" link (the reset page, marked as a welcome). */
  setPasswordLink: string;
  /** How long the link works. */
  expiresInDays: number;
  /** The site's own download links; an app the site doesn't offer is left out. */
  androidAppUrl?: string | null;
  extensionUrl?: string | null;
  /** 1.23: a client account — the Client portal, where they follow the projects shared with them. */
  client?: boolean;
}

/** How to install the zipped extension (it isn't in the Chrome Web Store) — the website says the same. */
const EXTENSION_INSTALL_HINT =
  'To install the extension: unzip it, open chrome://extensions, turn on Developer mode, then choose Load unpacked and pick the unzipped folder.';

/**
 * An administrator welcomes a person: their username, the site, and a one-time link to set their own
 * password. Never a password: whatever password they may have been given keeps working until the
 * link is used.
 */
export function welcomeEmail(params: WelcomeEmailParams, opts?: TemplateOptions): EmailContent {
  const brand = resolveBrand(opts?.brand);
  const product = brand.productName;
  const name = params.firstName.trim() || params.username;
  const days = Math.max(1, Math.round(params.expiresInDays));
  const apps = [
    ...(params.androidAppUrl ? [{ label: 'Android app', href: params.androidAppUrl }] : []),
    ...(params.extensionUrl ? [{ label: 'Chrome extension', href: params.extensionUrl }] : []),
  ];
  const blocks: Block[] = [
    {
      kind: 'text',
      text: params.client
        ? `Hi ${name}, ${brand.companyName} has given you access to your projects in ${product}. Set your password, then sign in with your username or email address to open your Client portal.`
        : `Hi ${name}, your ${product} account is ready. Set your password, then sign in with your username or email address.`,
    },
    { kind: 'details', rows: [['Your username', params.username], ['Site', brand.appUrl]] },
    { kind: 'button', label: 'Set your password', href: params.setPasswordLink },
    // Setting the password ends every other sign-in (the reset page does that), so the email says so.
    { kind: 'text', text: `This link works once and expires in ${days} day${days === 1 ? '' : 's'}. Using it signs you out of ${product} on your other devices.` },
    { kind: 'text', text: 'If it has expired, choose “Forgot password?” on the sign-in page, or ask your administrator to send a new one.' },
    linkFallback(params.setPasswordLink),
  ];
  if (apps.length) {
    blocks.push({ kind: 'text', text: apps.length > 1 ? 'Get the apps:' : 'Get the app:' }, { kind: 'links', items: apps });
    if (params.extensionUrl) blocks.push({ kind: 'text', text: EXTENSION_INSTALL_HINT });
  }
  blocks.push({ kind: 'text', text: `Need help? Write to ${brand.supportEmail}.` });
  return build(`Welcome to ${product}: set your password`, `Your ${product} account is ready. Set your password to sign in.`, `Welcome to ${product}`, blocks, opts);
}

export function passwordChangedEmail(username: string, opts?: TemplateOptions): EmailContent {
  const brand = resolveBrand(opts?.brand);
  return build(
    `Your ${brand.productName} password was changed`,
    'Security notice: your password was updated',
    'Your password was changed',
    [
      { kind: 'text', text: `Hi ${username}, this is a confirmation that your ${brand.productName} password was just changed.` },
      { kind: 'callout', text: `If this wasn’t you, reset your password immediately and contact ${brand.supportEmail}.`, tone: 'danger' },
    ],
    opts,
  );
}

export function accountLockedEmail(username: string, resetLink: string, opts?: TemplateOptions): EmailContent {
  return build(
    `Your ${productName(opts)} account is locked`,
    'Your account was locked after too many sign-in attempts',
    'Account temporarily locked',
    [
      { kind: 'text', text: `Hi ${username}, your account was locked after several failed sign-in attempts to protect it.` },
      { kind: 'text', text: 'Reset your password to unlock your account and sign in again.' },
      { kind: 'button', label: 'Reset password & unlock', href: resetLink },
      linkFallback(resetLink),
    ],
    opts,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Collaboration & workflow
// ─────────────────────────────────────────────────────────────────────────────

export function invitationEmail(
  params: { inviterName: string; orgName: string; role: string; acceptLink: string },
  opts?: TemplateOptions,
): EmailContent {
  return build(
    `${params.inviterName} invited you to ${params.orgName}`,
    `Join ${params.orgName} on ${productName(opts)}`,
    'You’ve been invited',
    [
      { kind: 'text', text: `${params.inviterName} has invited you to collaborate on ${params.orgName} in ${productName(opts)}.` },
      { kind: 'details', rows: [['Workspace', params.orgName], ['Invited by', params.inviterName], ['Your role', params.role]] },
      { kind: 'button', label: 'Accept invitation', href: params.acceptLink },
      linkFallback(params.acceptLink),
    ],
    opts,
  );
}

export function taskAssignedEmail(taskTitle: string, taskKey: string, opts?: TemplateOptions & { link?: string }): EmailContent {
  const brand = resolveBrand(opts?.brand);
  const link = opts?.link ?? brand.appUrl;
  return build(
    `You were assigned ${taskKey}`,
    `New task assigned to you: ${taskTitle}`,
    'New task assigned',
    [
      { kind: 'text', text: 'A task has been assigned to you. Here are the details:' },
      { kind: 'details', rows: [['Task', taskTitle], ['Reference', taskKey]] },
      { kind: 'button', label: 'View task', href: link },
    ],
    opts,
  );
}

export function mentionEmail(
  params: { mentionedBy: string; taskTitle: string; taskKey: string; snippet: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  return build(
    `${params.mentionedBy} mentioned you on ${params.taskKey}`,
    `${params.mentionedBy} mentioned you in a comment`,
    'You were mentioned',
    [
      { kind: 'text', text: `${params.mentionedBy} mentioned you on ${params.taskTitle} (${params.taskKey}):` },
      { kind: 'callout', text: params.snippet, tone: 'info' },
      { kind: 'button', label: 'Reply', href: params.link },
    ],
    opts,
  );
}

export function approvalEmail(
  params: { itemName: string; itemType: string; approverName: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  return build(
    `Approved: ${params.itemName}`,
    `${params.itemType} approved by ${params.approverName}`,
    `${params.itemType} approved`,
    [
      { kind: 'text', text: `Good news — your ${params.itemType.toLowerCase()} “${params.itemName}” was approved by ${params.approverName}.` },
      { kind: 'callout', text: 'Approved', tone: 'success' },
      { kind: 'button', label: 'View details', href: params.link },
    ],
    opts,
  );
}

export function rejectionEmail(
  params: { itemName: string; itemType: string; reason?: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const blocks: Block[] = [
    { kind: 'text', text: `Your ${params.itemType.toLowerCase()} “${params.itemName}” was not approved.` },
  ];
  if (params.reason) blocks.push({ kind: 'callout', text: `Reason: ${params.reason}`, tone: 'danger' });
  blocks.push({ kind: 'button', label: 'Review & resubmit', href: params.link });
  return build(`Update on ${params.itemName}`, `${params.itemType} was not approved`, `${params.itemType} not approved`, blocks, opts);
}

export function reminderEmail(
  params: { taskTitle: string; taskKey: string; dueDate: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  return build(
    `Reminder: ${params.taskKey} is due ${params.dueDate}`,
    `${params.taskTitle} is due soon`,
    'Task due soon',
    [
      { kind: 'text', text: 'This is a friendly reminder that a task assigned to you is due soon.' },
      { kind: 'details', rows: [['Task', params.taskTitle], ['Reference', params.taskKey], ['Due', params.dueDate]] },
      { kind: 'button', label: 'Open task', href: params.link },
    ],
    opts,
  );
}

/** Generic workflow-event notification (status change, comment, etc.). */
export function workflowNotificationEmail(
  params: { title: string; message: string; details?: Array<[string, string]>; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const blocks: Block[] = [{ kind: 'text', text: params.message }];
  if (params.details?.length) blocks.push({ kind: 'details', rows: params.details });
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: params.actionLabel, href: params.actionLink });
  return build(params.title, params.message, params.title, blocks, opts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Reports & alerts
// ─────────────────────────────────────────────────────────────────────────────

export function reportReadyEmail(
  params: { reportName: string; period: string; downloadLink: string; summary?: Array<[string, string]> },
  opts?: TemplateOptions,
): EmailContent {
  const blocks: Block[] = [
    { kind: 'text', text: `Your report “${params.reportName}” for ${params.period} is ready.` },
  ];
  if (params.summary?.length) blocks.push({ kind: 'details', rows: params.summary });
  blocks.push({ kind: 'button', label: 'Download report', href: params.downloadLink });
  return build(`Your report is ready: ${params.reportName}`, `${params.reportName} (${params.period}) is ready to download`, 'Your report is ready', blocks, opts);
}

export function alertEmail(
  params: { title: string; message: string; tone?: Tone; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const blocks: Block[] = [
    { kind: 'callout', text: params.message, tone: params.tone ?? 'warning' },
  ];
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: params.actionLabel, href: params.actionLink });
  return build(`Alert: ${params.title}`, params.message, params.title, blocks, opts);
}

/** Catch-all branded notification for any automated email not covered above. */
export function genericNotificationEmail(
  params: { heading: string; message: string; preheader?: string; items?: string[]; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const blocks: Block[] = [{ kind: 'text', text: params.message }];
  // Line items (e.g. the digest's tasks) render as a real list, one per line, in HTML and text.
  if (params.items?.length) blocks.push({ kind: 'list', items: params.items });
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: params.actionLabel, href: params.actionLink });
  return build(params.heading, params.preheader ?? params.message, params.heading, blocks, opts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Meetings — invitations, reminders, cancellations, minutes
// ─────────────────────────────────────────────────────────────────────────────

export interface MeetingEmailParams {
  title: string;
  whenLabel: string;
  location?: string | null;
  onlineLink?: string | null;
  /** 1.23: 'TEAMS' — the online link is a Microsoft Teams meeting's. */
  onlineMeetingProvider?: 'TEAMS' | null;
  organizerName?: string | null;
  projectName?: string | null;
  description?: string | null;
  /** Link to open the meeting in the app. */
  link?: string;
  /** The meeting's project (the minutes email is headed by it): name, picture address, colour. */
  project?: { name: string; imageUrl: string | null; color: string | null } | null;
}

function meetingRows(p: MeetingEmailParams): Array<[string, string]> {
  const rows: Array<[string, string]> = [['When', p.whenLabel]];
  if (p.location) rows.push(['Where', p.location]);
  if (p.onlineLink) rows.push([p.onlineMeetingProvider === 'TEAMS' ? 'Microsoft Teams' : 'Online', p.onlineLink]);
  if (p.organizerName) rows.push(['Organizer', p.organizerName]);
  rows.push(['Project', p.projectName ?? 'Standalone meeting']);
  return rows;
}

/** Invitation with an .ics calendar file attached (METHOD:REQUEST). */
export function meetingInviteEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const blocks: Block[] = [
    { kind: 'text', text: `You have been invited to a meeting${params.organizerName ? ` by ${params.organizerName}` : ''}.` },
    { kind: 'details', rows: meetingRows(params) },
  ];
  if (params.description) blocks.push({ kind: 'text', text: params.description });
  if (params.link) blocks.push({ kind: 'button', label: `Open in ${productName(opts)}`, href: params.link });
  blocks.push({ kind: 'callout', text: 'A calendar invitation is attached — open it to add this meeting to your calendar.', tone: 'info' });
  return build(`Invitation: ${params.title}`, `You're invited: ${params.title} — ${params.whenLabel}`, `You're invited: ${params.title}`, blocks, opts);
}

/** A friendly "starts soon" reminder. */
export function meetingReminderEmail(params: MeetingEmailParams & { startsInLabel: string }, opts?: TemplateOptions): EmailContent {
  const blocks: Block[] = [
    { kind: 'text', text: `This is a reminder that "${params.title}" ${params.startsInLabel}.` },
    { kind: 'details', rows: meetingRows(params) },
  ];
  if (params.onlineLink) blocks.push({ kind: 'button', label: 'Join online', href: params.onlineLink });
  else if (params.link) blocks.push({ kind: 'button', label: `Open in ${productName(opts)}`, href: params.link });
  return build(`Reminder: ${params.title}`, `${params.title} ${params.startsInLabel}`, `${params.title} ${params.startsInLabel}`, blocks, opts);
}

/** Cancellation notice with a cancelling .ics attached (METHOD:CANCEL). */
export function meetingCancelledEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const blocks: Block[] = [
    { kind: 'callout', text: `This meeting has been cancelled${params.organizerName ? ` by ${params.organizerName}` : ''}.`, tone: 'danger' },
    { kind: 'details', rows: meetingRows(params) },
    { kind: 'text', text: 'The attached calendar update will remove this meeting from your calendar.' },
  ];
  return build(`Cancelled: ${params.title}`, `Cancelled: ${params.title} — ${params.whenLabel}`, `Meeting cancelled: ${params.title}`, blocks, opts);
}

/** Minutes distribution with the branded PDF attached. */
export function meetingMinutesEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const blocks: Block[] = [
    { kind: 'text', text: `The minutes for "${params.title}" are ready. The full document is attached as a PDF.` },
    { kind: 'details', rows: meetingRows(params) },
  ];
  if (params.link) blocks.push({ kind: 'button', label: `Open in ${productName(opts)}`, href: params.link });
  // A project's minutes carry the project's own picture and name at the top (not the product logo).
  const identity = params.project ? { ...params.project, caption: 'Minutes of Meeting' } : undefined;
  return build(`Minutes: ${params.title}`, `Minutes of ${params.title}`, `Minutes of meeting: ${params.title}`, blocks, opts, identity);
}

// ─────────────────────────────────────────────────────────────────────────────
// Client view — a client follows one project on a private page, without an account
// ─────────────────────────────────────────────────────────────────────────────

export interface ClientInvitationParams {
  /** The client's name, as the person sharing typed it. */
  clientName: string;
  /** Who shared the project (a staff member's name). */
  sharedByName: string;
  projectName: string;
  /** Short facts about the project (code, client name), joined with " · ". */
  projectDetails?: string[];
  /** The project's picture as a full http(s) address; else its initials on its colour. */
  projectImageUrl?: string | null;
  projectColor?: string | null;
  /** The private link (it opens the page only with a code emailed to `email`). */
  link: string;
  /** The address the project is shared with. */
  email: string;
  /**
   * A Resend: this link replaces the one sent before, which no longer works, and every device signed
   * in with it was signed out (client-access-service `resend`).
   */
  replacesEarlier?: boolean;
}

/** "{who} shared the project {name} with you": the private link, and why a code will be asked for. */
export function clientInvitationEmail(params: ClientInvitationParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  const title = `${params.sharedByName} shared the project ${params.projectName} with you`;
  const blocks: Block[] = [
    {
      kind: 'text',
      text: `Hi ${params.clientName}, ${params.sharedByName} shared the project “${params.projectName}” with you on ${product}. You can follow its progress, milestones and approved meeting minutes on a private page. You don’t need an account.`,
    },
    ...(params.replacesEarlier ? [{ kind: 'callout' as const, text: 'This new link replaces the one we sent before. The earlier link no longer works.', tone: 'info' as const }] : []),
    {
      kind: 'project',
      project: { name: params.projectName, color: params.projectColor ?? null, imageUrl: params.projectImageUrl ?? null, details: params.projectDetails ?? [], chips: [], href: params.link },
      items: [],
    },
    { kind: 'button', label: 'View the project', href: params.link },
    {
      kind: 'text',
      text: params.replacesEarlier
        ? `To keep the page private, we’ll email a one-time code to ${params.email} when you open it. Devices signed in with the earlier link have been signed out, so each needs a new code once; it then stays signed in for 30 days. Forwarding this email doesn’t give anyone else access.`
        : `To keep the page private, we’ll email a one-time code to ${params.email} when you open it on a new device. That device then stays signed in for 30 days. Forwarding this email doesn’t give anyone else access.`,
    },
    linkFallback(params.link),
    { kind: 'callout', text: 'Didn’t expect this email? You can ignore it.', tone: 'info' },
  ];
  return build(title, `Follow ${params.projectName} on a private page.`, title, blocks, opts, undefined, `You’re receiving this email because ${params.sharedByName} shared a project with you on ${product}.`);
}

/** 1.23 A team reply marked "Visible to client" on a client account's comment (the Client portal). */
export interface ClientReplyParams {
  clientName: string;
  projectName: string;
  taskKey: string;
  taskTitle: string;
  /** The reply as written (plain text). */
  reply: string;
  /** The task in the Client portal. */
  link: string;
}

/** The reply itself and a link to the task — never who on the team wrote it (the portal names no staff). */
export function clientReplyEmail(params: ClientReplyParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  const task = `${params.taskKey} ${params.taskTitle}`.trim();
  const title = `A reply on ${task}`;
  const blocks: Block[] = [
    { kind: 'text', text: `Hi ${params.clientName}, the project team replied to your comment on “${task}” in ${params.projectName}:` },
    { kind: 'callout', text: params.reply, tone: 'info' },
    { kind: 'button', label: 'Open the task', href: params.link },
    linkFallback(params.link),
  ];
  return build(title, `The team replied on ${task}.`, title, blocks, opts, undefined, `You’re receiving this email because you commented on a task in your ${product} Client portal.`);
}

/** 1.23.7 A client's notification email: a task ready for their sign-off, a new document shown to them. */
export interface ClientNoticeParams {
  clientName: string;
  projectName: string;
  /** "Ready for your sign-off" (also the subject's start). */
  headline: string;
  /** One sentence before the item. */
  lead: string;
  /** What it is about: "RIG-4 Install pump", a file's name. */
  item: string;
  buttonLabel: string;
  /** The item in the Client portal. */
  link: string;
  /** The portal's notification settings (where the client switches a kind off). */
  settingsLink: string;
}

/** What a notice is about and a link to it in the Client portal — never who on the team did it. */
export function clientNoticeEmail(params: ClientNoticeParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  const title = `${params.headline}: ${params.item}`.slice(0, 180);
  const blocks: Block[] = [
    { kind: 'text', text: `Hi ${params.clientName}, ${params.lead}` },
    { kind: 'callout', text: `${params.item} — ${params.projectName}`, tone: 'info' },
    { kind: 'button', label: params.buttonLabel, href: params.link },
    linkFallback(params.link),
    { kind: 'text', text: `You can turn these emails off in your Client portal’s notification settings: ${params.settingsLink}` },
  ];
  return build(title, `${params.headline} in ${params.projectName}.`, params.headline, blocks, opts, undefined, `You’re receiving this email because notifications are on for you in your ${product} Client portal.`);
}

export interface ClientCodeParams {
  code: string;
  projectName: string;
  /** How long the code lasts, in minutes. */
  expiresInMinutes: number;
}

/** The one-time code that opens a shared project's page (the subject never carries it: the email log keeps subjects). */
export function clientCodeEmail(params: ClientCodeParams, opts?: TemplateOptions): EmailContent {
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(params.expiresInMinutes));
  return build(
    `Your code to view ${params.projectName}`,
    `Your one-time code is ${params.code}`,
    'Your code',
    [
      { kind: 'text', text: `Use this code to open the page for “${params.projectName}”. It expires in ${minutes} minute${minutes === 1 ? '' : 's'}.` },
      { kind: 'code', code: params.code, note: 'Never share this code with anyone.' },
      { kind: 'callout', text: 'If you didn’t ask for this code, you can ignore this email. Nobody can open the page without it.', tone: 'info' },
    ],
    opts,
    undefined,
    `You’re receiving this email because a code was asked for to view a project shared with you on ${product}.`,
  );
}
