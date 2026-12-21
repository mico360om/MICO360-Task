import { createHash } from 'node:crypto';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { Logger } from '../../lib/logger';
import { todayKey } from '../../lib/due-date';
import { minutesOf, zonedClock } from '../../lib/working-days';
import type { AiJobHandler } from '../ai-jobs/ai-job-runner';
import type { AiJobError, AiJobKind, AiJobRecord, NewAiJob } from '../ai-jobs/ai-job-store';
import { parseJsonObject, type ChatCall } from '../ai/ai-feature-service';
import type { EmailContent, TemplateOptions } from '../email/email-templates';
import { pagePdfFileName } from '../page-pdfs/page-pdf-kit';
import { isEffectiveAdmin } from '../auth/manager-view';
import { isClientRoles } from '../clients/client-kind';
import { nextMonth, prevMonth } from '../kpis/kpi-defs';
import { ALL_SCOPE, buildContent, companyOfScope, inputsHash, scopesOf, type ManagementContent } from './consolidate';
import type { ManagementHead, ManagementRow, ReportRow, ReportStore, ScopeSettingsRow, SummarySourceValue, TemplateLang } from './report-store';
import type { ReportViewer } from './report-service';
import { MODULE } from './setup-service';
import { AUTO_SEND_KEY, createDistribution, namedWithAccess, type DistributionNotice, type SendResult } from './distribution';
import { managementReportPdf } from './management-report-pdf';
import { pdfCacheKey, type ReportFileStore } from './report-files';
import { acceptSummary, checkEditedSummary, plainSummary, SUMMARY_SCHEMA, summaryFacts, summaryFactsText, summaryHash, summarySystem, type ManagementSummary, type SummaryFacts } from './summary-ai';

/**
 * Monthly reports (design §4 "Consolidated monthly management report", "AI summary", "History and access"; §7): the
 * consolidated reports — one per active company per month, plus "All companies" — built from the month's monthly
 * reports, each build a new version (old ones are kept).
 *
 * Building: an administrator presses Build (always a new version), or the cycle sweep's `autoRun` builds a scope's
 * last month once all its reports are approved, or on its consolidation day with whatever is approved — and again only
 * when what it was made from changed (a report approved, reopened and approved again). A scope with no monthly
 * report that month is never built. The summary is the plain one at once; the AI's wording follows as a background
 * job (`monthly-summary`) for the administrator who pressed Build (or Write AI summary) — for an automatic build, only
 * when "Add the AI summary to automatic builds" is on (off by default), for the administrator who switched it on;
 * otherwise plain only — unless the cache already has it for the same facts and language, or AI is off.
 *
 * Who sees one: administrators (Manager View off) all; otherwise only the people its scope's distribution list
 * names — a named person (on a company's list, only while they still belong to that company: namedWithAccess), or
 * that company's Managers when the list says so (never on "All companies"). Everyone else gets 404. Clients never
 * see anything.
 */

export const MONTHLY_SUMMARY_JOB: AiJobKind = 'monthly-summary';
const DEFAULT_SETTINGS = { consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null } as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** How far back the automatic build looks for a consolidated month whose report was reopened and approved again. */
export const LOOK_BACK_MONTHS = 12;

export interface ManagementAudit {
  userId: string | null;
  ip: string | null;
  module: string;
  action: string;
  entityId: string | null;
  newValue?: unknown;
  oldValue?: unknown;
}

export interface ManagementServiceDeps {
  store: ReportStore;
  /** The site's time zone (COMPANY_TIMEZONE). */
  zone: string;
  now?: () => Date;
  /** The site's AI (none: plain summaries only). `chat` counts against the requester's AI limits. */
  ai?: { ready(): Promise<boolean>; chat(call: ChatCall, requester: { userId: string }): Promise<string> };
  jobs?: { enqueue(job: NewAiJob): Promise<unknown>; cancel?(kind: AiJobKind, subjectId: string): Promise<unknown> };
  /** A person's language (the building administrator's: the summary's). */
  langOf?: (userId: string) => Promise<TemplateLang>;
  audit?: (e: ManagementAudit) => Promise<unknown>;
  logger?: Pick<Logger, 'error'>;

