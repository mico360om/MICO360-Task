/**
 * Monthly reports (design §4 "Distribution", §7 "Access and figures"; improvements of 21 Dec 2026): sending a
 * consolidated report to management.
 *
 * Who: `distributionPlan` answers it, and it is the only answer: the preview shows the plan, and Send and automatic
 * sending deliver the same plan, so they can't disagree. The scope's distribution list — "all administrators", "the
 * company's Managers" (a company's list only) and named people — and its CC list: staff, or an outside email address.
 * Account holders are active staff who may read the report (namedWithAccess); whoever is skipped is listed with the
 * reason. A person on both lists is on the first one only, and one email goes to an address two accounts share.
 *
 * What: a separate email to each — nobody sees another person's address — with a sign-in link to
 * /management-reports/:id, and the PDF when the scope attaches it (off by default). An outside person has no account:
 * they always get the PDF and never a link. A PDF over PDF_ATTACH_MAX isn't attached: staff still get the link, an outside
 * person is recorded "file too large" and gets nothing. Account holders also get a MANAGEMENT_REPORT_READY bell notice,
 * which never emails (`noEmail`: the email already went). Every sending, and what happened to each person, is kept
 * (management_report_sends, management_report_recipients). "Sent" means the email service accepted it.
 */
import { createHash } from 'node:crypto';
import { renderEmail, type Block } from '../email/email-layout';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import type { EmailAttachment } from '../email/mailer';
import type { Logger } from '../../lib/logger';
import { translator } from '../../lib/server-i18n';
import { nextMonth, prevMonth } from '../kpis/kpi-defs';
import { ALL_SCOPE } from './consolidate';
import type { CcRow, DistributionRow, ManagementRow, NewSendPerson, ReportStore, SendVia, SkipReason, TemplateLang } from './report-store';
import { MANAGEMENT_REPORT_APPROVAL, MANAGEMENT_REPORT_APPROVED, MANAGEMENT_REPORT_READY, monthName, reportNotice } from './report-words';

/** The claim (reminder_logs, kept a year) that a scope's month went automatically: once, ever. */
export const AUTO_SEND_KEY = (scopeKey: string, month: string): string => `np:mr:send:${scopeKey}:${month}`;
/** The claim that administrators were told a scope's month waits for approval: once. */
export const AWAITING_KEY = (scopeKey: string, month: string): string => `np:mr:wait:${scopeKey}:${month}`;

/** A scope and month, waiting to go by itself: administrators were told it waits for approval, and it never went automatically. */
export interface WaitingMonth {
  scopeKey: string;
  month: string;
}
/** How many months back a waiting report still goes by itself. */
export const LOOK_BACK_MONTHS = 12;

/**
 * The months before last month still waiting (last month has its own rules): announced to administrators, never sent
 * automatically, and at most LOOK_BACK_MONTHS old. A month nobody was told about is never here, so nothing old goes
 * out by surprise.
 */
export async function waitingMonths(store: Pick<ReportStore, 'claimedKeys'>, today: string): Promise<WaitingMonth[]> {
  const last = prevMonth(today.slice(0, 7));
  let oldest = last;
  for (let i = 1; i < LOOK_BACK_MONTHS; i++) oldest = prevMonth(oldest);
  const WAIT = AWAITING_KEY('', '').slice(0, -1);
  const SENT = AUTO_SEND_KEY('', '').slice(0, -1);
  const [announced, gone] = await Promise.all([store.claimedKeys(WAIT), store.claimedKeys(SENT)]);
  const went = new Set(gone.map((k) => k.slice(SENT.length)));
  return announced
    .map((k) => k.slice(WAIT.length))
    .filter((k) => /^.+:\d{4}-\d{2}$/.test(k) && !went.has(k))
    .map((k) => ({ scopeKey: k.slice(0, -8), month: k.slice(-7) }))
    .filter((w) => w.month < last && w.month >= oldest)
    .sort((a, b) => a.month.localeCompare(b.month) || a.scopeKey.localeCompare(b.scopeKey));
}

/** The email's template name in the email log. */
export const DISTRIBUTION_TEMPLATE = 'management-report';
/** The largest PDF an email carries: with the email's own coding it stays under the mail service's 15 MB. */
export const PDF_ATTACH_MAX = 10 * 1024 * 1024;

export interface DistributionNotice {
  userId: string;
  type: typeof MANAGEMENT_REPORT_READY | typeof MANAGEMENT_REPORT_APPROVAL | typeof MANAGEMENT_REPORT_APPROVED;
  title: string;
  body: string;
  entityType: 'management-report';
  entityId: string;
  projectId: null;
}

