/**
 * Monthly reports (design §4 "Distribution", §7 "Access and figures"): sending a consolidated report to management.
 *
 * Who: the scope's distribution list — "all administrators", "the company's Managers" (a company's list only) and named
 * people — as account holders only: active staff with an email address, never a client. Each person once (an ADMINS row
 * and a named administrator are one person, one email), and one email to an address two accounts share.
 *
 * What: one email each, through the mailer (the delivery itself, always sent), with a sign-in link to
 * /management-reports/:id — never the PDF attached, never a public link — and a MANAGEMENT_REPORT_READY bell notice,
 * which follows each person's notification rules for the bell and push but never emails (`noEmail`: the email already
 * went, so neither the policy's email now nor one held for after quiet hours is sent). Every sending is logged (management_report_sends) and audited.
 */
import { renderEmail, type Block } from '../email/email-layout';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import type { Logger } from '../../lib/logger';
import { translator } from '../../lib/server-i18n';
import { ALL_SCOPE } from './consolidate';
import type { MailContact, ManagementRow, ReportStore, TemplateLang } from './report-store';
import { MANAGEMENT_REPORT_READY, monthName, reportNotice } from './report-words';

/** The claim (reminder_logs, kept a year) that a scope's month went automatically: once, ever. */
export const AUTO_SEND_KEY = (scopeKey: string, month: string): string => `np:mr:send:${scopeKey}:${month}`;

/** The email's template name in the email log. */
export const DISTRIBUTION_TEMPLATE = 'management-report';

export interface DistributionNotice {
  userId: string;
  type: typeof MANAGEMENT_REPORT_READY;
  title: string;
  body: string;
  entityType: 'management-report';
  entityId: string;
  projectId: null;
}

export interface DistributionDeps {
  store: ReportStore;
  /** The website's address (APP_URL): the email's sign-in link. */
  appUrl?: string;
  /** Sends one prepared email (the mailer; the test outbox in tests). Throws when it couldn't go. */
  mail?: (to: string, content: EmailContent, template: string, opts?: { fromName?: string }) => Promise<unknown>;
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
  /** Emails the mailer took. */
  emailed: number;
  /** Emails that couldn't go (each person still got the bell notice). */
  failed: number;
  sentAt: string;
}

const base = (url: string | undefined) => (url ?? '').replace(/\/+$/, '');

/** The scope's name as the reader reads it: "All companies" translated; a company's own name as it is. */
const scopeWords = (scopeKey: string, scopeName: string, lang: TemplateLang) => (scopeKey === ALL_SCOPE ? translator(lang).t('All companies') : scopeName);

/** The email: who it is for, a sign-in link, no attachment. */
export function distributionEmail(
  r: { id: string; scopeKey: string; scopeName: string; month: string; version: number; appUrl: string | undefined },
  lang: TemplateLang,
  opts?: TemplateOptions,
): EmailContent {
  const tr = translator(lang);
  const vars = { company: scopeWords(r.scopeKey, r.scopeName, lang), month: monthName(r.month, lang), version: r.version };
  const link = `${base(r.appUrl)}/management-reports/${encodeURIComponent(r.id)}`;
  const subject = tr.t('{company} management report — {month} (version {version})', vars, 'mrMail');
  const blocks: Block[] = [
    { kind: 'text', text: tr.t('The {company} management report for {month} (version {version}) is ready.', vars, 'mrMail') },
    { kind: 'button', label: tr.t('Sign in to read the report', undefined, 'mrMail'), href: link },
    { kind: 'text', text: tr.t('The report is not attached: it opens after you sign in, for the people on its distribution list.', undefined, 'mrMail') },
  ];
  const { html, text } = renderEmail({ preheader: subject, heading: tr.t('Management report ready', undefined, 'mrMail'), blocks, ...(opts?.brand ? { brand: opts.brand } : {}), locale: lang });
  return { subject, html, text };
}

/**
 * Who of a scope's named people (USER rows) may read its consolidated report. One rule for GET
 * /management-reports/:id, the list, the Send count and every sending (coordinator ruling 21 Dec): on "All companies",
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

export function createDistribution(deps: DistributionDeps) {
  const { store } = deps;

  /**
   * The account holders on a scope's list who may read it (`companyId`: the company of a `company:` scope; null for
   * "All companies"): the Send count, Send and automatic sending all use this.
   */
  async function recipients(scopeKey: string, companyId: string | null): Promise<MailContact[]> {
    const rows = await store.distribution(scopeKey);
    const ids: string[] = [];
    if (rows.some((r) => r.kind === 'ADMINS')) ids.push(...(await store.activeAdminIds()));
    // "The company's Managers" exists on a company's list only.
    if (companyId && rows.some((r) => r.kind === 'MANAGERS')) ids.push(...(await store.companyManagers(companyId)));
    // Named people: only while they may read it (someone who moved to another company is skipped).
    const named = [...new Set(rows.filter((r) => r.kind === 'USER' && r.userId).map((r) => r.userId!))];
    const allowed = await namedWithAccess(store, companyId, named);
    ids.push(...named.filter((id) => allowed.has(id)));
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    return (await store.mailContacts(unique)).filter((p) => p.active && !p.client && !!p.email).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** Sends one version to these people: an email each and a bell notice each, then logs it. */
  async function deliver(m: ManagementRow, scope: { name: string; companyId: string | null }, people: MailContact[], by: { userId: string | null; auto: boolean }): Promise<SendResult> {
    const options = deps.emailOptions ? await deps.emailOptions(scope.companyId).catch(() => undefined) : undefined;
    const sender = options?.fromName ? { fromName: options.fromName } : undefined;
    const words = reportNotice(MANAGEMENT_REPORT_READY, { target: scopeWords(m.scopeKey, scope.name, 'en'), month: monthName(m.month, 'en') });
    let emailed = 0;
    let failed = 0;
    const addresses = new Set<string>();
    for (const p of people) {
      // One email to an address, even when two accounts share it (each person still gets the bell notice).
      const address = p.email!.trim().toLowerCase();
      if (!addresses.has(address)) {
        addresses.add(address);
        try {
          if (!deps.mail) throw new Error('No mailer');
          const lang = await deps.langOf(p.id).catch(() => 'en' as const);
          await deps.mail(p.email!, distributionEmail({ id: m.id, scopeKey: m.scopeKey, scopeName: scope.name, month: m.month, version: m.version, appUrl: deps.appUrl }, lang, options), DISTRIBUTION_TEMPLATE, sender);
          emailed++;
        } catch (err) {
          failed++;
          deps.logger?.error('Monthly reports: a management report email couldn’t be sent', { err, managementReportId: m.id, userId: p.id });
        }
      }
      await deps.notify?.(
        { userId: p.id, type: MANAGEMENT_REPORT_READY, title: words.title, body: words.body, entityType: 'management-report', entityId: m.id, projectId: null },
        // The email was the delivery itself: no second one from the person's email rule, now or after quiet hours.
        { noEmail: true },
      )?.catch((err) => deps.logger?.error('Monthly reports: a management report notice couldn’t be sent', { err, managementReportId: m.id, userId: p.id }));
    }
    const row = await store.recordSend({ reportId: m.id, sentById: by.userId, auto: by.auto, recipients: people.length, version: m.version });
    return { version: m.version, recipients: people.length, emailed, failed, sentAt: row.sentAt.toISOString() };
  }

  return { recipients, deliver };
}

export type Distribution = ReturnType<typeof createDistribution>;
