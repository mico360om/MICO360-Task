import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { todayKey } from '../../lib/due-date';
import { isEffectiveAdmin } from '../auth/manager-view';
import { isClientRoles } from '../clients/client-kind';
import { prevMonth } from '../kpis/kpi-defs';
import { checkTrainingUpload, trainingFileHeaders, type TrainingUpload } from '../training/training-files';
import { figuresMode } from './cycle-rules';
import { trendSeries } from './compare-rules';
import { figuresNote, stripFigures, type FiguresNote, type FiguresSource, type ReportFigures } from './report-figures';
import type { ReportFileStore } from './report-files';
import type { AssignmentRow, ReportChange, ReportEventData, ReportEventRow, ReportFileRow, ReportRow, ReportStatusValue, ReportStore, TargetCompany } from './report-store';
import { MONTHLY_REPORT_APPROVED, MONTHLY_REPORT_REOPENED, MONTHLY_REPORT_RETURNED, MONTHLY_REPORT_SUBMITTED, monthName, reportNotice, type ReportNoticeType } from './report-words';
import { allowed, approvalGate, commentMovesToReview, nextStatus, OWED, showsOverdue, type Action, type Who } from './status-rules';
import { checkAnswers, LIMITS, missingRequired, type TemplateSection } from './template-rules';
import { MODULE, type AuditEntry } from './setup-service';

/**
 * Monthly reports (design §7): one report — who may see it, what it shows and how it moves.
 *
 * Who sees a report: the effective administrator (Manager View off), the current SUBMITTERs and REVIEWERs of its
 * assignment, and — when the assignment says so — the company Managers of the target's (main) company, who then act
 * as reviewers (never for a shared department). Everyone else gets 404 on every route (the report, its files, its
 * history and its trends), so nobody learns a report exists.
 *
 * Writing: one person at a time holds the report's 5-minute lock (renewed by each save); a save names the copy it
 * was made on (`version`) and is refused when someone saved a newer one. Autosaves are not audited and leave one
 * SAVED event per person per 30 minutes (the last one is brought up to date).
 *
 * Figures: worked out again on every read until the report is approved (and stored with each save and
 * submission, for the consolidated report); approval freezes them.
 */

export interface ReportViewer {
  id: string;
  roles: readonly string[];
  managerView?: boolean;
  /** The company picked in the top bar (already checked): it narrows the lists only, never opening one report. */
  pick?: string;
  ip?: string | null;
}

export interface ReportNoticeOut {
  userId: string;
  type: ReportNoticeType;
  title: string;
  body: string;
  entityType: 'monthly-report';
  entityId: string;
  projectId: string | null;
}

export interface ReportServiceDeps {
  store: ReportStore;
  figures: FiguresSource;
  files: ReportFileStore;
  /** The site's time zone (COMPANY_TIMEZONE): today, and which month is still running. */
  zone: string;
  now?: () => Date;
  notify?: (n: ReportNoticeOut, opts?: Record<string, never>) => Promise<unknown>;
  audit?: (e: AuditEntry) => Promise<unknown>;
}

export type ListScope = 'mine' | 'review' | 'all';
export type ReportAction = 'submit' | 'recall' | 'startReview' | 'return' | 'approve' | 'reopen';

export const LOCK_MS = 5 * 60_000;
export const SAVED_EVENT_MERGE_MS = 30 * 60_000;
export const REASON = { min: 3, max: 2000 } as const;
export const COMMENT_MAX = 2000;
export const RETURN_COMMENTS_MAX = 50;
export const TREND_MONTHS = 12;
export const REMOVED_PERSON = 'Removed person';
/** The label of an event the system wrote itself (the cycle sweep opening a month). */
export const SYSTEM_ACTOR = 'Automatic';

const WAITING: readonly ReportStatusValue[] = ['SUBMITTED', 'UNDER_REVIEW'];
/** Submit, return and approve name the copy they were made on (the report's version): these words when it moved on. */
const STALE_WORDS = 'This report changed since you opened it. Reload it to read the latest copy, then try again.';
const NEEDS_VERSION: readonly ReportAction[] = ['submit', 'return', 'approve'];

/** The refusal when an action doesn't fit the report's status (409). */
const STATUS_WORDS: Record<Action, string> = {
  save: 'This report can’t be changed now.',
  submit: 'This report can’t be submitted now.',
  recall: 'Only a submitted report can be recalled.',
  startReview: 'Only a submitted report can be taken into review.',
  comment: 'This report can’t take comments now.',
  return: 'Only a report waiting for review can be returned.',
  approve: 'Only a report waiting for review can be approved.',
  reopen: 'Only an approved report can be reopened.',
};

/** The refusal when this person may not take the action (403; they can see the report). */
const FORBIDDEN_WORDS: Record<Action, string> = {
  save: 'Only the people who write this report can change it.',
  submit: 'Only the people who write this report can submit it.',
  recall: 'Only the people who write this report can recall it.',
  startReview: 'Only the report’s reviewers can take it into review.',
  comment: 'You can’t comment on this report.',
  return: 'Only the report’s reviewers can return it.',
  approve: 'Only the report’s reviewers can approve it.',
  reopen: 'Only an administrator can reopen an approved report.',
};

