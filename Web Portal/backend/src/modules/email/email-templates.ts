import { starterText } from '../training/starter/starter-locale';
import { formatDay, priorityLabel } from '../../lib/export-format';
import { exportT } from '../../lib/export-i18n';
import { escapeHtml, renderEmail, type Block, type EmailIdentity, type Tone } from './email-layout';
import { resolveBrand, type Brand } from './brand';
import type { Locale } from './i18n';
import { translateParts, translateText, translator } from '../../lib/server-i18n';
import type { Translator } from '../../lib/i18n-core';

/*
 * Arabic version (Dec 2026): every fixed word goes through translator(locale) — the recipient's language (the email
 * service passes it). English is the key and comes out exactly as before. Keys with `{holes}` that are short or start
 * with a hole carry the context 'email', so they never act as patterns for other finished sentences (translateText).
 * People's words (titles, names, comments, notes) stay as written.
 */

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
/** The words of the email's language (English when none is given). */
const wordsOf = (opts?: TemplateOptions): Translator => translator(opts?.locale ?? 'en');
/** Words that come in as finished English (a notice, a caller's label): in the reader's language when known. */
const given = (text: string, tr: Translator): string => (tr.lang === 'en' ? text : translateText(text, tr.lang));

/** A "copy/paste this link" fallback block for links behind a button. */
function linkFallback(url: string, tr: Translator): Block {
  return { kind: 'text', text: tr.t('Or copy and paste this link into your browser: {url}', { url }) };
}

const NEVER_SHARE = 'Never share this code with anyone.';

// ─────────────────────────────────────────────────────────────────────────────
// Authentication & account
// ─────────────────────────────────────────────────────────────────────────────

export interface LoginCodeOptions extends TemplateOptions {
  /** How long the code lasts (the server's OTP_TTL_SECONDS, in whole minutes). Default 10. */
  expiresInMinutes?: number;
}