export interface MailOptions {
  fromName?: string;
  attachments?: EmailAttachment[];
}

export interface DistributionDeps {
  store: ReportStore;
  /** The website's address (APP_URL): the email's sign-in link. */
  appUrl?: string;
  /** Sends one prepared email (the mailer; the test outbox in tests). Throws when it couldn't go; 'suppressed': a blocked address. */
  mail?: (to: string, content: EmailContent, template: string, opts?: MailOptions) => Promise<unknown>;
  /** The email's brand: the company's (null: the site's). */
  emailOptions?: (companyId: string | null) => Promise<TemplateOptions | undefined>;
  notify?: (n: DistributionNotice, opts?: { noEmail?: boolean }) => Promise<unknown>;
  langOf: (userId: string) => Promise<TemplateLang>;
  logger?: Pick<Logger, 'error'>;
}

export interface SendResult {
  version: number;
  /** The people it went to. */
  recipients: number;
  /** Emails the mail service took. */
  emailed: number;
  /** Emails that couldn't go. */
  failed: number;
  sentAt: string;
}

const base = (url: string | undefined) => (url ?? '').replace(/\/+$/, '');

/** The scope's name as the reader reads it: "All companies" translated; a company's own name as it is. */
export const scopeWords = (scopeKey: string, scopeName: string, lang: TemplateLang) => (scopeKey === ALL_SCOPE ? translator(lang).t('All companies') : scopeName);

/** The email: who it is for, a sign-in link for an account holder, and the PDF when it is attached. */
export function distributionEmail(
  r: { id: string; scopeKey: string; scopeName: string; month: string; version: number; appUrl: string | undefined; via?: SendVia; cc?: boolean; tooLarge?: boolean },
  lang: TemplateLang,
  opts?: TemplateOptions,
): EmailContent {
  const tr = translator(lang);
  const via = r.via ?? 'LINK';
  const vars = { company: scopeWords(r.scopeKey, r.scopeName, lang), month: monthName(r.month, lang), version: r.version };
  const link = `${base(r.appUrl)}/management-reports/${encodeURIComponent(r.id)}`;
  const subject = tr.t('{company} management report — {month} (version {version})', vars, 'mrMail');
  const text = (key: string): Block => ({ kind: 'text', text: tr.t(key, vars, 'mrMail') });
  const blocks: Block[] = [text('The {company} management report for {month} (version {version}) is ready.')];
  if (r.cc) blocks.push(text('You receive this copy (CC) for your information.'));
  if (via !== 'PDF') blocks.push({ kind: 'button', label: tr.t('Sign in to read the report', undefined, 'mrMail'), href: link });
  blocks.push(
    via === 'PDF'
      ? text('The report is attached to this email as a PDF.')
      : via === 'LINK_PDF'
        ? text('It is also attached to this email as a PDF.')
        : r.tooLarge
          ? text('The PDF is too large to attach: sign in to read or download it.')
          : text('The report is not attached: it opens after you sign in, for the people on its distribution list.'),
  );
  const { html, text: plain } = renderEmail({ preheader: subject, heading: tr.t('Management report ready', undefined, 'mrMail'), blocks, ...(opts?.brand ? { brand: opts.brand } : {}), locale: lang });
  return { subject, html, text: plain };
}

/**
 * Who of a scope's named people (USER rows) may read its consolidated report. One rule for GET
 * /management-reports/:id, the list, the preview and every sending (coordinator ruling 21 Dec): on "All companies",
 * anyone named; on a company's list (`companyId`), an active administrator or someone who still belongs to that
 * company. A person who moved to another company can't open it and is never sent it (no email, no notice); the
 * settings list shows them greyed, to remove.
 */
export async function namedWithAccess(store: Pick<ReportStore, 'activeAdminIds' | 'companyMemberIds'>, companyId: string | null, ids: readonly string[]): Promise<Set<string>> {
  if (!companyId || !ids.length) return new Set(ids);
  const [admins, members] = await Promise.all([store.activeAdminIds(), store.companyMemberIds(companyId, [...ids])]);
  const admin = new Set(admins);
  return new Set([...members, ...ids.filter((id) => admin.has(id))]);
}