  // Distribution and the PDF (Task 8)
  /** The website's address (APP_URL): the distribution email's sign-in link. */
  appUrl?: string;
  /** Sends one prepared email (the mailer; a test outbox in tests). Throws when it couldn't go. */
  mail?: (to: string, content: EmailContent, template: string, opts?: { fromName?: string }) => Promise<unknown>;
  /** The email's brand: the company's (null: the site's). */
  emailOptions?: (companyId: string | null) => Promise<TemplateOptions | undefined>;
  /** The MANAGEMENT_REPORT_READY bell notice (the notification service: each person's rules). */
  notify?: (n: DistributionNotice, opts?: { noEmail?: boolean }) => Promise<unknown>;
  /**
   * When a company's working day starts ("HH:MM", its notification rules' hours.start; null company: the site's).
   * Automatic sending waits for it, like the reminders do. None: any time of day.
   */
  workStart?: (companyId: string | null) => Promise<string>;
  /** Claims a key once (reminder_logs): the automatic sending of a scope's month happens once. None: never automatic. */
  claimKey?: (key: string) => Promise<boolean>;
  /** The private monthly-report files folder: the PDFs are cached there under pdf/ (none: made each time). */
  files?: ReportFileStore;
  /** The PDF's company name and logo (null company: the site's). */
  pdfBrand?: (companyId: string | null) => Promise<{ companyName: string | null; logo: Buffer | null }>;
}

export interface SummaryJobInput {
  facts: SummaryFacts;
  lang: TemplateLang;
  hash: string;
}

export interface BuiltReport {
  id: string;
  scopeKey: string;
  month: string;
  version: number;
}

interface Ctx {
  viewer: ReportViewer;
  admin: boolean;
  managerCompanyIds: string[];
}

type Distribution = Array<{ scopeKey: string; kind: string; userId: string | null }>;

class UnusableSummaryError extends HttpError {
  constructor() {
    super('The AI’s summary couldn’t be used. The plain summary is shown.', 'AI_ANSWER_UNUSABLE', 422);
  }
}

const notFound = () => new NotFoundError('That management report doesn’t exist.');
const summaryOf = (m: ManagementRow) => (m.summary ?? null) as (ManagementSummary & { aiOrigin?: boolean }) | null;
/** "Prepared with AI": the AI's words, or an administrator's edit of them. */
const aiMarked = (m: ManagementRow) => m.summarySource === 'ai' || (m.summarySource === 'edited' && summaryOf(m)?.aiOrigin === true);

/**
 * One sending of a version at a time, across servers: a send claims the minute it starts in and the next one
 * (reminder_logs, atomic), so two Sends — a double-click, or an administrator's Send and the automatic one — less than
 * a minute apart always share a key and only one of them goes.
 */
const SEND_WINDOW_MS = 60_000;
export const SEND_CLAIM_KEYS = (id: string, at: Date): [string, string] => {
  const w = Math.floor(at.getTime() / SEND_WINDOW_MS);
  return [`np:mr:sendv:${id}:${w}`, `np:mr:sendv:${id}:${w + 1}`];
};

/** Bumped when the PDF's layout changes, so every cached PDF is made again. */
const PDF_LAYOUT = 1;