export function otpCodeEmail(code: string, opts?: LoginCodeOptions): EmailContent {
  const tr = wordsOf(opts);
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(opts?.expiresInMinutes ?? 10));
  return build(
    tr.t('Your {product} login code', { product }),
    tr.t('Your one-time login code is {code}', { code }),
    tr.t('Your login code'),
    [
      {
        kind: 'text',
        text: tr.plural(minutes, {
          one: 'Use this one-time code to finish signing in. It expires in {count} minute.',
          other: 'Use this one-time code to finish signing in. It expires in {count} minutes.',
        }),
      },
      { kind: 'code', code, note: tr.t(NEVER_SHARE) },
      { kind: 'callout', text: tr.t('If you didn’t try to sign in, you can safely ignore this email — your account is still secure.'), tone: 'info' },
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(opts?.expiresInMinutes ?? 60));
  const intro: Block[] = opts?.byAdministrator
    ? [
        { kind: 'text', text: tr.t('Your administrator sent you this link to choose a new password. It works once and expires in {minutes} minutes.', { minutes }) },
        { kind: 'text', text: tr.t('Until you use it, your current password keeps working. Setting a new one signs you out on your other devices.') },
      ]
    : [{ kind: 'text', text: tr.t('We received a request to reset your password. Click the button below to choose a new one. This link expires in 60 minutes.') }];
  return build(
    tr.t('Reset your {product} password', { product }),
    tr.t('Reset your password to regain access to your account'),
    tr.t('Reset your password'),
    [
      ...intro,
      { kind: 'button', label: tr.t('Reset password'), href: link },
      linkFallback(link, tr),
      { kind: 'callout', text: tr.t('Didn’t request this? You can ignore this email and your password will stay the same.'), tone: 'warning' },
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(opts.expiresInMinutes));
  if (opts.kind === 'TWO_STEP') {
    return build(
      tr.t('Your {product} sign-in code', { product }),
      tr.t('Enter this code to finish signing in'),
      tr.t('Your sign-in code'),
      [
        { kind: 'text', text: tr.t('Enter this code on the sign-in page to finish signing in to {product}. It expires in {minutes} minutes and works once.', { product, minutes }) },
        { kind: 'code', code, note: tr.t(NEVER_SHARE) },
        { kind: 'callout', text: tr.t('If you didn’t just sign in, someone may know your password: change it now.'), tone: 'warning' },
      ],
      opts,
    );
  }
  return build(
    tr.t('Confirm your email address for {product}', { product }),
    tr.t('Enter this code to confirm your email address and finish signing in'),
    tr.t('Confirm your email address'),
    [
      {
        kind: 'text',
        text: tr.t('Enter this code on the sign-in page to confirm this is your email address and finish signing in to {product}. It expires in {minutes} minutes and works once.', { product, minutes }),
      },
      { kind: 'code', code, note: tr.t(NEVER_SHARE) },
      { kind: 'callout', text: tr.t('If you didn’t just sign in, someone may know your password: change it, or tell your administrator.'), tone: 'warning' },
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  return build(
    tr.t('New trusted browser for your {product} account', { product }),
    tr.t('Security notice: a browser was trusted for your account'),
    tr.t('New trusted browser'),
    [
      { kind: 'text', text: tr.t('New trusted browser for your account: {browser}, {when}. It won’t be asked for a sign-in code for 30 days.', { browser: params.browser, when: params.when }) },
      { kind: 'callout', text: tr.t('If this wasn’t you, change your password. That also ends every trusted browser.'), tone: 'warning' },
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  return build(
    tr.t('Your {product} email address was changed', { product }),
    tr.t('Security notice: the email address on your account was changed'),
    tr.t('Your email address was changed'),
    [
      {
        kind: 'text',
        text: tr.t(
          'Hi {firstName}, an administrator changed the email address on your {product} account to {newEmail}. Emails from {product} go there from now on, and the next time you sign in we’ll ask you to confirm it with a code.',
          { firstName: params.firstName, product, newEmail: params.newEmailMasked },
        ),
      },
      { kind: 'callout', text: tr.t('If you didn’t expect this, contact your administrator.'), tone: 'warning' },
    ],
    opts,
  );
}

export function accountActivationEmail(username: string, activationLink: string, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const product = productName(opts);
  return build(
    tr.t('Activate your {product} account', { product }),
    tr.t('Welcome {username} — activate your account to get started', { username }),
    tr.t('Activate your account'),
    [
      { kind: 'text', text: tr.t('Hi {username}, welcome to {product}! Confirm your email address to activate your account and start collaborating.', { username, product }) },
      { kind: 'button', label: tr.t('Activate account'), href: activationLink },
      linkFallback(activationLink, tr),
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
  const tr = wordsOf(opts);
  const brand = resolveBrand(opts?.brand);
  const product = brand.productName;
  const name = params.firstName.trim() || params.username;
  const days = Math.max(1, Math.round(params.expiresInDays));
  const apps = [
    ...(params.androidAppUrl ? [{ label: tr.t('Android app'), href: params.androidAppUrl }] : []),
    ...(params.extensionUrl ? [{ label: tr.t('Chrome extension'), href: params.extensionUrl }] : []),
  ];
  const blocks: Block[] = [
    {
      kind: 'text',
      text: params.client
        ? tr.t('Hi {name}, {company} has given you access to your projects in {product}. Set your password, then sign in with your username or email address to open your Client portal.', {
            name,
            company: brand.companyName,
            product,
          })
        : tr.t('Hi {name}, your {product} account is ready. Set your password, then sign in with your username or email address.', { name, product }),
    },
    { kind: 'details', rows: [[tr.t('Your username'), params.username], [tr.t('Site'), brand.appUrl]] },
    { kind: 'button', label: tr.t('Set your password'), href: params.setPasswordLink },
    // Setting the password ends every other sign-in (the reset page does that), so the email says so.
    {
      kind: 'text',
      text: tr.plural(
        days,
        {
          one: 'This link works once and expires in {count} day. Using it signs you out of {product} on your other devices.',
          other: 'This link works once and expires in {count} days. Using it signs you out of {product} on your other devices.',
        },
        { product },
      ),
    },
    { kind: 'text', text: tr.t('If it has expired, choose “Forgot password?” on the sign-in page, or ask your administrator to send a new one.') },
    linkFallback(params.setPasswordLink, tr),
  ];
  if (apps.length) {
    blocks.push({ kind: 'text', text: apps.length > 1 ? tr.t('Get the apps:') : tr.t('Get the app:') }, { kind: 'links', items: apps });
    if (params.extensionUrl) blocks.push({ kind: 'text', text: tr.t(EXTENSION_INSTALL_HINT) });
  }
  blocks.push({ kind: 'text', text: tr.t('Need help? Write to {email}.', { email: brand.supportEmail }) });
  return build(
    tr.t('Welcome to {product}: set your password', { product }),
    tr.t('Your {product} account is ready. Set your password to sign in.', { product }),
    tr.t('Welcome to {product}', { product }, 'email'),
    blocks,
    opts,
  );
}

export function passwordChangedEmail(username: string, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const brand = resolveBrand(opts?.brand);
  const product = brand.productName;
  return build(
    tr.t('Your {product} password was changed', { product }),
    tr.t('Security notice: your password was updated'),
    tr.t('Your password was changed'),
    [
      { kind: 'text', text: tr.t('Hi {username}, this is a confirmation that your {product} password was just changed.', { username, product }) },
      { kind: 'callout', text: tr.t('If this wasn’t you, reset your password immediately and contact {email}.', { email: brand.supportEmail }), tone: 'danger' },
    ],
    opts,
  );
}

export function accountLockedEmail(username: string, resetLink: string, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const product = productName(opts);
  return build(
    tr.t('Your {product} account is locked', { product }),
    tr.t('Your account was locked after too many sign-in attempts'),
    tr.t('Account temporarily locked'),
    [
      { kind: 'text', text: tr.t('Hi {username}, your account was locked after several failed sign-in attempts to protect it.', { username }) },
      { kind: 'text', text: tr.t('Reset your password to unlock your account and sign in again.') },
      { kind: 'button', label: tr.t('Reset password & unlock'), href: resetLink },
      linkFallback(resetLink, tr),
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  const v = { inviter: params.inviterName, org: params.orgName, product };
  return build(
    tr.t('{inviter} invited you to {org}', v, 'email'),
    tr.t('Join {org} on {product}', v, 'email'),
    tr.t('You’ve been invited'),
    [
      { kind: 'text', text: tr.t('{inviter} has invited you to collaborate on {org} in {product}.', v, 'email') },
      { kind: 'details', rows: [[tr.t('Workspace'), params.orgName], [tr.t('Invited by'), params.inviterName], [tr.t('Your role'), params.role]] },
      { kind: 'button', label: tr.t('Accept invitation'), href: params.acceptLink },
      linkFallback(params.acceptLink, tr),
    ],
    opts,
  );
}

export function taskAssignedEmail(taskTitle: string, taskKey: string, opts?: TemplateOptions & { link?: string }): EmailContent {
  const tr = wordsOf(opts);
  const brand = resolveBrand(opts?.brand);
  const link = opts?.link ?? brand.appUrl;
  return build(
    tr.t('You were assigned {key}', { key: taskKey }, 'email'),
    tr.t('New task assigned to you: {title}', { title: taskTitle }, 'email'),
    tr.t('New task assigned'),
    [
      { kind: 'text', text: tr.t('A task has been assigned to you. Here are the details:') },
      { kind: 'details', rows: [[tr.t('Task'), taskTitle], [tr.t('Reference'), taskKey]] },
      { kind: 'button', label: tr.t('View task'), href: link },
    ],
    opts,
  );
}

export function mentionEmail(
  params: { mentionedBy: string; taskTitle: string; taskKey: string; snippet: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { name: params.mentionedBy, key: params.taskKey, title: params.taskTitle };
  return build(
    tr.t('{name} mentioned you on {key}', v, 'email'),
    tr.t('{name} mentioned you in a comment', v, 'email'),
    tr.t('You were mentioned'),
    [
      { kind: 'text', text: tr.t('{name} mentioned you on {title} ({key}):', v, 'email') },
      { kind: 'callout', text: params.snippet, tone: 'info' },
      { kind: 'button', label: tr.t('Reply'), href: params.link },
    ],
    opts,
  );
}

export function approvalEmail(
  params: { itemName: string; itemType: string; approverName: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { itemName: params.itemName, itemType: params.itemType, type: params.itemType.toLowerCase(), approver: params.approverName };
  return build(
    tr.t('Approved: {itemName}', v, 'email'),
    tr.t('{itemType} approved by {approver}', v, 'email'),
    tr.t('{itemType} approved', v, 'email'),
    [
      { kind: 'text', text: tr.t('Good news — your {type} “{itemName}” was approved by {approver}.', v, 'email') },
      { kind: 'callout', text: tr.t('Approved'), tone: 'success' },
      { kind: 'button', label: tr.t('View details'), href: params.link },
    ],
    opts,
  );
}

export function rejectionEmail(
  params: { itemName: string; itemType: string; reason?: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { itemName: params.itemName, itemType: params.itemType, type: params.itemType.toLowerCase(), reason: params.reason ?? '' };
  const blocks: Block[] = [{ kind: 'text', text: tr.t('Your {type} “{itemName}” was not approved.', v, 'email') }];
  if (params.reason) blocks.push({ kind: 'callout', text: tr.t('Reason: {reason}', v, 'email'), tone: 'danger' });
  blocks.push({ kind: 'button', label: tr.t('Review & resubmit'), href: params.link });
  return build(tr.t('Update on {itemName}', v, 'email'), tr.t('{itemType} was not approved', v, 'email'), tr.t('{itemType} not approved', v, 'email'), blocks, opts);
}

export function reminderEmail(
  params: { taskTitle: string; taskKey: string; dueDate: string; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { key: params.taskKey, due: params.dueDate, title: params.taskTitle };
  return build(
    tr.t('Reminder: {key} is due {due}', v, 'email'),
    tr.t('{title} is due soon', v, 'email'),
    tr.t('Task due soon'),
    [
      { kind: 'text', text: tr.t('This is a friendly reminder that a task assigned to you is due soon.') },
      { kind: 'details', rows: [[tr.t('Task'), params.taskTitle], [tr.t('Reference'), params.taskKey], [tr.t('Due'), params.dueDate]] },
      { kind: 'button', label: tr.t('Open task'), href: params.link },
    ],
    opts,
  );
}

/**
 * Send reminder (owner, 20 Dec 2026): someone on a task reminds its assignee, from the task — "Reminder from Sara Ali:
 * Pour the slab", the task's details (its due date when it has one), the sender's note (plain text, as typed) and its
 * link. In the recipient's language; the people's words (names, title, note) stay as written.
 */
export function taskReminderEmail(
  params: { senderName: string; taskTitle: string; taskKey: string; projectName: string | null; dueDate: string | null; note: string | null; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { name: params.senderName, title: params.taskTitle, key: params.taskKey, note: params.note ?? '' };
  const rows: Array<[string, string]> = [
    [tr.t('Task'), params.taskTitle],
    [tr.t('Reference'), params.taskKey],
  ];
  if (params.projectName) rows.push([tr.t('Project'), params.projectName]);
  if (params.dueDate) rows.push([tr.t('Due'), params.dueDate]);
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('{name} sent you a reminder about a task assigned to you.', v, 'email') },
    { kind: 'details', rows },
  ];
  if (params.note) blocks.push({ kind: 'callout', text: tr.t('Note from {name}: {note}', v, 'email'), tone: 'info' });
  blocks.push({ kind: 'button', label: tr.t('Open task'), href: params.link });
  blocks.push(linkFallback(params.link, tr));
  return build(tr.t('Reminder from {name}: {title}', v, 'email'), tr.t('{key} {title}', v, 'email'), tr.t('Reminder from {name}', v, 'email'), blocks, opts);
}

/** The task in the "SMS didn't reach you" email; days as 'YYYY-MM-DD', the people's words as written. */
export interface UrgentTaskDetails {
  key: string;
  title: string;
  projectName: string | null;
  /** The board column's own name. */
  status: string | null;
  priority: string;
  startDay: string | null;
  dueDay: string | null;
  /** Days until it is due (below 0: late); null without a due day, or when the task is done. */
  daysLeft: number | null;
  progress: number;
  assignees: string[];
  projectManager: string | null;
  createdBy: string | null;
  checklist: { done: number; total: number };
  attachments: number;
  description: string | null;
}

/** More of a description than this stays in the task. */
const DESCRIPTION_MAX = 1000;

/**
 * Owner (31 Dec 2026, "add the complete details on email"): a Super Urgent SMS that didn't reach the person, by email —
 * the whole task instead of the SMS's one line: what is late or due, its people, dates, status and description.
 */
export function smsNotDeliveredEmail(params: { heading: string; task: UrgentTaskDetails; link: string }, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  // The task's own words (Priority, Status…) are in the exports' catalog.
  const words = exportT(tr.lang);
  const x = params.task;
  const v = { key: x.key, title: x.title };
  const day = (d: string) => formatDay(d, { weekday: true }, tr.lang);
  const late = x.daysLeft !== null && x.daysLeft < 0;
  const rows: Array<[string, string]> = [
    [tr.t('Task'), x.title],
    [tr.t('Reference'), x.key],
  ];
  if (x.projectName) rows.push([tr.t('Project'), x.projectName]);
  rows.push([words.t('Priority'), priorityLabel(x.priority, tr.lang)]);
  if (x.status) rows.push([words.t('Status'), x.status]);
  if (x.startDay) rows.push([words.t('Start date'), day(x.startDay)]);
  rows.push([tr.t('Due'), x.dueDay ? day(x.dueDay) : words.t('No due date')]);
  rows.push([words.t('Progress'), `${x.progress}%`]);
  if (x.checklist.total > 0) rows.push([words.t('Checklist'), tr.t('{done} of {total} done', { done: x.checklist.done, total: x.checklist.total }, 'email')]);
  if (x.assignees.length) rows.push([words.t('Assigned to'), x.assignees.join(tr.lang === 'en' ? ', ' : '، ')]);
  if (x.projectManager) rows.push([tr.t('Project manager'), x.projectManager]);
  if (x.createdBy) rows.push([words.t('Created by'), x.createdBy]);
  if (x.attachments > 0) rows.push([words.t('Attachments'), String(x.attachments)]);
  const blocks: Block[] = [{ kind: 'text', text: tr.t('We sent you an SMS about this Super Urgent task, but it didn’t reach your phone. Here are the details:') }];
  if (x.daysLeft !== null && x.daysLeft <= 1) {
    const text = late
      ? tr.plural(-x.daysLeft!, { one: 'This task is {count} day overdue.', other: 'This task is {count} days overdue.' }, undefined, 'email')
      : x.daysLeft === 0 ? tr.t('This task is due today.') : tr.t('This task is due tomorrow.');
    blocks.push({ kind: 'callout', text, tone: late || x.daysLeft === 0 ? 'danger' : 'warning' });
  }
  blocks.push({ kind: 'details', rows });
  const description = x.description?.trim();
  if (description) {
    const all = [...description];
    const text = all.length > DESCRIPTION_MAX ? `${all.slice(0, DESCRIPTION_MAX).join('').trimEnd()}…` : description;
    blocks.push({ kind: 'heading', text: words.t('Description') });
    // Its own markup only to keep the line breaks.
    const side = tr.lang === 'en' ? '' : ';text-align:right';
    blocks.push({ kind: 'markup', html: `<p dir="auto" class="email-text" style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${resolveBrand(opts?.brand).colors.ink}${side}">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`, text });
  }
  blocks.push({ kind: 'button', label: tr.t('Open the task'), href: params.link });
  blocks.push(linkFallback(params.link, tr));
  return build(tr.t('SMS not delivered: {key} {title}', v, 'email'), tr.t('{key} {title}', v, 'email'), tr.t(params.heading), blocks, opts);
}

/**
 * Learning Hub tracking (28 Dec 2026): a reminder to finish courses, sent by an administrator or Training manager.
 * One email per person, naming every course they were reminded of.
 */
export function courseReminderEmail(
  params: { senderName: string; courses: { courseTitle: string; dueDay: string | null; overdue: boolean }[]; note: string | null; link: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const lang = opts?.locale === 'ar' ? 'ar' : 'en';
  const titled = params.courses.map((c) => ({ ...c, courseTitle: starterText(c.courseTitle, lang) }));
  const single = titled.length === 1 ? titled[0]! : null;
  const v = { name: params.senderName, title: single?.courseTitle ?? '', note: params.note ?? '', count: titled.length };
  const due = (c: { dueDay: string | null; overdue: boolean }) => {
    if (!c.dueDay) return tr.t('No due date');
    const day = formatDay(c.dueDay, {}, lang);
    return c.overdue ? tr.t('Overdue: it was due {day}', { day }, 'email') : tr.t('Due {day}', { day }, 'email');
  };
  const blocks: Block[] = [
    { kind: 'text', text: single ? tr.t('{name} sent you a reminder to finish a course assigned to you.', v, 'email') : tr.t('{name} sent you a reminder to finish the courses assigned to you.', v, 'email') },
    { kind: 'details', rows: titled.map((c): [string, string] => [c.courseTitle, due(c)]) },
  ];
  if (params.note) blocks.push({ kind: 'callout', text: tr.t('Note from {name}: {note}', v, 'email'), tone: 'info' });
  blocks.push({ kind: 'button', label: single ? tr.t('Open course') : tr.t('Open my courses'), href: params.link });
  blocks.push(linkFallback(params.link, tr));
  const subject = single ? tr.t('Reminder: finish “{title}”', v, 'email') : tr.t('Reminder: courses to finish ({count})', v, 'email');
  return build(subject, single ? due(single) : titled.map((c) => c.courseTitle).join(', '), tr.t('Reminder from {name}', v, 'email'), blocks, opts);
}

/** Generic workflow-event notification (status change, comment, etc.). */
export function workflowNotificationEmail(
  params: { title: string; message: string; details?: Array<[string, string]>; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const title = given(params.title, tr);
  const message = given(params.message, tr);
  const blocks: Block[] = [{ kind: 'text', text: message }];
  if (params.details?.length) blocks.push({ kind: 'details', rows: params.details });
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: given(params.actionLabel, tr), href: params.actionLink });
  return build(title, message, title, blocks, opts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Reports & alerts
// ─────────────────────────────────────────────────────────────────────────────

export function reportReadyEmail(
  params: { reportName: string; period: string; downloadLink: string; summary?: Array<[string, string]> },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const v = { name: params.reportName, period: params.period };
  const blocks: Block[] = [{ kind: 'text', text: tr.t('Your report “{name}” for {period} is ready.', v, 'email') }];
  if (params.summary?.length) blocks.push({ kind: 'details', rows: params.summary });
  blocks.push({ kind: 'button', label: tr.t('Download report'), href: params.downloadLink });
  return build(tr.t('Your report is ready: {name}', v, 'email'), tr.t('{name} ({period}) is ready to download', v, 'email'), tr.t('Your report is ready'), blocks, opts);
}

export function alertEmail(
  params: { title: string; message: string; tone?: Tone; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const title = given(params.title, tr);
  const message = given(params.message, tr);
  const blocks: Block[] = [{ kind: 'callout', text: message, tone: params.tone ?? 'warning' }];
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: given(params.actionLabel, tr), href: params.actionLink });
  return build(tr.t('Alert: {title}', { title }, 'email'), message, title, blocks, opts);
}

/**
 * Catch-all branded notification for any automated email not covered above. Its heading, message, items and button
 * come in as finished English (a notice's words): for an Arabic reader each is matched against the catalog
 * (translateText); a line item "title — body" part by part.
 */
export function genericNotificationEmail(
  params: { heading: string; message: string; preheader?: string; items?: string[]; actionLabel?: string; actionLink?: string },
  opts?: TemplateOptions,
): EmailContent {
  const tr = wordsOf(opts);
  const ar = tr.lang !== 'en';
  const heading = ar ? translateParts(params.heading, tr.lang) : params.heading;
  const message = ar ? translateParts(params.message, tr.lang) : params.message;
  const preheader = params.preheader === undefined ? message : ar ? translateParts(params.preheader, tr.lang) : params.preheader;
  const items = ar ? params.items?.map((i) => translateParts(translateParts(i, tr.lang, ' — '), tr.lang)) : params.items;
  const blocks: Block[] = [{ kind: 'text', text: message }];
  // Line items (e.g. the digest's tasks) render as a real list, one per line, in HTML and text.
  if (items?.length) blocks.push({ kind: 'list', items });
  if (params.actionLabel && params.actionLink) blocks.push({ kind: 'button', label: given(params.actionLabel, tr), href: params.actionLink });
  return build(heading, preheader, heading, blocks, opts);
}

// ─────────────────────────────────────────────────────────────────────────────
// Meetings — invitations, reminders, cancellations, minutes
// ─────────────────────────────────────────────────────────────────────────────

export interface MeetingEmailParams {
  title: string;
  whenLabel: string;
  /**
   * Arabic version: the "When" in other languages (the minutes go to several people in one email per language;
   * the email service picks each recipient's). Absent for a language: whenLabel.
   */
  whenLabels?: Partial<Record<Locale, string>>;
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

/** The meeting's "When" in the email's language. */
const whenOf = (p: MeetingEmailParams, tr: Translator): string => p.whenLabels?.[tr.lang] ?? p.whenLabel;

function meetingRows(p: MeetingEmailParams, tr: Translator): Array<[string, string]> {
  const rows: Array<[string, string]> = [[tr.t('When'), whenOf(p, tr)]];
  if (p.location) rows.push([tr.t('Where'), p.location]);
  if (p.onlineLink) rows.push([p.onlineMeetingProvider === 'TEAMS' ? 'Microsoft Teams' : tr.t('Online'), p.onlineLink]);
  if (p.organizerName) rows.push([tr.t('Organizer'), p.organizerName]);
  rows.push([tr.t('Project'), p.projectName ?? tr.t('Standalone meeting')]);
  return rows;
}

/** Invitation with an .ics calendar file attached (METHOD:REQUEST). */
export function meetingInviteEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const v = { title: params.title, when: whenOf(params, tr), organizer: params.organizerName ?? '', product: productName(opts) };
  const blocks: Block[] = [
    { kind: 'text', text: params.organizerName ? tr.t('You have been invited to a meeting by {organizer}.', v) : tr.t('You have been invited to a meeting.') },
    { kind: 'details', rows: meetingRows(params, tr) },
  ];
  if (params.description) blocks.push({ kind: 'text', text: params.description });
  if (params.link) blocks.push({ kind: 'button', label: tr.t('Open in {product}', v, 'email'), href: params.link });
  blocks.push({ kind: 'callout', text: tr.t('A calendar invitation is attached — open it to add this meeting to your calendar.'), tone: 'info' });
  return build(tr.t('Invitation: {title}', v, 'email'), tr.t("You're invited: {title} — {when}", v, 'email'), tr.t("You're invited: {title}", v, 'email'), blocks, opts);
}

/** A friendly "starts soon" reminder. */
export function meetingReminderEmail(params: MeetingEmailParams & { startsInLabel: string }, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  // "starts in 15 minutes" comes in as finished English (meeting-reminder-text): matched against the catalog.
  const startsIn = given(params.startsInLabel, tr);
  const v = { title: params.title, startsIn, product: productName(opts) };
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('This is a reminder that "{title}" {startsIn}.', v, 'email') },
    { kind: 'details', rows: meetingRows(params, tr) },
  ];
  if (params.onlineLink) blocks.push({ kind: 'button', label: tr.t('Join online'), href: params.onlineLink });
  else if (params.link) blocks.push({ kind: 'button', label: tr.t('Open in {product}', v, 'email'), href: params.link });
  return build(tr.t('Reminder: {title}', v, 'email'), `${params.title} ${startsIn}`, `${params.title} ${startsIn}`, blocks, opts);
}

/** Cancellation notice with a cancelling .ics attached (METHOD:CANCEL). */
export function meetingCancelledEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const v = { title: params.title, when: whenOf(params, tr), organizer: params.organizerName ?? '' };
  const blocks: Block[] = [
    { kind: 'callout', text: params.organizerName ? tr.t('This meeting has been cancelled by {organizer}.', v) : tr.t('This meeting has been cancelled.'), tone: 'danger' },
    { kind: 'details', rows: meetingRows(params, tr) },
    { kind: 'text', text: tr.t('The attached calendar update will remove this meeting from your calendar.') },
  ];
  return build(tr.t('Cancelled: {title}', v, 'email'), tr.t('Cancelled: {title} — {when}', v, 'email'), tr.t('Meeting cancelled: {title}', v, 'email'), blocks, opts);
}

/** Minutes distribution with the branded PDF attached. */
export function meetingMinutesEmail(params: MeetingEmailParams, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const v = { title: params.title, product: productName(opts) };
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('The minutes for "{title}" are ready. The full document is attached as a PDF.', v) },
    { kind: 'details', rows: meetingRows(params, tr) },
  ];
  if (params.link) blocks.push({ kind: 'button', label: tr.t('Open in {product}', v, 'email'), href: params.link });
  // A project's minutes carry the project's own picture and name at the top (not the product logo).
  const identity = params.project ? { ...params.project, caption: tr.t('Minutes of Meeting') } : undefined;
  return build(tr.t('Minutes: {title}', v, 'email'), tr.t('Minutes of {title}', v, 'email'), tr.t('Minutes of meeting: {title}', v, 'email'), blocks, opts, identity);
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  const v = { client: params.clientName, sharedBy: params.sharedByName, project: params.projectName, product, email: params.email };
  const title = tr.t('{sharedBy} shared the project {project} with you', v, 'email');
  const blocks: Block[] = [
    {
      kind: 'text',
      text: tr.t(
        'Hi {client}, {sharedBy} shared the project “{project}” with you on {product}. You can follow its progress, milestones and approved meeting minutes on a private page. You don’t need an account.',
        v,
      ),
    },
    ...(params.replacesEarlier ? [{ kind: 'callout' as const, text: tr.t('This new link replaces the one we sent before. The earlier link no longer works.'), tone: 'info' as const }] : []),
    {
      kind: 'project',
      project: { name: params.projectName, color: params.projectColor ?? null, imageUrl: params.projectImageUrl ?? null, details: params.projectDetails ?? [], chips: [], href: params.link },
      items: [],
    },
    { kind: 'button', label: tr.t('View the project'), href: params.link },
    {
      kind: 'text',
      text: params.replacesEarlier
        ? tr.t(
            'To keep the page private, we’ll email a one-time code to {email} when you open it. Devices signed in with the earlier link have been signed out, so each needs a new code once; it then stays signed in for 30 days. Forwarding this email doesn’t give anyone else access.',
            v,
          )
        : tr.t(
            'To keep the page private, we’ll email a one-time code to {email} when you open it on a new device. That device then stays signed in for 30 days. Forwarding this email doesn’t give anyone else access.',
            v,
          ),
    },
    linkFallback(params.link, tr),
    { kind: 'callout', text: tr.t('Didn’t expect this email? You can ignore it.'), tone: 'info' },
  ];
  return build(
    title,
    tr.t('Follow {project} on a private page.', v, 'email'),
    title,
    blocks,
    opts,
    undefined,
    tr.t('You’re receiving this email because {sharedBy} shared a project with you on {product}.', v),
  );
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  const task = `${params.taskKey} ${params.taskTitle}`.trim();
  const v = { task, client: params.clientName, project: params.projectName, product };
  const title = tr.t('A reply on {task}', v, 'email');
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('Hi {client}, the project team replied to your comment on “{task}” in {project}:', v) },
    { kind: 'callout', text: params.reply, tone: 'info' },
    { kind: 'button', label: tr.t('Open the task'), href: params.link },
    linkFallback(params.link, tr),
  ];
  return build(
    title,
    tr.t('The team replied on {task}.', v, 'email'),
    title,
    blocks,
    opts,
    undefined,
    tr.t('You’re receiving this email because you commented on a task in your {product} Client portal.', v),
  );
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
  const tr = wordsOf(opts);
  const product = productName(opts);
  // The headline, lead and button come in as finished English (client-notices): matched against the catalog.
  const headline = given(params.headline, tr);
  const lead = given(params.lead, tr);
  const v = { headline, item: params.item, client: params.clientName, lead, project: params.projectName, product, link: params.settingsLink };
  const title = tr.t('{headline}: {item}', v, 'email').slice(0, 180);
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('Hi {client}, {lead}', v, 'email') },
    { kind: 'callout', text: `${params.item} — ${params.projectName}`, tone: 'info' },
    { kind: 'button', label: given(params.buttonLabel, tr), href: params.link },
    linkFallback(params.link, tr),
    { kind: 'text', text: tr.t('You can turn these emails off in your Client portal’s notification settings: {link}', v) },
  ];
  return build(
    title,
    tr.t('{headline} in {project}.', v, 'email'),
    headline,
    blocks,
    opts,
    undefined,
    tr.t('You’re receiving this email because notifications are on for you in your {product} Client portal.', v),
  );
}

export interface ClientCodeParams {
  code: string;
  projectName: string;
  /** How long the code lasts, in minutes. */
  expiresInMinutes: number;
}

/** The one-time code that opens a shared project's page (the subject never carries it: the email log keeps subjects). */
export function clientCodeEmail(params: ClientCodeParams, opts?: TemplateOptions): EmailContent {
  const tr = wordsOf(opts);
  const product = productName(opts);
  const minutes = Math.max(1, Math.round(params.expiresInMinutes));
  const v = { project: params.projectName, code: params.code, product };
  return build(
    tr.t('Your code to view {project}', v, 'email'),
    tr.t('Your one-time code is {code}', v, 'email'),
    tr.t('Your code'),
    [
      {
        kind: 'text',
        text: tr.plural(
          minutes,
          {
            one: 'Use this code to open the page for “{project}”. It expires in {count} minute.',
            other: 'Use this code to open the page for “{project}”. It expires in {count} minutes.',
          },
          v,
        ),
      },
      { kind: 'code', code: params.code, note: tr.t(NEVER_SHARE) },
      { kind: 'callout', text: tr.t('If you didn’t ask for this code, you can ignore this email. Nobody can open the page without it.'), tone: 'info' },
    ],
    opts,
    undefined,
    tr.t('You’re receiving this email because a code was asked for to view a project shared with you on {product}.', v),
  );
}