export interface PlanPerson {
  userId: string | null;
  name: string;
  email: string;
  role: 'TO' | 'CC';
  /** NONE: no email of their own (see `reason`). */
  via: SendVia;
  reason?: SkipReason;
}
export interface DistributionPlan {
  /** Everyone it goes to, first the list, then the CC, each by name. */
  people: PlanPerson[];
  /** On a list, but left out, and why. */
  skipped: PlanPerson[];
  attachPdf: boolean;
  /** The PDF is over the limit, so it isn't attached. */
  tooLarge: boolean;
  /** Names this plan: a send that names the preview it was confirmed on is refused when the plan has changed. */
  key: string;
}

export interface PlanInput {
  scopeKey: string;
  companyId: string | null;
  rows: readonly DistributionRow[];
  cc: readonly CcRow[];
  attachPdf: boolean;
  /** The PDF's size, when there is a report (null: not known yet). */
  pdfBytes?: number | null;
  pdfMax?: number;
}

/**
 * A CC list as it stands now: an outside address that has since become (or been) a staff account's is that person, as
 * when the list is saved — so the staff rules decide, a deactivated account included. A client's address stays outside.
 */
export async function ccNow(store: Pick<ReportStore, 'accountsByEmail'>, cc: readonly CcRow[]): Promise<CcRow[]> {
  const address = (c: CcRow) => (c.userId ? null : (c.email?.trim().toLowerCase() ?? null));
  const outside = [...new Set(cc.map(address).filter((x): x is string => !!x))];
  if (!outside.length) return [...cc];
  const staff = new Map<string, string>();
  for (const a of await store.accountsByEmail(outside)) if (!a.client && !staff.has(a.email)) staff.set(a.email, a.id);
  return cc.map((c) => {
    const userId = staff.get(address(c) ?? '');
    return userId ? { userId, email: null, name: c.name } : c;
  });
}

/** Whom a consolidated report goes to, how, and who is left out: the preview and every sending. */
export async function distributionPlan(store: ReportStore, input: PlanInput): Promise<DistributionPlan> {
  const { companyId, rows } = input;
  const cc = await ccNow(store, input.cc);
  const tooLarge = (input.pdfBytes ?? 0) > (input.pdfMax ?? PDF_ATTACH_MAX);
  const everyone: string[] = [];
  if (rows.some((r) => r.kind === 'ADMINS')) everyone.push(...(await store.activeAdminIds()));
  // "The company's Managers" exists on a company's list only.
  if (companyId && rows.some((r) => r.kind === 'MANAGERS')) everyone.push(...(await store.companyManagers(companyId)));
  const named = [...new Set(rows.filter((r) => r.kind === 'USER' && r.userId).map((r) => r.userId!))];
  const ccStaff = [...new Set(cc.map((c) => c.userId).filter((x): x is string => !!x))];
  const allowed = await namedWithAccess(store, companyId, [...new Set([...named, ...ccStaff])]);
  const to = [...new Set([...everyone, ...named])];
  const contacts = new Map((await store.mailContacts([...new Set([...to, ...ccStaff])])).map((p) => [p.id, p]));

  const people: PlanPerson[] = [];
  const skipped: PlanPerson[] = [];
  const addresses = new Set<string>();
  const via = input.attachPdf && !tooLarge ? ('LINK_PDF' as const) : ('LINK' as const);
  const account = (ids: string[], role: 'TO' | 'CC') => {
    const list = ids.map((id) => ({ id, p: contacts.get(id) })).sort((a, b) => (a.p?.name ?? '').localeCompare(b.p?.name ?? '') || a.id.localeCompare(b.id));
    for (const { id, p } of list) {
      const who = { userId: id, name: p?.name ?? '', email: p?.email ?? '', role };
      const byGroup = role === 'TO' && everyone.includes(id);
      const reason: SkipReason | null = !p || !p.active || p.client ? 'left' : !byGroup && !allowed.has(id) ? 'no_company' : !p.email ? 'no_email' : null;
      if (reason) {
        skipped.push({ ...who, via: 'NONE', reason });
        continue;
      }
      const address = p!.email!.trim().toLowerCase();
      // One email to an address, even when two accounts share it (each person still gets the bell notice).
      if (addresses.has(address)) people.push({ ...who, via: 'NONE', reason: 'same_address' });
      else {
        addresses.add(address);
        people.push({ ...who, via });
      }
    }
  };
  account(to, 'TO');
  // On both lists: the first one only.
  account(ccStaff.filter((id) => !to.includes(id)), 'CC');
  for (const c of [...cc].filter((x) => !x.userId && x.email).sort((a, b) => a.name.localeCompare(b.name) || a.email!.localeCompare(b.email!))) {
    const email = c.email!.trim();
    if (addresses.has(email.toLowerCase())) continue;
    addresses.add(email.toLowerCase());
    const who = { userId: null, name: c.name, email, role: 'CC' as const };
    if (tooLarge) skipped.push({ ...who, via: 'NONE', reason: 'file_too_large' });
    else people.push({ ...who, via: 'PDF' });
  }
  const key = createHash('sha256')
    .update(JSON.stringify([...people, ...skipped].map((p) => [p.userId, p.email.toLowerCase(), p.role, p.via, p.reason ?? ''])))
    .digest('hex')
    .slice(0, 24);
  return { people, skipped, attachPdf: input.attachPdf, tooLarge, key };
}