interface Access {
  admin: boolean;
  submitter: boolean;
  reviewer: boolean;
  trainingManager: boolean;
}

interface Ctx {
  viewer: ReportViewer;
  admin: boolean;
  managerCompanyIds: string[];
  trainingManager: boolean;
}

interface Opened {
  r: ReportRow;
  access: Access;
  assignment: AssignmentRow;
  target: TargetCompany | undefined;
  ctx: Ctx;
}

/** Figures worked out less than this long ago are reused (reading and autosave). */
export const FIGURES_REUSE_MS = 5 * 60 * 1000;

/** JSON with keys in a fixed order (the database may store an object's keys in another order). */
function stableJson(x: unknown): string {
  return JSON.stringify(x, (_k, val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val) ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : val,
  );
}

const notFound = () => new NotFoundError('That report doesn’t exist.');
const fileFields = (s: TemplateSection[]) => s.flatMap((x) => x.fields).filter((f) => f.type === 'FILE');
const fieldIds = (s: TemplateSection[]) => new Set(s.flatMap((x) => x.fields.map((f) => f.id)));

export function createReportService(deps: ReportServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const today = (at: Date) => todayKey(deps.zone, at);

  // ---------------------------------------------------------------- access

  async function context(v: ReportViewer): Promise<Ctx> {
    if (isClientRoles(v.roles)) throw notFound();
    const facts = await store.viewerFacts(v.id);
    return { viewer: v, admin: isEffectiveAdmin(v), managerCompanyIds: facts.managerCompanyIds, trainingManager: facts.trainingManager };
  }

  /** This person's part in a report of this assignment and target (null: they may not see it). */
  function accessOf(ctx: Ctx, a: AssignmentRow | undefined, target: TargetCompany | undefined): Access | null {
    const id = ctx.viewer.id;
    const submitter = !!a && a.submitterIds.includes(id);
    const named = !!a && a.reviewerIds.includes(id);
    const viaManagers = !!a && a.reviewManagers && !!target && !target.shared && !!target.companyId && ctx.managerCompanyIds.includes(target.companyId);
    const reviewer = named || viaManagers;
    if (!ctx.admin && !submitter && !reviewer) return null;
    return { admin: ctx.admin, submitter, reviewer, trainingManager: ctx.trainingManager };
  }

  async function open(v: ReportViewer, id: string, ctxIn?: Ctx): Promise<Opened> {
    const ctx = ctxIn ?? (await context(v));
    const r = await store.report(id);
    if (!r) throw notFound();
    const [assignment, targets] = await Promise.all([store.assignment(r.assignmentId), store.targetCompanies([r.targetKey])]);
    const target = targets.get(r.targetKey);
    const access = accessOf(ctx, assignment ?? undefined, target);
    if (!access || !assignment) throw notFound();
    return { r, access, assignment, target, ctx };
  }

  const whoOf = (o: Opened): Who => ({ admin: o.access.admin, submitter: o.access.submitter, reviewer: o.access.reviewer, isOwnSubmission: !!o.r.submittedById && o.r.submittedById === o.ctx.viewer.id });

  function mayDo(o: Opened, action: Action): ReportStatusValue {
    if (!allowed(action, whoOf(o))) {
      if (action === 'approve' && (o.access.reviewer || o.access.admin) && whoOf(o).isOwnSubmission) throw new ForbiddenError('You submitted this report, so someone else must approve it.');
      throw new ForbiddenError(FORBIDDEN_WORDS[action]);
    }
    const next = nextStatus(o.r.status, action);
    if (!next) throw new ConflictError(STATUS_WORDS[action], 'REPORT_STATUS');
    return next;
  }

  // ---------------------------------------------------------------- helpers

  async function nameOf(ids: (string | null)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    return new Map((list.length ? await store.people(list) : []).map((p) => [p.id, p.name]));
  }

  async function audit(v: ReportViewer, action: string, entityId: string, newValue?: unknown, oldValue?: unknown) {
    try {
      await deps.audit?.({ userId: v.id, ip: v.ip ?? null, module: MODULE, action, entityId, ...(newValue !== undefined ? { newValue } : {}), ...(oldValue !== undefined ? { oldValue } : {}) });
    } catch {
      // The change is saved; a missing audit line is logged by the audit service itself.
    }
  }

  /** The figures as they are now (null when they can't be worked out: the report keeps what it had). */
  async function freshFigures(r: ReportRow, at: Date): Promise<ReportFigures | null> {
    const mode = figuresMode(r.month, today(at));
    try {
      if (r.kind === 'PROJECT' && r.projectId) return await deps.figures.projectMonth(r.projectId, r.month, mode, at);
      if (r.kind === 'DEPARTMENT' && r.departmentId) return await deps.figures.departmentMonth(r.departmentId, r.month, mode, at);
    } catch {
      // A figure that can't be read never stops a report being read or written.
    }
    return null;
  }

  const figuresChange = (f: ReportFigures | null, at: Date): ReportChange => (f ? { figures: f, figuresAt: at } : {});

  /**
   * The figures to show or store now, without working them out twice: final figures stay; figures worked out less
   * than 5 minutes ago are reused; otherwise they are worked out again, and `change` is empty when nothing moved.
   */
  async function currentFigures(r: ReportRow, at: Date): Promise<{ figures: ReportFigures | null; figuresAt: Date | null; change: ReportChange }> {
    const stored = (r.figures as ReportFigures | null) ?? null;
    if (r.figuresFinal) return { figures: stored, figuresAt: r.figuresAt, change: {} };
    if (stored && r.figuresAt && at.getTime() - r.figuresAt.getTime() < FIGURES_REUSE_MS) return { figures: stored, figuresAt: r.figuresAt, change: {} };
    const fresh = await freshFigures(r, at);
    if (!fresh) return { figures: stored, figuresAt: r.figuresAt, change: {} };
    // Unchanged: shown as worked out now, nothing written.
    if (stored && stableJson(fresh) === stableJson(stored)) return { figures: stored, figuresAt: at, change: {} };
    return { figures: fresh, figuresAt: at, change: { figures: fresh, figuresAt: at } };
  }

  async function lockError(r: ReportRow): Promise<ConflictError> {
    const names = await nameOf([r.lockedById]);
    const name = (r.lockedById && names.get(r.lockedById)) || REMOVED_PERSON;
    return new ConflictError(`${name} is editing this report right now.`, 'REPORT_LOCKED', { holder: { id: r.lockedById, name }, until: r.lockedUntil?.toISOString() ?? null });
  }

  const heldByOther = (r: ReportRow, me: string, at: Date) => !!r.lockedById && r.lockedById !== me && !!r.lockedUntil && r.lockedUntil.getTime() > at.getTime();

  /** A save on an older copy, or a submit / return / approve of a copy that is no longer the newest (409 REPORT_VERSION). */
  const newerCopy = (action: Action, version: number) =>
    action === 'save'
      ? new ConflictError('Someone saved a newer copy of this report. Open it again to see the changes.', 'REPORT_VERSION', { version })
      : new ConflictError(STALE_WORDS, 'REPORT_VERSION', { version });

  /** Why a guarded write missed: the report is gone, moved on, locked by someone else, or saved meanwhile. */
  async function missed(id: string, me: string, at: Date, action: Action, version?: number): Promise<never> {
    const cur = await store.report(id);
    if (!cur) throw notFound();
    if (!nextStatus(cur.status, action)) throw new ConflictError(STATUS_WORDS[action], 'REPORT_STATUS');
    if (heldByOther(cur, me, at)) throw await lockError(cur);
    if (version !== undefined && cur.version !== version) throw newerCopy(action, cur.version);
    throw new ConflictError('This report changed meanwhile. Open it again and try once more.', 'REPORT_CHANGED');
  }

  /** FILE answers name files of this report only. */
  async function checkFiles(r: ReportRow, answers: Record<string, unknown>): Promise<void> {
    const fields = fileFields(r.structure);
    if (!fields.length) return;
    const own = new Set((await store.files(r.id)).map((f) => f.id));
    for (const f of fields) {
      const ids = answers[f.id];
      if (Array.isArray(ids) && ids.some((x) => !own.has(x as string))) throw new ValidationError(`“${f.label}” can only list files attached to this report.`);
    }
  }

  /** The answers with FILE lists cut to the files that still exist (a removed file leaves its list). */
  function liveAnswers(r: ReportRow, files: ReportFileRow[]): Record<string, unknown> {
    const own = new Set(files.map((f) => f.id));
    const out = { ...r.answers };
    for (const f of fileFields(r.structure)) {
      const ids = out[f.id];
      if (Array.isArray(ids)) out[f.id] = ids.filter((x) => own.has(x as string));
    }
    return out;
  }

  async function noticeTo(userIds: string[], r: ReportRow, type: ReportNoticeType, ctx: { target: string; by?: string; reason?: string }, actorId: string) {
    if (!deps.notify) return;
    const people = await store.people([...new Set(userIds)].filter((u) => u !== actorId));
    const words = reportNotice(type, { target: ctx.target, month: monthName(r.month), ...(ctx.by ? { by: ctx.by } : {}), ...(ctx.reason ? { reason: ctx.reason } : {}) });
    for (const p of people) {
      if (!p.active || p.client) continue;
      await deps
        .notify({ userId: p.id, type, title: words.title, body: words.body, entityType: 'monthly-report', entityId: r.id, projectId: r.kind === 'PROJECT' ? r.projectId : null })
        .catch(() => undefined);
    }
  }

  /** The reviewers a submission goes to: the named ones, and the target company's Managers when the assignment says so. */
  async function reviewersOf(o: Opened): Promise<string[]> {
    const ids = [...o.assignment.reviewerIds];
    if (o.assignment.reviewManagers && o.target && !o.target.shared && o.target.companyId) ids.push(...(await store.companyManagers(o.target.companyId)));
    return [...new Set(ids)];
  }

  // ---------------------------------------------------------------- reading

  async function list(v: ReportViewer, q: { month?: string; status?: ReportStatusValue; scope?: ListScope; projectId?: string } = {}) {
    const ctx = await context(v);
    const assignments = await store.assignments();
    const byId = new Map(assignments.map((a) => [a.id, a]));
    const mayHave = ctx.admin ? null : assignments.filter((a) => a.submitterIds.includes(v.id) || a.reviewerIds.includes(v.id) || (a.reviewManagers && ctx.managerCompanyIds.length > 0)).map((a) => a.id);
    const rows = await store.reports({ ...(mayHave ? { assignmentIds: mayHave } : {}), ...(q.month ? { month: q.month } : {}), ...(q.status ? { status: q.status } : {}), ...(q.projectId ? { targetKeys: [`project:${q.projectId}`] } : {}) });
    const targets = await store.targetCompanies([...new Set(rows.map((r) => r.targetKey))]);
    const day = today(now());
    const scope = q.scope ?? 'all';
    const out = [];
    for (const r of rows) {
      const target = targets.get(r.targetKey);
      const access = accessOf(ctx, byId.get(r.assignmentId), target);
      if (!access) continue;
      // A picked company: only its own targets (a shared department belongs to no one company, so it stays).
      // One project's own list (its page) is that project's whatever is picked.
      if (v.pick && !q.projectId && target && !target.shared && !target.companyIds.includes(v.pick)) continue;
      if (scope === 'mine' && !access.submitter) continue;
      if (scope === 'review' && !(access.reviewer || (access.admin && WAITING.includes(r.status)))) continue;
      out.push({
        id: r.id,
        targetKey: r.targetKey,
        kind: r.kind,
        name: target?.name ?? '',
        month: r.month,
        status: r.status,
        openedOn: r.openedOn,
        dueOn: r.dueOn,
        openedLate: r.openedLate,
        overdue: showsOverdue(r, day),
        submittedAt: r.submittedAt,
        approvedAt: r.approvedAt,
        role: { submitter: access.submitter, reviewer: access.reviewer },
      });
    }
    return out;
  }

  async function get(v: ReportViewer, id: string) {
    const o = await open(v, id);
    const { r } = o;
    const at = now();
    const day = today(at);
    const cur = await currentFigures(r, at);
    const figures = cur.figures;
    if (Object.keys(cur.change).length) await store.updateReport(r.id, { notFinal: true }, cur.change).catch(() => null);
    const note: FiguresNote = figuresNote({ month: r.month, figuresFinal: r.figuresFinal, figuresAt: cur.figuresAt }, figuresMode(r.month, day), day, at);
    const files = await store.files(r.id);
    const events = await store.events(r.id);
    const names = await nameOf([r.lockedById, ...events.map((e) => e.actorId), ...files.map((f) => f.uploadedById)]);

    // Last month's report of the same target, when this person may see it.
    let last: { month: string; answers: Record<string, unknown>; figures: ReportFigures | null } | null = null;
    const [prev] = await store.reports({ targetKeys: [r.targetKey], month: prevMonth(r.month) });
    if (prev) {
      const prevAssignment = prev.assignmentId === r.assignmentId ? o.assignment : await store.assignment(prev.assignmentId);
      if (accessOf(o.ctx, prevAssignment ?? undefined, o.target)) {
        const ids = fieldIds(r.structure);
        last = {
          month: prev.month,
          answers: Object.fromEntries(Object.entries(liveAnswers(prev, await store.files(prev.id))).filter(([k]) => ids.has(k))),
          figures: stripFigures(prev.figures as ReportFigures | null, o.access),
        };
      }
    }

    const who = whoOf(o);
    const can = (a: Action) => allowed(a, who) && nextStatus(r.status, a) !== null;
    const gate = approvalGate(r.month, day);
    // Separation of duties: nobody approves what they submitted (administrators included).
    const approvable = r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW';
    const approveBlockedOwn = approvable && who.isOwnSubmission && (who.admin || who.reviewer);
    let noOtherReviewer = false;
    if (approveBlockedOwn) {
      // Only people who can still sign in count: an inactive named reviewer can't approve anything.
      const named = (await reviewersOf(o)).filter((x) => x !== v.id);
      const activeNamed = named.length ? (await store.people(named)).filter((p) => p.active && !p.client).map((p) => p.id) : [];
      const others = [...activeNamed, ...(await store.activeAdminIds())].filter((x) => x !== v.id);
      noOtherReviewer = others.length === 0;
    }
    const locked = r.lockedById && r.lockedUntil && r.lockedUntil.getTime() > at.getTime() ? { holder: { id: r.lockedById, name: names.get(r.lockedById) ?? REMOVED_PERSON }, until: r.lockedUntil.toISOString(), mine: r.lockedById === v.id } : null;
    const actor = (e: ReportEventRow) => (e.actorId && names.has(e.actorId) ? { id: e.actorId, name: names.get(e.actorId)! } : null);

    return {
      report: {
        id: r.id,
        targetKey: r.targetKey,
        kind: r.kind,
        projectId: r.projectId,
        departmentId: r.departmentId,
        name: o.target?.name ?? '',
        month: r.month,
        status: r.status,
        lang: r.lang,
        openedOn: r.openedOn,
        dueOn: r.dueOn,
        openedLate: r.openedLate,
        overdue: showsOverdue(r, day),
        version: r.version,
        templateVersion: r.templateVersion,
        submittedAt: r.submittedAt,
        submittedById: r.submittedById,
        approvedAt: r.approvedAt,
        approvedById: r.approvedById,
        reopenCount: r.reopenCount,
      },
      structure: r.structure,
      answers: liveAnswers(r, files),
      files: files.map((f) => ({ id: f.id, fieldId: f.fieldId, name: f.name, mime: f.mime, size: f.size, uploadedBy: f.uploadedById ? (names.get(f.uploadedById) ?? REMOVED_PERSON) : REMOVED_PERSON, createdAt: f.createdAt })),
      figures: stripFigures(figures, o.access),
      figuresNote: note,
      last,
      comments: events
        .filter((e) => e.type === 'COMMENT' || e.type === 'RETURNED' || e.type === 'REOPENED')
        .map((e) => ({ id: e.id, type: e.type, fieldId: e.fieldId, body: e.body, at: e.createdAt, by: actor(e), byName: actor(e)?.name ?? REMOVED_PERSON })),
      can: {
        edit: can('save'),
        submit: can('submit'),
        recall: can('recall'),
        startReview: can('startReview'),
        comment: can('comment'),
        return: can('return'),
        approve: can('approve') && gate.ok,
        reopen: can('reopen'),
        approvalOpensOn: gate.ok ? null : gate.opensOn,
        ...(approveBlockedOwn ? { approveBlockedOwn: true } : {}),
        ...(noOtherReviewer ? { noOtherReviewer: true } : {}),
      },
      role: { submitter: o.access.submitter, reviewer: o.access.reviewer, admin: o.access.admin },
      lock: locked,
    };
  }

  async function history(v: ReportViewer, id: string) {
    const o = await open(v, id);
    const events = await store.events(o.r.id);
    const names = await nameOf(events.map((e) => e.actorId));
    return events.map((e) => {
      const name = e.actorId ? names.get(e.actorId) : undefined;
      // An event with no actor is the system's own when it is the opening (or says so); otherwise the person was removed.
      const system = !e.actorId && (e.type === 'OPENED' || (e.meta as { system?: boolean } | null)?.system === true);
      return { id: e.id, type: e.type, at: e.createdAt, actor: e.actorId && name ? { id: e.actorId, name } : null, system, actorName: system ? SYSTEM_ACTOR : (name ?? REMOVED_PERSON), fieldId: e.fieldId, body: e.body, meta: e.meta, version: e.version };
    });
  }

  /** One number per month for 12 months (a field id, or 'auto:<block>.<name>'), from the reports this person may see. */
  async function trends(v: ReportViewer, targetKey: string, key: string) {
    const ctx = await context(v);
    const rows = await store.reports({ targetKeys: [targetKey] });
    if (!rows.length) throw notFound();
    const [targets, assignments] = await Promise.all([store.targetCompanies([targetKey]), store.assignments()]);
    const byId = new Map(assignments.map((a) => [a.id, a]));
    const target = targets.get(targetKey);
    const visible = rows.map((r) => ({ r, access: accessOf(ctx, byId.get(r.assignmentId), target) })).filter((x) => x.access);
    if (!visible.length) throw notFound();
    const latest = visible.map((x) => x.r.month).sort().at(-1)!;
    const months: string[] = [latest];
    while (months.length < TREND_MONTHS) months.unshift(prevMonth(months[0]!));
    const values = trendSeries(
      visible.map(({ r, access }) => ({ month: r.month, answers: r.answers, figures: stripFigures(r.figures as ReportFigures | null, access!) as unknown as Record<string, unknown> | null })),
      key,
      months,
    );
    return { targetKey, name: target?.name ?? '', key, months, values };
  }

  /** The sidebar's question: is this person part of monthly reporting at all? */
  async function access(v: ReportViewer) {
    const ctx = await context(v);
    const assignments = (await store.assignments()).filter((a) => a.active);
    const managerTargets = assignments.filter((a) => a.reviewManagers && ctx.managerCompanyIds.length > 0).flatMap((a) => a.targets.map((t) => t.targetKey));
    const targets = managerTargets.length ? await store.targetCompanies([...new Set(managerTargets)]) : new Map<string, TargetCompany>();
    const submitter = assignments.some((a) => a.submitterIds.includes(v.id));
    const reviewer = assignments.some((a) => a.reviewerIds.includes(v.id) || (a.reviewManagers && a.targets.some((t) => accessOf({ ...ctx, admin: false }, a, targets.get(t.targetKey))?.reviewer)));
    const rows = await store.allDistribution();
    const distribution = rows.some(
      (d) => (d.kind === 'USER' && d.userId === v.id) || (d.kind === 'ADMINS' && ctx.admin) || (d.kind === 'MANAGERS' && d.scopeKey.startsWith('company:') && ctx.managerCompanyIds.includes(d.scopeKey.slice('company:'.length))),
    );
    // The companies whose management report this person runs as their Manager (owner, 26 Dec 2026).
    const manages = ctx.managerCompanyIds.length ? (await store.companies()).filter((c) => c.active && ctx.managerCompanyIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name })) : [];
    return { submitter, reviewer, distribution, admin: ctx.admin, manages };
  }

  // ---------------------------------------------------------------- writing

  /** One SAVED line per person per 30 minutes; a take-over is kept in its meta ({ tookOverFrom }). */
  async function recordSaved(r: ReportRow, v: ReportViewer, at: Date, from?: string): Promise<void> {
    const last = await store.lastEventOf(r.id, v.id, 'SAVED');
    if (last && at.getTime() - last.createdAt.getTime() < SAVED_EVENT_MERGE_MS) {
      const meta = from ? { ...((last.meta as Record<string, unknown> | null) ?? {}), tookOverFrom: from } : undefined;
      await store.updateEvent(last.id, { version: r.version, ...(meta ? { meta } : {}) });
      return;
    }
    await store.addEvent({ reportId: r.id, actorId: v.id, type: 'SAVED', version: r.version, at, ...(from ? { meta: { tookOverFrom: from } } : {}) });
  }

  async function save(v: ReportViewer, id: string, input: { answers: Record<string, unknown>; version: number }) {
    const o = await open(v, id);
    const next = mayDo(o, 'save');
    const checked = checkAnswers(o.r.structure, input.answers ?? {});
    if (!checked.ok) throw new ValidationError(checked.problem);
    await checkFiles(o.r, checked.clean);
    const at = now();
    if (heldByOther(o.r, v.id, at)) throw await lockError(o.r);
    if (o.r.version !== input.version) await missed(id, v.id, at, 'save', input.version);
    const { change } = await currentFigures(o.r, at);
    const until = new Date(at.getTime() + LOCK_MS);
    const saved = await store.updateReport(
      id,
      { version: input.version, status: OWED, lockFree: { by: v.id, now: at } },
      { answers: checked.clean, status: next, lockedById: v.id, lockedUntil: until, bumpVersion: true, ...change },
    );
    if (!saved) return missed(id, v.id, at, 'save', input.version);
    await recordSaved(saved, v, at);
    return { version: saved.version, status: saved.status, savedAt: at.toISOString(), lock: { until: until.toISOString() } };
  }

  async function lock(v: ReportViewer, id: string, takeOver = false) {
    const o = await open(v, id);
    mayDo(o, 'save');
    const at = now();
    const until = new Date(at.getTime() + LOCK_MS);
    const me = { id: v.id, name: (await nameOf([v.id])).get(v.id) ?? '' };
    const got = await store.updateReport(id, { status: OWED, lockFree: { by: v.id, now: at } }, { lockedById: v.id, lockedUntil: until });
    if (got) return { holder: me, until: until.toISOString(), mine: true };
    const cur = await store.report(id);
    if (!cur) throw notFound();
    if (!nextStatus(cur.status, 'save')) throw new ConflictError(STATUS_WORDS.save, 'REPORT_STATUS');
    if (!takeOver) throw await lockError(cur);
    const forced = await store.updateReport(id, { status: OWED }, { lockedById: v.id, lockedUntil: until });
    if (!forced) throw new ConflictError(STATUS_WORDS.save, 'REPORT_STATUS');
    if (cur.lockedById && cur.lockedById !== v.id) await recordSaved(forced, v, at, cur.lockedById);
    return { holder: me, until: until.toISOString(), mine: true };
  }

  function cleanText(text: unknown, min: number, max: number, words: string): string {
    const t = typeof text === 'string' ? text.trim() : '';
    if (t.length < min || t.length > max) throw new ValidationError(words);
    return t;
  }

  function fieldOf(r: ReportRow, fieldId: string | null | undefined): string | null {
    if (fieldId === undefined || fieldId === null || fieldId === '') return null;
    if (!fieldIds(r.structure).has(fieldId)) throw new ValidationError('That field isn’t part of this report.');
    return fieldId;
  }

  async function comment(v: ReportViewer, id: string, input: { fieldId?: string | null; body: string }) {
    const o = await open(v, id);
    mayDo(o, 'comment');
    const body = cleanText(input.body, 1, COMMENT_MAX, `A comment needs 1 to ${COMMENT_MAX} characters.`);
    const fieldId = fieldOf(o.r, input.fieldId);
    const event: ReportEventData = { reportId: id, actorId: v.id, type: 'COMMENT', fieldId, body, version: o.r.version };
    if (commentMovesToReview(o.r.status, whoOf(o))) {
      const moved = await store.updateReport(id, { status: ['SUBMITTED'] }, { status: 'UNDER_REVIEW' }, [event]);
      if (!moved) await store.addEvent(event); // it moved on meanwhile: the comment still counts
    } else {
      await store.addEvent(event);
    }
    return get(v, id);
  }

  /**
   * Move a report. Submit, return and approve name the copy the person was looking at (`version`): when someone saved
   * a newer one meanwhile — a writer recalled, changed and resubmitted it while a reviewer read the old copy — the
   * action is refused with 409 REPORT_VERSION, so nobody approves, returns or submits words they never saw.
   */
  async function act(v: ReportViewer, id: string, action: ReportAction, body: { reason?: string; comments?: Array<{ fieldId: string; body: string }>; version?: number } = {}) {
    const o = await open(v, id);
    const { r } = o;
    const next = mayDo(o, action);
    const at = now();
    const target = o.target?.name ?? '';
    const byName = (await nameOf([v.id])).get(v.id) ?? '';
    const named = NEEDS_VERSION.includes(action);
    if (named && (typeof body.version !== 'number' || !Number.isInteger(body.version))) throw new ValidationError('Reload the report and try again.');
    if (named && body.version !== r.version) throw newerCopy(action, r.version);
    const guard = { status: [r.status] as ReportStatusValue[], ...(named ? { version: body.version } : {}) };
    const missedNamed = (a: Action) => missed(id, v.id, at, a, named ? body.version : undefined);

    switch (action) {
      case 'submit': {
        const answers = liveAnswers(r, await store.files(r.id));
        const missing = missingRequired(r.structure, answers);
        if (missing.length) throw new ValidationError(`Fill in these fields before you submit: ${missing.join(', ')}.`, { missing });
        if (heldByOther(r, v.id, at)) throw await lockError(r);
        const submissionNo = (await store.countEvents(id, 'SUBMITTED')) + 1;
        // A reopened report keeps the figures frozen at its approval.
        const figures = r.figuresFinal ? null : await freshFigures(r, at);
        const done = await store.updateReport(
          id,
          { ...guard, lockFree: { by: v.id, now: at } },
          { status: next, submittedAt: at, submittedById: v.id, lockedById: null, lockedUntil: null, ...figuresChange(figures, at) },
          [{ reportId: id, actorId: v.id, type: 'SUBMITTED', version: r.version, meta: { submissionNo } }],
        );
        if (!done) return missedNamed('submit');
        await audit(v, 'report.submit', id, { status: next, submissionNo }, { status: r.status });
        await noticeTo(await reviewersOf(o), r, MONTHLY_REPORT_SUBMITTED, { target, by: byName }, v.id);
        break;
      }
      case 'recall': {
        const done = await store.updateReport(id, guard, { status: next }, [{ reportId: id, actorId: v.id, type: 'RECALLED', version: r.version }]);
        if (!done) return missed(id, v.id, at, 'recall');
        await audit(v, 'report.recall', id, { status: next }, { status: r.status });
        break;
      }
      case 'startReview': {
        const done = await store.updateReport(id, guard, { status: next }, [{ reportId: id, actorId: v.id, type: 'REVIEW_STARTED', version: r.version }]);
        if (!done) return missed(id, v.id, at, 'startReview');
        break;
      }
      case 'return': {
        const reason = cleanText(body.reason, REASON.min, REASON.max, `Give a reason of ${REASON.min} to ${REASON.max} characters.`);
        const comments = body.comments ?? [];
        if (comments.length > RETURN_COMMENTS_MAX) throw new ValidationError(`Add at most ${RETURN_COMMENTS_MAX} field comments.`);
        const extra: ReportEventData[] = comments.map((c) => ({
          reportId: id,
          actorId: v.id,
          type: 'COMMENT',
          fieldId: fieldOf(r, c.fieldId),
          body: cleanText(c.body, 1, COMMENT_MAX, `A comment needs 1 to ${COMMENT_MAX} characters.`),
          version: r.version,
        }));
        const done = await store.updateReport(id, guard, { status: next }, [{ reportId: id, actorId: v.id, type: 'RETURNED', body: reason, version: r.version }, ...extra]);
        if (!done) return missedNamed('return');
        await audit(v, 'report.return', id, { status: next, reason }, { status: r.status });
        await noticeTo(o.assignment.submitterIds, r, MONTHLY_REPORT_RETURNED, { target, reason }, v.id);
        break;
      }
      case 'approve': {
        const gate = approvalGate(r.month, today(at));
        if (!gate.ok) throw new ConflictError(`Approval opens on ${gate.opensOn}.`, 'REPORT_APPROVAL_GATE', { opensOn: gate.opensOn });
        // Approval freezes the figures; a re-approval after a reopen keeps the ones frozen the first time (ruling).
        const frozen: ReportChange = r.figuresFinal
          ? {}
          : { figures: (await freshFigures(r, at)) ?? (r.figures as ReportFigures | null), figuresAt: at, figuresFinal: true };
        const done = await store.updateReport(
          id,
          guard,
          { status: next, approvedAt: at, approvedById: v.id, ...frozen, lockedById: null, lockedUntil: null },
          [{ reportId: id, actorId: v.id, type: 'APPROVED', version: r.version }],
        );
        if (!done) return missedNamed('approve');
        await audit(v, 'report.approve', id, { status: next }, { status: r.status });
        await noticeTo(o.assignment.submitterIds, r, MONTHLY_REPORT_APPROVED, { target, by: byName }, v.id);
        break;
      }
      case 'reopen': {
        const reason = cleanText(body.reason, REASON.min, REASON.max, `Give a reason of ${REASON.min} to ${REASON.max} characters.`);
        const done = await store.updateReport(
          id,
          guard,
          // The approved figures stay frozen (figuresFinal stays true): a reopen corrects the answers only (ruling).
          { status: next, reopenCount: r.reopenCount + 1, approvedAt: null, approvedById: null },
          [{ reportId: id, actorId: v.id, type: 'REOPENED', body: reason, version: r.version, meta: { reopenCount: r.reopenCount + 1 } }],
        );
        if (!done) return missed(id, v.id, at, 'reopen');
        await audit(v, 'report.reopen', id, { status: next, reason, reopenCount: r.reopenCount + 1 }, { status: r.status });
        await noticeTo(o.assignment.submitterIds, r, MONTHLY_REPORT_REOPENED, { target, by: byName }, v.id);
        break;
      }
    }
    return get(v, id);
  }

  // ---------------------------------------------------------------- files

  /** May this person attach files to the report now (asked before an upload is read)? */
  async function checkUpload(v: ReportViewer, id: string): Promise<void> {
    mayDo(await open(v, id), 'save');
  }

  /** Files follow the edit lock like answers do: refused while someone else holds it, and the lease is refreshed. */
  async function holdLock(o: Opened, v: ReportViewer): Promise<void> {
    const at = now();
    if (heldByOther(o.r, v.id, at)) throw await lockError(o.r);
    const held = await store.updateReport(o.r.id, { status: OWED, lockFree: { by: v.id, now: at } }, { lockedById: v.id, lockedUntil: new Date(at.getTime() + LOCK_MS) });
    if (held) return;
    const cur = await store.report(o.r.id);
    if (!cur) throw notFound();
    if (heldByOther(cur, v.id, at)) throw await lockError(cur);
    throw new ConflictError(STATUS_WORDS.save, 'REPORT_STATUS');
  }

  const tooMany = () => new ValidationError(`A field can have at most ${LIMITS.files} files.`);

  async function uploadFile(v: ReportViewer, id: string, fieldId: string, upload: TrainingUpload) {
    const o = await open(v, id);
    mayDo(o, 'save');
    const field = fileFields(o.r.structure).find((f) => f.id === fieldId);
    if (!field) throw new ValidationError('Choose a file field of this report.');
    const existing = (await store.files(o.r.id)).filter((f) => f.fieldId === fieldId);
    if (existing.length >= LIMITS.files) throw tooMany();
    const checked = checkTrainingUpload(upload, 'DOCUMENT');
    await holdLock(o, v);
    const key = await deps.files.save(upload.content, checked.mimeType);
    let row: ReportFileRow;
    try {
      row = await store.addFile({ reportId: o.r.id, fieldId, fileKey: key, name: checked.name, mime: checked.mimeType, size: upload.content.length, uploadedById: v.id });
    } catch (err) {
      await deps.files.remove(key).catch(() => undefined);
      throw err;
    }
    // Two uploads at once can both pass the first count: re-check, and take this one back if it went over.
    const after = (await store.files(o.r.id)).filter((f) => f.fieldId === fieldId);
    if (after.length > LIMITS.files) {
      await store.removeFile(row.id).catch(() => undefined);
      await deps.files.remove(key).catch(() => undefined);
      throw tooMany();
    }
    return { id: row.id, fieldId: row.fieldId, name: row.name, mime: row.mime, size: row.size, createdAt: row.createdAt };
  }

  async function fileOf(o: Opened, fileId: string): Promise<ReportFileRow> {
    const f = (await store.files(o.r.id)).find((x) => x.id === fileId);
    if (!f) throw new NotFoundError('That file doesn’t exist.');
    return f;
  }

  async function readFile(v: ReportViewer, id: string, fileId: string) {
    const o = await open(v, id);
    const f = await fileOf(o, fileId);
    let content: Buffer;
    try {
      content = await deps.files.read(f.fileKey);
    } catch {
      throw new NotFoundError('That file doesn’t exist.');
    }
    return { name: f.name, mime: f.mime, content, headers: trainingFileHeaders({ name: f.name, mimeType: f.mime }) };
  }

  async function removeFile(v: ReportViewer, id: string, fileId: string) {
    const o = await open(v, id);
    mayDo(o, 'save');
    const f = await fileOf(o, fileId);
    await holdLock(o, v);
    await store.removeFile(f.id);
    await deps.files.remove(f.fileKey).catch(() => undefined);
  }

  return { list, get, save, lock, comment, act, history, trends, access, checkUpload, uploadFile, readFile, removeFile };
}

export type ReportService = ReturnType<typeof createReportService>;