export function createManagementService(deps: ManagementServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const langOf = async (userId: string | null): Promise<TemplateLang> => (userId && deps.langOf ? deps.langOf(userId).catch(() => 'en' as const) : 'en');
  const distribution = createDistribution({
    store,
    langOf: (id) => langOf(id),
    ...(deps.appUrl !== undefined ? { appUrl: deps.appUrl } : {}),
    ...(deps.mail ? { mail: deps.mail } : {}),
    ...(deps.emailOptions ? { emailOptions: deps.emailOptions } : {}),
    ...(deps.notify ? { notify: deps.notify } : {}),
    ...(deps.logger ? { logger: deps.logger } : {}),
  });

  // ---------------------------------------------------------------- access

  async function context(v: ReportViewer): Promise<Ctx> {
    if (isClientRoles(v.roles)) throw notFound();
    const facts = await store.viewerFacts(v.id);
    return { viewer: v, admin: isEffectiveAdmin(v), managerCompanyIds: facts.managerCompanyIds };
  }

  /** The scope's list lets this person read it (the same rule as sending: see namedWithAccess). */
  async function sees(ctx: Ctx, scopeKey: string, dist: Distribution): Promise<boolean> {
    if (ctx.admin) return true;
    const company = companyOfScope(scopeKey);
    const rows = dist.filter((d) => d.scopeKey === scopeKey);
    // A company's Managers, when its list says so (never on "All companies").
    if (company && ctx.managerCompanyIds.includes(company) && rows.some((d) => d.kind === 'MANAGERS')) return true;
    if (!rows.some((d) => d.kind === 'USER' && d.userId === ctx.viewer.id)) return false;
    return (await namedWithAccess(store, company, [ctx.viewer.id])).has(ctx.viewer.id);
  }

  async function openRow(v: ReportViewer, id: string): Promise<{ ctx: Ctx; m: ManagementRow }> {
    const ctx = await context(v);
    const m = await store.managementReport(id);
    if (!m) throw notFound();
    if (!ctx.admin && !(await sees(ctx, m.scopeKey, (await store.distribution(m.scopeKey)).map((d) => ({ ...d, scopeKey: m.scopeKey }))))) throw notFound();
    return { ctx, m };
  }

  /** Administrators only (403); a client or someone who can't see it gets 404 first. */
  async function openAsAdmin(v: ReportViewer, id: string) {
    const o = await openRow(v, id);
    if (!o.ctx.admin) throw new ForbiddenError();
    return o;
  }

  function assertAdmin(v: ReportViewer) {
    if (isClientRoles(v.roles)) throw notFound();
    if (!isEffectiveAdmin(v)) throw new ForbiddenError();
  }

  async function audit(e: Omit<ManagementAudit, 'module'>) {
    try {
      await deps.audit?.({ ...e, module: MODULE });
    } catch {
      // The build is kept; a missing audit line is logged by the audit service itself.
    }
  }

  // ---------------------------------------------------------------- scopes

  /** `all`, or `company:<id>` of an active company: its name and company (404 otherwise). */
  async function scopeOf(scopeKey: string): Promise<{ name: string; companyId: string | null }> {
    if (scopeKey === ALL_SCOPE) return { name: 'All companies', companyId: null };
    const id = companyOfScope(scopeKey);
    const c = id ? (await store.companies()).find((x) => x.id === id && x.active) : undefined;
    if (!c) throw new NotFoundError('That company doesn’t exist or isn’t active.');
    return { name: c.name, companyId: c.id };
  }

  /** Each report of a month with the scopes it belongs to (only active companies' scopes). */
  async function scoped(rows: ReportRow[]): Promise<Array<{ r: ReportRow; scopes: string[] }>> {
    if (!rows.length) return [];
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => !!x))];
    const departmentIds = [...new Set(rows.map((r) => r.departmentId).filter((x): x is string => !!x))];
    const [companies, projects, departments] = await Promise.all([store.companies(), store.projects(projectIds), store.departments(departmentIds)]);
    const active = new Set(companies.filter((c) => c.active).map((c) => c.id));
    const projectCompanies = new Map(projects.map((p) => [p.id, p.companyIds.filter((c) => active.has(c))]));
    const departmentScope = new Map(departments.map((d) => [d.id, d.companyId && active.has(d.companyId) ? d.companyId : null]));
    // A company-only department of an inactive company is not shared: it is in "All companies" only, like a shared one.
    return rows.map((r) => ({ r, scopes: scopesOf(r, projectCompanies, departmentScope) }));
  }

  async function reportsIn(scopeKey: string, month: string): Promise<ReportRow[]> {
    return (await scoped(await store.reports({ month }))).filter((x) => x.scopes.includes(scopeKey)).map((x) => x.r);
  }

  // ---------------------------------------------------------------- building

  /** May the AI's wording be used for this build at all: someone to count it against, and AI switched on? */
  async function aiAllowed(requester: string | null): Promise<boolean> {
    if (!requester || !deps.ai) return false;
    return deps.ai.ready().catch(() => false);
  }

  /**
   * The summary to start with: the cached AI one for these facts and language — only when the AI's wording may be used
   * now (a requester and AI on; otherwise a cached answer would be marked "Prepared with AI" with AI off) — else the
   * plain one.
   */
  async function startingSummary(content: ManagementContent, lang: TemplateLang, requester: string | null): Promise<{ facts: SummaryFacts; hash: string; summary: ManagementSummary; source: SummarySourceValue }> {
    const facts = summaryFacts(content);
    const hash = summaryHash(facts, lang);
    const cached = (await aiAllowed(requester)) ? ((await store.summaryCache(hash).catch(() => null)) as ManagementSummary | null) : null;
    if (cached && typeof cached === 'object' && Array.isArray(cached.highlights)) return { facts, hash, summary: cached, source: 'ai' };
    return { facts, hash, summary: plainSummary(facts, lang), source: 'plain' };
  }

  /** Ask for the AI's wording (never fails the build: AI off, no requester or a refused job leave the plain summary). */
  async function queueSummary(m: ManagementRow, facts: SummaryFacts, hash: string, lang: TemplateLang, requester: string | null): Promise<void> {
    if (!requester || !deps.ai || !deps.jobs) return;
    try {
      if (!(await deps.ai.ready())) return;
      const input: SummaryJobInput = { facts, lang, hash };
      await deps.jobs.enqueue({ kind: MONTHLY_SUMMARY_JOB, subjectId: m.id, requestedById: requester, input: input as unknown as Record<string, unknown> });
    } catch (err) {
      deps.logger?.error('Monthly reports: the AI summary couldn’t be asked for; the plain summary is kept', { err, managementReportId: m.id });
    }
  }

  async function make(
    scopeKey: string,
    month: string,
    reports: ReportRow[],
    by: { userId: string | null; auto: boolean; requester: string | null; lang: TemplateLang; today: string; ip?: string | null },
  ): Promise<ManagementRow | null> {
    const scope = await scopeOf(scopeKey);
    const today = by.today;
    const lastMonth = (await reportsIn(scopeKey, prevMonth(month))).filter((r) => r.status === 'APPROVED');
    const targets = await store.targetCompanies([...new Set([...reports, ...lastMonth].map((r) => r.targetKey))]);
    const content = buildContent(scopeKey, month, reports, lastMonth, { scope: scope.name, targets: new Map([...targets].map(([k, t]) => [k, t.name])), today });
    const start = await startingSummary(content, by.lang, by.requester);
    const row = await store.createManagement(
      {
        scopeKey,
        companyId: scope.companyId,
        month,
        content,
        summary: start.summary,
        summarySource: start.source,
        summaryLang: by.lang,
        inputsHash: inputsHash(reports),
        builtById: by.userId,
        builtAuto: by.auto,
      },
      { onlyIfChanged: by.auto },
    );
    if (!row) return null;
    if (start.source === 'plain') await queueSummary(row, start.facts, start.hash, by.lang, by.requester);
    await audit({ userId: by.userId, ip: by.ip ?? null, action: 'management.build', entityId: row.id, newValue: { scopeKey, month, version: row.version, auto: by.auto, approved: content.cover.approved, missing: content.cover.missing } });
    return row;
  }

  /** An administrator's Build: always a new version, in their language (409 when the scope has no report that month). */
  async function build(v: ReportViewer, scopeKey: string, month: string, lang?: TemplateLang) {
    assertAdmin(v);
    if (!MONTH.test(month)) throw new ValidationError('Choose a month.');
    await scopeOf(scopeKey);
    const reports = await reportsIn(scopeKey, month);
    if (!reports.length) throw new ConflictError('There are no monthly reports for this month to put together.', 'NOTHING_TO_CONSOLIDATE');
    const l = lang ?? (await langOf(v.id));
    const row = await make(scopeKey, month, reports, { userId: v.id, auto: false, requester: v.id, lang: l, today: todayKey(deps.zone, now()), ip: v.ip ?? null });
    return get(v, row!.id);
  }

  /** A report that was approved, was reopened and isn't approved again yet (a consolidated version now would list it as missing). */
  const awaitingReapproval = (r: ReportRow) => r.reopenCount > 0 && r.status !== 'APPROVED';

  /**
   * The automatic build, run by the cycle sweep with today's day (site time zone), for every scope with automatic
   * building on:
   * - last month: once all its reports are approved, or from its consolidation day with whatever is approved — but,
   *   once it has a version, not while a reopened report waits to be approved again (no in-between version);
   * - an earlier month (up to LOOK_BACK_MONTHS back) that already has a version: again once a report of it was
   *   approved after that version and none waits to be approved again (a report reopened months later);
   * each only when what it is made from changed since its newest version. Reads: the versions of those months (no
   * content), then their reports, one query each.
   */
  async function autoRun(today: string): Promise<BuiltReport[]> {
    const last = prevMonth(today.slice(0, 7));
    const earlier: string[] = [];
    for (let m = prevMonth(last), i = 2; i <= LOOK_BACK_MONTHS; i++, m = prevMonth(m)) earlier.push(m);
    const newest = new Map<string, ManagementHead>();
    for (const h of await store.managementHeads([last, ...earlier])) {
      const k = `${h.scopeKey}|${h.month}`;
      if (!newest.has(k) || newest.get(k)!.version < h.version) newest.set(k, h);
    }
    const consolidated = new Set([...newest.values()].map((h) => h.month));
    const months = [last, ...earlier.filter((m) => consolidated.has(m))];
    const all = await scoped(await store.reports({ months }));
    if (!all.length) return [];
    const admins = new Set(await store.activeAdminIds());
    const settingsOf = new Map<string, ScopeSettingsRow>();
    const scopeOrder = (a: string, b: string) => (a === ALL_SCOPE ? 1 : b === ALL_SCOPE ? -1 : a.localeCompare(b));
    const built: BuiltReport[] = [];
    for (const month of months) {
      const ofMonth = all.filter((x) => x.r.month === month);
      for (const scopeKey of [...new Set(ofMonth.flatMap((x) => x.scopes))].sort(scopeOrder)) {
        try {
          const head = newest.get(`${scopeKey}|${month}`);
          // An earlier month is looked at again only when it already has a version.
          if (month !== last && !head) continue;
          if (!settingsOf.has(scopeKey)) settingsOf.set(scopeKey, (await store.settings(scopeKey)) ?? { scopeKey, ...DEFAULT_SETTINGS });
          const settings = settingsOf.get(scopeKey)!;
          if (!settings.autoBuild) continue;
          const reports = ofMonth.filter((x) => x.scopes.includes(scopeKey)).map((x) => x.r);
          if (head && reports.some(awaitingReapproval)) continue;
          if (month === last) {
            const day = `${nextMonth(month)}-${String(settings.consolidationDay).padStart(2, '0')}`;
            if (!reports.every((r) => r.status === 'APPROVED') && today < day) continue;
          } else if (!reports.some((r) => r.status === 'APPROVED' && !!r.approvedAt && r.approvedAt.getTime() > head!.createdAt.getTime())) continue;
          if (head && head.inputsHash === inputsHash(reports)) continue;
          // AI only when "Add the AI summary to automatic builds" is on (off by default), for the administrator who
          // switched it on (it counts against their limits) while they still are one. Otherwise plain: no AI job and no
          // cached AI wording. The language: theirs, else that of the administrator who switched automatic building on.
          const requester = settings.autoAi && settings.autoAiById && admins.has(settings.autoAiById) ? settings.autoAiById : null;
          const row = await make(scopeKey, month, reports, { userId: null, auto: true, requester, lang: await langOf(requester ?? settings.autoById), today });
          if (row) built.push({ id: row.id, scopeKey, month, version: row.version });
        } catch (err) {
          deps.logger?.error('Monthly reports: a consolidated report couldn’t be built', { err, scopeKey, month });
        }
      }
    }
    await autoSend(today, last, settingsOf);
    return built;
  }

  /**
   * Automatic sending (off by default for each scope): last month's newest version, once per scope and month (claimed
   * in reminder_logs), on or after the scope's consolidation day. A later version is sent only by an administrator's
   * Send, and nothing goes when an administrator already sent the newest version. Not claimed while nobody is on the
   * list, so it goes once someone is added. Never before the company's working day starts (`workStart`, its
   * notification hours): a run at 00:30 on the consolidation day leaves it for a run after the start.
   */
  async function autoSend(today: string, month: string, settingsOf: Map<string, ScopeSettingsRow>): Promise<void> {
    if (!deps.claimKey) return;
    const newest = new Map<string, ManagementHead>();
    for (const h of await store.managementHeads([month])) if (!newest.has(h.scopeKey) || newest.get(h.scopeKey)!.version < h.version) newest.set(h.scopeKey, h);
    for (const [scopeKey, head] of newest) {
      try {
        if (!settingsOf.has(scopeKey)) settingsOf.set(scopeKey, (await store.settings(scopeKey)) ?? { scopeKey, ...DEFAULT_SETTINGS });
        const settings = settingsOf.get(scopeKey)!;
        if (!settings.autoSend) continue;
        if (today < `${nextMonth(month)}-${String(settings.consolidationDay).padStart(2, '0')}`) continue;
        const scope = await scopeOf(scopeKey);
        if (deps.workStart && zonedClock(now(), deps.zone).minutes < minutesOf(await deps.workStart(scope.companyId))) continue;
        const people = await distribution.recipients(scopeKey, scope.companyId);
        if (!people.length) continue;
        if (!(await deps.claimKey(AUTO_SEND_KEY(scopeKey, month)))) continue;
        // An administrator already sent this version: the automatic sending is done (no second email).
        if ((await store.sends(head.id)).length) continue;
        // An administrator's Send of it is going out this very moment.
        if (!(await claimSend(head.id))) continue;
        const m = await store.managementReport(head.id);
        if (!m) continue;
        const out = await distribution.deliver(m, scope, people, { userId: null, auto: true });
        await audit({ userId: null, ip: null, action: 'management.send', entityId: m.id, newValue: { scopeKey, month, version: m.version, auto: true, recipients: out.recipients, emailed: out.emailed, failed: out.failed } });
      } catch (err) {
        deps.logger?.error('Monthly reports: a consolidated report couldn’t be sent automatically', { err, scopeKey, month });
      }
    }
  }

  // ---------------------------------------------------------------- sending and the PDF

  /** The claim of one sending of a version (see SEND_CLAIM_KEYS). No claimKey wired (some tests): always free. */
  async function claimSend(id: string): Promise<boolean> {
    if (!deps.claimKey) return true;
    for (const key of SEND_CLAIM_KEYS(id, now())) if (!(await deps.claimKey(key))) return false;
    return true;
  }

  /** An administrator's "Send to management": this version, to everyone on its scope's list (409 when nobody is). */
  async function send(v: ReportViewer, id: string): Promise<SendResult> {
    const { m } = await openAsAdmin(v, id);
    const scope = await scopeOf(m.scopeKey);
    const people = await distribution.recipients(m.scopeKey, scope.companyId);
    if (!people.length) throw new ConflictError('Nobody is on this report’s distribution list yet. Add people in its settings first.', 'NO_RECIPIENTS');
    if (!(await claimSend(m.id))) throw new ConflictError('This version was sent a moment ago. Wait a minute before sending it again.', 'ALREADY_SENT');
    const out = await distribution.deliver(m, scope, people, { userId: v.id, auto: false });
    await audit({ userId: v.id, ip: v.ip ?? null, action: 'management.send', entityId: m.id, newValue: { scopeKey: m.scopeKey, month: m.month, version: m.version, auto: false, recipients: out.recipients, emailed: out.emailed, failed: out.failed } });
    return out;
  }

  /**
   * The PDF, for whoever may see the report (404 otherwise). Cached in the private folder as
   * pdf/<id>-<fingerprint>.pdf: the fingerprint covers what can change (the summary, its language, the brand, the
   * layout), so an edited or regenerated summary makes a new file and the old one is removed — a stale PDF is never
   * served. The content of a version never changes.
   */
  async function pdf(v: ReportViewer, id: string): Promise<{ pdf: Buffer; fileName: string }> {
    const { m } = await openRow(v, id);
    const content = m.content as ManagementContent;
    const brand = deps.pdfBrand ? await deps.pdfBrand(m.companyId).catch(() => null) : null;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ layout: PDF_LAYOUT, summary: m.summary, source: m.summarySource, ai: aiMarked(m), lang: m.summaryLang, company: brand?.companyName ?? null, logo: brand?.logo ? createHash('sha256').update(brand.logo).digest('hex') : null }))
      .digest('hex')
      .slice(0, 16);
    const key = pdfCacheKey(m.id, fingerprint);
    const fileName = pagePdfFileName(`Management report ${content.cover.scopeName} v${m.version}`, m.month);
    if (deps.files && m.pdfKey === key) {
      try {
        return { pdf: await deps.files.read(key), fileName };
      } catch {
        // Gone from the folder: made again below.
      }
    }
    const file = managementReportPdf(content, summaryOf(m), {
      lang: m.summaryLang,
      companyName: brand?.companyName ?? null,
      logo: brand?.logo ?? null,
      builtAt: m.createdAt,
      version: m.version,
      figuresAt: content.cover.builtOn,
      aiMarked: aiMarked(m),
      timeZone: deps.zone,
    });
    if (deps.files) {
      try {
        await deps.files.put(key, file);
        await store.setManagementPdfKey(m.id, key);
        if (m.pdfKey && m.pdfKey !== key) await deps.files.remove(m.pdfKey);
      } catch (err) {
        deps.logger?.error('Monthly reports: a management report PDF couldn’t be cached', { err, managementReportId: m.id });
      }
    }
    return { pdf: file, fileName };
  }

  // ---------------------------------------------------------------- reading

  async function names(ids: (string | null)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    return new Map((list.length ? await store.people(list) : []).map((p) => [p.id, p.name]));
  }

  function meta(m: ManagementRow) {
    const c = (m.content as ManagementContent | null)?.cover;
    return {
      id: m.id,
      scopeKey: m.scopeKey,
      scopeName: c?.scopeName ?? '',
      companyId: m.companyId,
      month: m.month,
      version: m.version,
      builtAt: m.createdAt.toISOString(),
      builtAuto: m.builtAuto,
      builtById: m.builtById,
      summarySource: m.summarySource,
      summaryLang: m.summaryLang,
      aiMarked: aiMarked(m),
      reports: c?.reports ?? 0,
      approved: c?.approved ?? 0,
      missing: c?.missing ?? 0,
    };
  }

  async function get(v: ReportViewer, id: string) {
    const { ctx, m } = await openRow(v, id);
    const all = await store.managementReports({ scopeKeys: [m.scopeKey], month: m.month });
    const sends = await store.sends(m.id);
    const by = await names([m.builtById, ...sends.map((s) => s.sentById)]);
    // Administrators: how many people "Send to management" would reach now (the same list send() uses), for its confirm.
    const recipientCount = ctx.admin ? (await distribution.recipients(m.scopeKey, companyOfScope(m.scopeKey))).length : null;
    return {
      ...(recipientCount !== null ? { recipientCount } : {}),
      ...meta(m),
      builtBy: m.builtById ? (by.get(m.builtById) ?? 'Removed person') : null,
      newestVersion: all[0]?.version ?? m.version,
      content: m.content as ManagementContent,
      summary: m.summary,
      sends: sends.map((s) => ({ sentAt: s.sentAt.toISOString(), by: s.sentById ? (by.get(s.sentById) ?? 'Removed person') : null, auto: s.auto, recipients: s.recipients, version: s.version })),
      can: { edit: ctx.admin, build: ctx.admin, send: ctx.admin },
    };
  }

  /** The newest version of each scope and month this person may see. */
  async function list(v: ReportViewer, q: { month?: string } = {}) {
    const ctx = await context(v);
    const dist = ctx.admin ? [] : await store.allDistribution();
    let scopeKeys: string[] | undefined;
    if (!ctx.admin) {
      scopeKeys = [];
      for (const k of new Set(dist.map((x) => x.scopeKey))) if (await sees(ctx, k, dist)) scopeKeys.push(k);
    }
    if (scopeKeys && !scopeKeys.length) return [];
    // A picked company: its own consolidated report only ('All companies' mixes them, so it waits for 'All my companies').
    const picked = v.pick ? [`company:${v.pick}`] : null;
    const wanted = picked ? (scopeKeys ? scopeKeys.filter((k) => picked.includes(k)) : picked) : scopeKeys;
    if (wanted && !wanted.length) return [];
    const rows = await store.managementReports({ ...(wanted ? { scopeKeys: wanted } : {}), ...(q.month && MONTH.test(q.month) ? { month: q.month } : {}) });
    const newest = new Map<string, { row: ManagementRow; versions: number }>();
    for (const r of rows) {
      const k = `${r.scopeKey}|${r.month}`;
      const cur = newest.get(k);
      if (!cur) newest.set(k, { row: r, versions: 1 });
      else {
        cur.versions += 1;
        if (r.version > cur.row.version) cur.row = r;
      }
    }
    return [...newest.values()].map(({ row, versions }) => ({ ...meta(row), versions }));
  }

  async function versions(v: ReportViewer, id: string) {
    const { m } = await openRow(v, id);
    return (await store.managementReports({ scopeKeys: [m.scopeKey], month: m.month })).map(meta);
  }

  // ---------------------------------------------------------------- the summary

  async function editSummary(v: ReportViewer, id: string, input: unknown) {
    const { m } = await openAsAdmin(v, id);
    const facts = summaryFacts(m.content as ManagementContent);
    const summary = checkEditedSummary(input, facts);
    const aiOrigin = aiMarked(m);
    const done = await store.updateManagementSummary(m.id, {}, { summary: { ...summary, aiOrigin }, summarySource: 'edited', summaryLang: m.summaryLang });
    if (!done) throw notFound();
    await audit({ userId: v.id, ip: v.ip ?? null, action: 'management.summary.edit', entityId: m.id, newValue: { summarySource: 'edited', aiOrigin }, oldValue: { summarySource: m.summarySource } });
    return get(v, id);
  }

  /** Written again in a language: the plain (or cached) summary at once, the AI's wording as a new job. */
  async function regenerate(v: ReportViewer, id: string, lang: TemplateLang) {
    const { m } = await openAsAdmin(v, id);
    await deps.jobs?.cancel?.(MONTHLY_SUMMARY_JOB, m.id)?.catch(() => undefined);
    const start = await startingSummary(m.content as ManagementContent, lang, v.id);
    const done = await store.updateManagementSummary(m.id, {}, { summary: start.summary, summarySource: start.source, summaryLang: lang });
    if (!done) throw notFound();
    if (start.source === 'plain') await queueSummary(done, start.facts, start.hash, lang, v.id);
    await audit({ userId: v.id, ip: v.ip ?? null, action: 'management.summary.regenerate', entityId: m.id, newValue: { lang } });
    return get(v, id);
  }

  /** The `monthly-summary` AI job: the AI's wording, checked item by item; kept only over the plain summary of its language. */
  const summaryJob: AiJobHandler = {
    async run(job: AiJobRecord, signal) {
      if (!deps.ai) throw new UnusableSummaryError();
      const input = job.input as unknown as SummaryJobInput;
      const text = await deps.ai.chat(
        { system: summarySystem(input.lang), prompt: summaryFactsText(input.facts), maxTokens: 2500, json: true, schema: SUMMARY_SCHEMA, signal, idempotencyKey: `tasks-monthly-summary-${job.id}`, background: true, feature: 'Monthly reports' },
        { userId: job.requestedById },
      );
      const { summary, aiParts } = acceptSummary(parseJsonObject(text), input.facts, input.lang);
      if (aiParts === 0) throw new UnusableSummaryError();
      return { summary, aiParts };
    },
    async save(job: AiJobRecord, result: unknown) {
      const input = job.input as unknown as SummaryJobInput;
      const { summary } = result as { summary: ManagementSummary };
      await store.saveSummaryCache(input.hash, input.lang, summary).catch((err) => deps.logger?.error('Monthly reports: the AI summary couldn’t be cached', { err }));
      // Never over an administrator's edit, a newer regeneration in another language, or an AI summary already there.
      const done = await store.updateManagementSummary(job.subjectId, { sources: ['plain'], lang: input.lang }, { summary, summarySource: 'ai', summaryLang: input.lang });
      return { outcome: done ? 'SAVED' : 'DISCARDED' };
    },
    describe(err: unknown): AiJobError {
      if (err instanceof HttpError) return { message: err.message, code: err.code, status: err.status };
      return { message: 'The AI couldn’t write the summary this time. The plain summary is shown.', code: null, status: 500 };
    },
  };

  return { build, autoRun, list, get, versions, editSummary, regenerate, send, pdf, summaryJob };
}

export type ManagementService = ReturnType<typeof createManagementService>;