/** Does this plan's email carry the PDF for anyone? */
export const needsPdf = (attachPdf: boolean, cc: readonly CcRow[]): boolean => attachPdf || cc.some((c) => !c.userId);

export interface NextSending {
  month: string;
  on: string;
  due: boolean;
  version: number | null;
  approved: boolean;
  /** Earlier months that still go by themselves once approved (see waitingMonths). */
  waiting: Array<{ month: string; version: number; approved: boolean }>;
}

/** The next automatic sending of a scope: last month's report while it hasn't gone, else this month's; and the earlier months still waiting. */
export async function nextSending(store: ReportStore, scopeKey: string, consolidationDay: number, today: string): Promise<NextSending> {
  const waiting: NextSending['waiting'] = [];
  const months = (await waitingMonths(store, today)).filter((w) => w.scopeKey === scopeKey).map((w) => w.month);
  const old = months.length ? await store.managementHeads(months, [scopeKey]) : [];
  const sentOld = new Set((await store.sendsOf(old.map((h) => h.id))).map((s) => s.reportId));
  for (const month of months) {
    const versions = old.filter((h) => h.month === month).sort((a, b) => Number(!!b.approvedAt) - Number(!!a.approvedAt) || b.version - a.version);
    if (versions[0] && !versions.some((h) => sentOld.has(h.id))) waiting.push({ month, version: versions[0].version, approved: !!versions[0].approvedAt });
  }
  return { ...(await nextOf(store, scopeKey, consolidationDay, today)), waiting };
}

async function nextOf(store: ReportStore, scopeKey: string, consolidationDay: number, today: string): Promise<Omit<NextSending, 'waiting'>> {
  const dayOf = (month: string) => `${nextMonth(month)}-${String(consolidationDay).padStart(2, '0')}`;
  const last = prevMonth(today.slice(0, 7));
  const heads = (await store.managementHeads([last], [scopeKey])).sort((a, b) => b.version - a.version);
  const m = heads.find((h) => h.approvedAt) ?? heads[0];
  // Gone: automatically, or this version by hand (nothing waits either while an older version went and the newer is a draft).
  const sends = await store.sendsOf(heads.map((h) => h.id));
  const gone = sends.some((s) => s.auto || s.reportId === m?.id) || (!m?.approvedAt && sends.length > 0);
  if (gone) return { month: today.slice(0, 7), on: dayOf(today.slice(0, 7)), due: false, version: null, approved: false };
  return { month: last, on: dayOf(last), due: today >= dayOf(last), version: m?.version ?? null, approved: !!m?.approvedAt };
}

export function createDistribution(deps: DistributionDeps) {
  const { store } = deps;

  /** Sends one version as planned: an email and a bell notice each. The sending is written first, then each person's outcome. */
  async function deliver(m: ManagementRow, scope: { name: string; companyId: string | null }, plan: DistributionPlan, pdf: { file: Buffer; fileName: string } | null, by: { userId: string | null; auto: boolean }): Promise<SendResult> {
    const options = deps.emailOptions ? await deps.emailOptions(scope.companyId).catch(() => undefined) : undefined;
    const words = reportNotice(MANAGEMENT_REPORT_READY, { target: scopeWords(m.scopeKey, scope.name, 'en'), month: monthName(m.month, 'en') });
    const attachments: EmailAttachment[] | undefined = pdf ? [{ filename: pdf.fileName, contentType: 'application/pdf', content: pdf.file }] : undefined;
    const rows: NewSendPerson[] = [...plan.people, ...plan.skipped].map((p) => ({ userId: p.userId, name: p.name, email: p.email, role: p.role, via: p.via, result: p.via === 'NONE' ? 'SKIPPED' : 'SENDING', reason: p.reason ?? null }));
    const sending = await store.openSend({ reportId: m.id, sentById: by.userId, auto: by.auto, recipients: plan.people.length, version: m.version }, rows);
    let emailed = 0;
    let failed = 0;
    for (const [i, p] of plan.people.entries()) {
      if (p.via !== 'NONE') {
        let outcome: { result: 'SENT' | 'QUEUED' | 'FAILED'; reason: SkipReason | null } = { result: 'SENT', reason: null };
        try {
          if (!deps.mail) throw new Error('No mailer');
          // An outside person has no language of their own here: the report's.
          const lang = p.userId ? await deps.langOf(p.userId).catch(() => 'en' as const) : m.summaryLang;
          const content = distributionEmail({ id: m.id, scopeKey: m.scopeKey, scopeName: scope.name, month: m.month, version: m.version, appUrl: deps.appUrl, via: p.via, cc: p.role === 'CC', tooLarge: plan.attachPdf && plan.tooLarge }, lang, options);
          const withPdf = p.via !== 'LINK';
          if (withPdf && !attachments) throw new Error('No PDF');
          const sent = await deps.mail(p.email, content, DISTRIBUTION_TEMPLATE, options?.fromName || withPdf ? { ...(options?.fromName ? { fromName: options.fromName } : {}), ...(withPdf ? { attachments } : {}) } : undefined);
          if (sent === 'suppressed') outcome = { result: 'FAILED', reason: 'blocked' };
          else if (sent === 'queued') outcome = { result: 'QUEUED', reason: null };
        } catch (err) {
          outcome = { result: 'FAILED', reason: 'not_accepted' };
          deps.logger?.error('Monthly reports: a management report email couldn’t be sent', { err, managementReportId: m.id, userId: p.userId });
        }
        if (outcome.result === 'FAILED') failed++;
        else emailed++;
        await store.setSendPerson(sending.peopleIds[i]!, outcome).catch((err) => deps.logger?.error('Monthly reports: a sending’s outcome couldn’t be kept', { err, managementReportId: m.id }));
      }
      if (!p.userId) continue;
      await deps.notify?.(
        { userId: p.userId, type: MANAGEMENT_REPORT_READY, title: words.title, body: words.body, entityType: 'management-report', entityId: m.id, projectId: null },
        // The email was the delivery itself: no second one from the person's email rule, now or after quiet hours.
        { noEmail: true },
      )?.catch((err) => deps.logger?.error('Monthly reports: a management report notice couldn’t be sent', { err, managementReportId: m.id, userId: p.userId }));
    }
    return { version: m.version, recipients: plan.people.length, emailed, failed, sentAt: sending.row.sentAt.toISOString() };
  }

  /** Automatic sending is due but no version is approved: one notice to every administrator (their own rules say how). */
  async function askForApproval(m: Pick<ManagementRow, 'id' | 'scopeKey' | 'month'>, scope: { name: string }, by?: string): Promise<void> {
    const words = reportNotice(MANAGEMENT_REPORT_APPROVAL, { target: scopeWords(m.scopeKey, scope.name, 'en'), month: monthName(m.month, 'en'), ...(by ? { by } : {}) });
    for (const userId of await store.activeAdminIds())
      await deps.notify?.({ userId, type: MANAGEMENT_REPORT_APPROVAL, title: words.title, body: words.body, entityType: 'management-report', entityId: m.id, projectId: null })?.catch((err) =>
        deps.logger?.error('Monthly reports: an approval notice couldn’t be sent', { err, managementReportId: m.id, userId }),
      );
  }

  /** The company Manager who asked: it is approved, and by whom. */
  async function tellApproved(m: Pick<ManagementRow, 'id' | 'scopeKey' | 'month'>, scope: { name: string }, userId: string, by?: string): Promise<void> {
    const words = reportNotice(MANAGEMENT_REPORT_APPROVED, { target: scopeWords(m.scopeKey, scope.name, 'en'), month: monthName(m.month, 'en'), ...(by ? { by } : {}) });
    await deps.notify?.({ userId, type: MANAGEMENT_REPORT_APPROVED, title: words.title, body: words.body, entityType: 'management-report', entityId: m.id, projectId: null })?.catch((err) =>
      deps.logger?.error('Monthly reports: an approval couldn’t be told', { err, managementReportId: m.id, userId }),
    );
  }

  return { deliver, askForApproval, tellApproved };
}

export type Distribution = ReturnType<typeof createDistribution>;
