import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { todayKey } from '../../lib/due-date';
import { isEffectiveAdmin } from '../auth/manager-view';
import { isClientRoles } from '../clients/client-kind';
import { defaultSections, parseSections, type TemplateSection } from './template-rules';
import { READY_KEYS, readyId, readyTemplate, type ReadyKey, type ReadyTemplate } from './ready-templates';
import { monthName } from './report-words';
import { currentCycle, openOn } from './cycle-rules';
import { nextMonth, prevMonth } from '../kpis/kpi-defs';
import { companyOfScope } from './consolidate';
import { distributionPlan, namedWithAccess, nextSending, type DistributionPlan, type NextSending } from './distribution';
import type {
  ReportStatusValue,
  AssignmentData,
  AssignmentRow,
  AssignmentTarget,
  CcRow,
  DistributionRow,
  OpenReport,
  ReportStore,
  ScopeSettingsRow,
  TargetKind,
  TemplateLang,
  TemplateRow,
  TemplateVersionRow,
} from './report-store';

/**
 * Monthly reports (design §7): the administrators' setup — report templates (every change a new version; reports
 * already opened keep their own copy unless "apply to Draft/Pending" is asked), assignments (which projects and
 * departments report, who writes and who reviews, from which month), and each consolidated report's settings and
 * distribution list. Administrators only (Manager View off): company Managers and everyone else are refused.
 *
 * One assignment per target at a time: a new one replaces the one before it from its own start month
 * (`assignmentFor` picks the active assignment with the latest start month on or before the month), so at most one
 * change can wait in the future for a target.
 */

export interface SetupViewer {
  id: string;
  roles: readonly string[];
  managerView?: boolean;
  ip?: string | null;
}

export interface AuditEntry {
  userId: string;
  ip: string | null;
  module: string;
  action: string;
  entityId: string | null;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface SetupServiceDeps {
  store: ReportStore;
  /** The site's time zone (COMPANY_TIMEZONE): what "this month" is. */
  zone: string;
  now?: () => Date;
  audit?: (e: AuditEntry) => Promise<unknown>;
  /**
   * Opens the reports whose opening day has come (cycle-sweep.ts openDue), asked right after an active assignment is
   * saved, so its writers can start at once. It never fails the saving: the 15-minute sweep opens them otherwise.
   */
  openDue?: () => Promise<unknown>;
}

export interface TemplateInput {
  name?: string;
  lang?: TemplateLang;
  sections?: unknown;
}

export interface PublishInput extends TemplateInput {
  /** The draftRev the editor was opened with. */
  rev: number;
  applyToOpen?: boolean;
}

export interface AssignmentInput {
  templateId: string;
  targets: Array<{ kind: TargetKind; id: string }>;
  submitterIds: string[];
  reviewerIds: string[];
  reviewManagers: boolean;
  openDay: number;
  dueDay: number;
  startMonth: string;
  active: boolean;
}

export interface SettingsInput {
  consolidationDay: number;
  autoBuild: boolean;
  autoSend: boolean;
  /** "Add the AI summary to automatic builds" (off by default). Left out: kept as it is. */
  autoAi?: boolean;
  /** Attach the PDF to account holders' emails. Left out: kept as it is. */
  attachPdf?: boolean;
  distribution: { admins: boolean; managers: boolean; userIds: string[] };
  /** The CC list: staff, and outside addresses. Left out: kept as it is. */
  cc?: { userIds: string[]; emails: Array<{ email: string; name: string }> };
  /** Turning automatic sending on: the preview it was confirmed on (previewSettings `key`). */
  previewKey?: string;
}

/** Who a scope's report would go to with these settings, and when the next automatic sending is. */
export interface SettingsPreview extends DistributionPlan {
  scopeKey: string;
  next: NextSending;
}

export interface SettingsView extends ScopeSettingsRow {
  distribution: { admins: boolean; managers: boolean; userIds: string[] };
  cc: { userIds: string[]; emails: Array<{ email: string; name: string }> };
  /**
   * The administrator who switched "Add the AI summary to automatic builds" on: automatic AI summaries count against
   * their AI limits. `active` false: no longer an active administrator, so automatic summaries are plain. Null: the
   * switch is off (automatic builds are plain; an administrator can still press Write AI summary on a report).
   */
  aiBy: { id: string; name: string; active: boolean } | null;
  /**
   * Named people on the list who no longer have access (namedWithAccess: moved to another company; or no longer active
   * staff): never sent it, shown greyed "No longer has access — remove?". Name order.
   */
  noAccess: Array<{ id: string; name: string }>;
  /** The next automatic sending (whether the switch is on or not). */
  next: SettingsPreview['next'];
}

/** `draftBy`: who saved the draft last (null: no draft, or an account that is gone). */
export type TemplateView = TemplateRow & { assignments: number; draftBy: string | null };
export type TemplateVersionView = TemplateVersionRow & { createdBy: string | null };
/** A ready-made template as the panel shows it; `imported`: how many templates were made from it. */
export type ReadyView = ReadyTemplate & { imported: number };
/** `replacedFrom`: a newer active assignment takes this target over from that month. */
export type AssignmentView = Omit<AssignmentRow, 'targets'> & {
  targets: Array<AssignmentTarget & { name: string; replacedFrom?: string; report?: AssignmentReport }>;
  /** The day its next report opens; absent while it is paused. */
  opensOn?: string;
};

/** A target's newest report under this assignment (of the last three months). */
export interface AssignmentReport {
  id: string;
  month: string;
  status: ReportStatusValue;
  dueOn: string;
}

export const MODULE = 'monthly-reports';
export const SETUP_LIMITS = { name: 200, targets: 200, people: 100, distribution: 200, cc: 50 } as const;
const EMAIL = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[^\s@<>"(),;:\\[\].]{2,}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const COPY: Record<TemplateLang, string> = { en: ' (copy)', ar: ' (نسخة)' };
const DEFAULT_SETTINGS = { consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null, attachPdf: false } as const;

export const targetKeyOf = (kind: TargetKind, id: string): string => `${kind === 'PROJECT' ? 'project' : 'department'}:${id}`;

/** The active assignment with the latest start month on or before `month` for a target (null: none). */
export function pickAssignment(list: readonly AssignmentRow[], targetKey: string, month: string): AssignmentRow | null {
  let best: AssignmentRow | null = null;
  for (const a of list) {
    if (!a.active || a.startMonth > month || !a.targets.some((t) => t.targetKey === targetKey)) continue;
    if (!best || a.startMonth > best.startMonth) best = a;
  }
  return best;
}

const uniq = (ids: readonly string[]) => [...new Set(ids)];

export function createSetupService(deps: SetupServiceDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date());
  const thisMonth = () => todayKey(deps.zone, now()).slice(0, 7);

  function assertAdmin(v: SetupViewer): void {
    if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
    if (!isEffectiveAdmin(v)) throw new ForbiddenError();
  }

  async function audit(v: SetupViewer, action: string, entityId: string | null, newValue?: unknown, oldValue?: unknown) {
    try {
      await deps.audit?.({ userId: v.id, ip: v.ip ?? null, module: MODULE, action, entityId, ...(newValue !== undefined ? { newValue } : {}), ...(oldValue !== undefined ? { oldValue } : {}) });
    } catch {
      // The change is saved; a missing audit line is logged by the audit service itself.
    }
  }

  // ---------------------------------------------------------------- templates

  async function templateOr404(id: string): Promise<TemplateRow> {
    const t = await store.template(id);
    if (!t) throw new NotFoundError('That template doesn’t exist.');
    return t;
  }

  function cleanName(name: unknown): string {
    const n = typeof name === 'string' ? name.trim() : '';
    if (!n) throw new ValidationError('Give the template a name.');
    if (n.length > SETUP_LIMITS.name) throw new ValidationError(`A template name can have at most ${SETUP_LIMITS.name} characters.`);
    return n;
  }

  function cleanSections(input: unknown): TemplateSection[] {
    const parsed = parseSections(input);
    if (!parsed.ok) throw new ValidationError(parsed.problem);
    return parsed.sections;
  }

  const langOf = (l: unknown): TemplateLang => (l === 'ar' ? 'ar' : 'en');

  async function withCount(t: TemplateRow): Promise<TemplateView> {
    const [counts, names] = await Promise.all([store.assignmentCounts(), namesOf([t.draft?.byId])]);
    return { ...t, assignments: counts.get(t.id) ?? 0, draftBy: names.get(t.draft?.byId ?? '') ?? null };
  }

  async function namesOf(ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
    const known = uniq(ids.filter((x): x is string => !!x));
    return new Map(known.length ? (await store.people(known)).map((p) => [p.id, p.name]) : []);
  }

  async function listTemplates(v: SetupViewer): Promise<TemplateView[]> {
    assertAdmin(v);
    const [rows, counts] = await Promise.all([store.templates(), store.assignmentCounts()]);
    const names = await namesOf(rows.map((t) => t.draft?.byId));
    return rows
      .map((t) => ({ ...t, assignments: counts.get(t.id) ?? 0, draftBy: names.get(t.draft?.byId ?? '') ?? null }))
      .sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'ACTIVE' ? -1 : 1));
  }

  async function getTemplate(v: SetupViewer, id: string): Promise<TemplateView> {
    assertAdmin(v);
    return withCount(await templateOr404(id));
  }

  async function createTemplate(v: SetupViewer, input: TemplateInput): Promise<TemplateRow> {
    assertAdmin(v);
    const name = cleanName(input.name);
    const lang = langOf(input.lang);
    const sections = input.sections === undefined ? defaultSections(lang) : cleanSections(input.sections);
    const made = await store.createTemplate({ name, lang, sections }, v.id);
    await audit(v, 'template.create', made.id, { name, lang, version: 1 });
    return made;
  }

  async function updateTemplate(v: SetupViewer, id: string, input: TemplateInput & { applyToOpen?: boolean }): Promise<{ template: TemplateRow; applied: number }> {
    assertAdmin(v);
    const { old, template } = await store.withSetupLock(async (s) => {
      const old = await s.template(id);
      if (!old) throw new NotFoundError('That template doesn’t exist.');
      // A page from before drafts existed saves here: it must not throw a draft away.
      if (old.draft) throw new ConflictError('This template has draft changes. Reload the page to see them.');
      const name = input.name === undefined ? old.name : cleanName(input.name);
      const lang = input.lang === undefined ? old.lang : langOf(input.lang);
      const sections = input.sections === undefined ? old.sections : cleanSections(input.sections);
      const changed = name !== old.name || lang !== old.lang || JSON.stringify(sections) !== JSON.stringify(old.sections);
      return { old, template: changed ? await s.updateTemplate(id, old.draftRev, { name, lang, sections }, old.version + 1, v.id) : old };
    });
    if (!template) throw await changedMeanwhile(await templateOr404(id));
    if (template !== old) await audit(v, 'template.update', id, { name: template.name, lang: template.lang, version: template.version }, { name: old.name, lang: old.lang, version: old.version });
    const applied = input.applyToOpen === true ? await applyToOpen(v, id) : 0;
    return { template, applied };
  }

  // ---- ready-made templates, drafts and versions (owner, 21 Dec 2026)

  /** The ready-made templates in a language, with how many times each was imported. */
  async function readyTemplates(v: SetupViewer, lang: TemplateLang): Promise<ReadyView[]> {
    assertAdmin(v);
    const rows = await store.templates();
    return READY_KEYS.map((key) => ({ ...readyTemplate(key, lang), imported: rows.filter((t) => t.readyKey === readyId(key, lang)).length }));
  }

  /**
   * Imports ready-made templates: published at once (version 1), ready to assign. `missingOnly` ("Import all"):
   * the ones already imported in this language are left as they are. Asked for one by one, a second import is a second
   * copy with its own name. Nothing that exists is ever changed.
   */
  async function importReady(v: SetupViewer, input: { keys: ReadyKey[]; lang: TemplateLang; missingOnly?: boolean; name?: string }): Promise<{ made: TemplateRow[]; already: number }> {
    assertAdmin(v);
    const given = input.name === undefined || input.keys.length !== 1 ? null : cleanName(input.name);
    const { made, already } = await store.withSetupLock(async (s) => {
      const rows = await s.templates();
      const taken = new Set(rows.map((t) => t.name));
      const made: TemplateRow[] = [];
      let already = 0;
      for (const key of new Set(input.keys)) {
        const from = readyId(key, input.lang);
        if (input.missingOnly && rows.some((t) => t.readyKey === from)) {
          already++;
          continue;
        }
        const ready = readyTemplate(key, input.lang);
        let name = given ?? ready.name;
        for (let n = 2; !given && taken.has(name); n++) name = `${ready.name} (${n})`;
        taken.add(name);
        made.push(await s.createTemplate({ name, lang: input.lang, sections: cleanSections(ready.sections) }, v.id, from));
      }
      return { made, already };
    });
    for (const t of made) await audit(v, 'template.import', t.id, { name: t.name, lang: t.lang, from: t.readyKey, version: 1 });
    return { made, already };
  }

  /** Why a draft can't be written: somebody changed the draft, or published, after this copy was opened. */
  async function changedMeanwhile(t: TemplateRow): Promise<ConflictError> {
    const who = t.draft ? (await namesOf([t.draft.byId])).get(t.draft.byId ?? '') : undefined;
    return new ConflictError(who ? `${who} changed this template after you opened it. Your changes were not saved. Reload to see the newest copy.` : 'This template was changed after you opened it. Your changes were not saved. Reload to see the newest copy.');
  }

  const contentOf = (t: TemplateRow, input: TemplateInput) => {
    const from = t.draft ?? t;
    return {
      name: input.name === undefined ? from.name : cleanName(input.name),
      lang: input.lang === undefined ? from.lang : langOf(input.lang),
      sections: input.sections === undefined ? from.sections : cleanSections(input.sections),
    };
  };
  const sameContent = (a: { name: string; lang: TemplateLang; sections: TemplateSection[] }, b: { name: string; lang: TemplateLang; sections: TemplateSection[] }) => a.name === b.name && a.lang === b.lang && JSON.stringify(a.sections) === JSON.stringify(b.sections);

  /** Save draft: kept beside the published version; no report sees it. The same as the published version: no draft. */
  async function saveDraft(v: SetupViewer, id: string, input: TemplateInput & { rev: number }): Promise<TemplateView> {
    assertAdmin(v);
    const t = await templateOr404(id);
    if (t.draftRev !== input.rev) throw await changedMeanwhile(t);
    const data = contentOf(t, input);
    const saved = await store.saveTemplateDraft(id, input.rev, sameContent(data, t) ? null : { ...data, byId: v.id, at: now() });
    if (!saved) throw await changedMeanwhile(await templateOr404(id));
    await audit(v, 'template.draft', id, { name: data.name, version: t.version });
    return withCount(saved);
  }

  /** Discard draft: back to the published version. */
  async function discardDraft(v: SetupViewer, id: string, rev: number): Promise<TemplateView> {
    assertAdmin(v);
    const t = await templateOr404(id);
    if (t.draftRev !== rev) throw await changedMeanwhile(t);
    if (!t.draft) return withCount(t);
    const saved = await store.saveTemplateDraft(id, rev, null);
    if (!saved) throw await changedMeanwhile(await templateOr404(id));
    await audit(v, 'template.draft_discard', id, { version: t.version });
    return withCount(saved);
  }

  /** Publish: the draft (with what the editor still holds) becomes the next version. Unchanged: no new version. */
  async function publishTemplate(v: SetupViewer, id: string, input: PublishInput): Promise<{ template: TemplateView; applied: number }> {
    assertAdmin(v);
    const { old, saved } = await store.withSetupLock(async (s) => {
      const old = await s.template(id);
      if (!old) throw new NotFoundError('That template doesn’t exist.');
      if (old.draftRev !== input.rev) throw await changedMeanwhile(old);
      const data = contentOf(old, input);
      const saved = sameContent(data, old) ? (old.draft ? await s.saveTemplateDraft(id, input.rev, null) : old) : await s.updateTemplate(id, input.rev, data, old.version + 1, v.id);
      return { old, saved };
    });
    // Someone saved a draft (drafts don't take the lock) between the read and the write.
    if (!saved) throw await changedMeanwhile(await templateOr404(id));
    if (saved.version !== old.version) await audit(v, 'template.publish', id, { name: saved.name, lang: saved.lang, version: saved.version }, { name: old.name, lang: old.lang, version: old.version });
    const applied = input.applyToOpen === true ? await applyToOpen(v, id) : 0;
    return { template: await withCount(saved), applied };
  }

  /** Restore: an old version is copied into the draft. Publishing it makes a new version; the old one never changes. */
  async function restoreVersion(v: SetupViewer, id: string, version: number, rev: number): Promise<TemplateView> {
    assertAdmin(v);
    const t = await templateOr404(id);
    const old = (await store.templateVersions(id)).find((x) => x.version === version);
    if (!old) throw new NotFoundError('That version doesn’t exist.');
    if (t.draftRev !== rev) throw await changedMeanwhile(t);
    const data = { name: old.name, lang: old.lang, sections: old.sections };
    const saved = await store.saveTemplateDraft(id, rev, sameContent(data, t) ? null : { ...data, byId: v.id, at: now() });
    if (!saved) throw await changedMeanwhile(await templateOr404(id));
    await audit(v, 'template.version_restore', id, { fromVersion: version, version: t.version });
    return withCount(saved);
  }

  /** Draft/Pending reports of the template take its current structure; answers stay for the field ids it still has. */
  async function applyToOpen(v: SetupViewer, templateId: string): Promise<number> {
    // The freshest template (another administrator may have saved a newer version meanwhile).
    const t = await templateOr404(templateId);
    const keep = new Set(t.sections.flatMap((s) => s.fields.filter((f) => f.type !== 'AUTO').map((f) => f.id)));
    const needs = (r: OpenReport) => r.templateVersion < t.version || (r.templateVersion === t.version && JSON.stringify(r.structure) !== JSON.stringify(t.sections));
    const write = (r: OpenReport) =>
      store.applyTemplate(
        r.id,
        r.version,
        { structure: t.sections, answers: Object.fromEntries(Object.entries(r.answers).filter(([k]) => keep.has(k))), templateVersion: t.version, lang: t.lang },
        { reportId: r.id, actorId: v.id, type: 'TEMPLATE_APPLIED', meta: { fromVersion: r.templateVersion, toVersion: t.version }, version: r.version + 1 },
      );
    let applied = 0;
    for (const r of await store.openReportsOfTemplate(t.id)) {
      if (!needs(r)) continue;
      // Written only over the copy just read: a save in between is never lost (read again once, else left as it is).
      let done = await write(r);
      if (!done) {
        const again = await store.openReport(r.id);
        if (again && needs(again)) done = await write(again);
      }
      if (done) applied++;
    }
    if (applied > 0) await audit(v, 'template.apply', t.id, { version: t.version, reports: applied });
    return applied;
  }

  async function removeTemplate(v: SetupViewer, id: string): Promise<void> {
    assertAdmin(v);
    const t = await templateOr404(id);
    if (t.usedAt) throw new ConflictError('This template has been used for reports. Deactivate it instead.');
    if (((await store.assignmentCounts()).get(id) ?? 0) > 0) throw new ConflictError('An assignment uses this template. Deactivate it instead.');
    try {
      await store.removeTemplate(id);
    } catch (err) {
      // An assignment made meanwhile (the foreign key refuses it).
      if ((err as { code?: unknown })?.code === 'P2003') throw new ConflictError('An assignment uses this template. Deactivate it instead.');
      throw err;
    }
    await audit(v, 'template.delete', id, undefined, { name: t.name, version: t.version });
  }

  async function duplicateTemplate(v: SetupViewer, id: string): Promise<TemplateRow> {
    assertAdmin(v);
    const t = await templateOr404(id);
    const suffix = COPY[t.lang];
    const name = `${t.name.slice(0, SETUP_LIMITS.name - suffix.length)}${suffix}`;
    const made = await store.createTemplate({ name, lang: t.lang, sections: t.sections }, v.id);
    await audit(v, 'template.duplicate', made.id, { name, from: t.id });
    return made;
  }

  async function archiveTemplate(v: SetupViewer, id: string, archived: boolean): Promise<TemplateRow> {
    assertAdmin(v);
    const t = await templateOr404(id);
    const status = archived ? 'ARCHIVED' : 'ACTIVE';
    if (t.status === status) return t;
    const saved = await store.setTemplateStatus(id, status);
    await audit(v, archived ? 'template.archive' : 'template.restore', id, { status }, { status: t.status });
    return saved;
  }

  async function templateVersions(v: SetupViewer, id: string): Promise<TemplateVersionView[]> {
    assertAdmin(v);
    await templateOr404(id);
    const rows = await store.templateVersions(id);
    const names = await namesOf(rows.map((x) => x.createdById));
    return rows.map((x) => ({ ...x, createdBy: names.get(x.createdById ?? '') ?? null }));
  }

  // ---------------------------------------------------------------- assignments

  async function staffOnly(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const found = new Map((await store.people([...ids])).map((p) => [p.id, p]));
    for (const id of ids) {
      const p = found.get(id);
      if (!p) throw new ValidationError('Choose people from the list.');
      if (!p.active || p.client) throw new ValidationError(`“${p.name}” can’t be chosen: only active staff accounts can.`);
    }
  }

  async function checkAssignment(store: ReportStore, input: AssignmentInput, old: AssignmentRow | null): Promise<{ data: AssignmentData; names: Map<string, string> }> {
    if (!MONTH.test(input.startMonth)) throw new ValidationError('Choose the first month.');
    const dayOk = (d: number) => Number.isInteger(d) && d >= 1 && d <= 31;
    if (!dayOk(input.openDay)) throw new ValidationError('The opening day must be a day from 1 to 31.');
    if (!dayOk(input.dueDay)) throw new ValidationError('The due day must be a day from 1 to 31.');
    const current = thisMonth();
    if ((!old || old.startMonth !== input.startMonth) && input.startMonth < current) throw new ValidationError(`The first month can’t be before ${monthName(current)}.`);

    const template = await store.template(input.templateId);
    if (!template) throw new ValidationError('Choose a template from the list.');
    if (template.status === 'ARCHIVED' && (!old || old.templateId !== template.id)) throw new ValidationError('That template is not active. Activate it first.');

    // Targets: each once; live projects and active departments (one that stays on an assignment being edited, too).
    const wanted = new Map<string, { kind: TargetKind; id: string }>();
    for (const t of input.targets) wanted.set(targetKeyOf(t.kind, t.id), t);
    if (wanted.size === 0) throw new ValidationError('Choose at least one project or department.');
    if (wanted.size > SETUP_LIMITS.targets) throw new ValidationError(`An assignment can have at most ${SETUP_LIMITS.targets} projects and departments.`);
    const list = [...wanted.values()];
    const [projects, departments] = await Promise.all([
      store.projects(list.filter((t) => t.kind === 'PROJECT').map((t) => t.id)),
      store.departments(list.filter((t) => t.kind === 'DEPARTMENT').map((t) => t.id)),
    ]);
    const names = new Map<string, string>();
    let shared: string | null = null;
    for (const t of list) {
      const key = targetKeyOf(t.kind, t.id);
      if (t.kind === 'PROJECT') {
        const p = projects.find((x) => x.id === t.id);
        if (!p) throw new ValidationError('Choose projects from the list.');
        if (!p.live) throw new ValidationError(`The project “${p.name}” is archived or deleted.`);
        names.set(key, p.name);
      } else {
        const d = departments.find((x) => x.id === t.id);
        if (!d) throw new ValidationError('Choose departments from the list.');
        if (!d.active) throw new ValidationError(`The department “${d.name}” is inactive.`);
        if (d.companyId === null) shared ??= d.name;
        names.set(key, d.name);
      }
    }

    const submitterIds = uniq(input.submitterIds);
    const reviewerIds = uniq(input.reviewerIds);
    if (submitterIds.length === 0) throw new ValidationError('Choose at least one person to write the report.');
    if (submitterIds.length > SETUP_LIMITS.people || reviewerIds.length > SETUP_LIMITS.people) throw new ValidationError(`Choose at most ${SETUP_LIMITS.people} people.`);
    await staffOnly(uniq([...submitterIds, ...reviewerIds]));
    if (shared !== null && input.reviewManagers) throw new ValidationError(`“${shared}” is shared by every company: choose its reviewers by name instead of the company’s Managers.`);
    if (shared !== null && reviewerIds.length === 0) throw new ValidationError(`“${shared}” is shared by every company: choose who reviews its report.`);

    const data: AssignmentData = {
      templateId: template.id,
      openDay: input.openDay,
      dueDay: input.dueDay,
      startMonth: input.startMonth,
      active: input.active,
      reviewManagers: input.reviewManagers,
      targets: list.map((t) => ({ kind: t.kind, id: t.id, targetKey: targetKeyOf(t.kind, t.id) })),
      submitterIds,
      reviewerIds,
    };
    if (data.active) await checkReplacement(store, data, old?.id ?? null, names, current);
    return { data, names };
  }

  /**
   * One assignment per target at a time: an older one is replaced from the newer one's start month. Two can't start
   * in the same month, and only one change may wait in the future.
   */
  async function checkReplacement(store: ReportStore, data: AssignmentData, selfId: string | null, names: Map<string, string>, current: string): Promise<void> {
    const others = (await store.assignments()).filter((a) => a.active && a.id !== selfId);
    for (const t of data.targets) {
      const on = others.filter((a) => a.targets.some((x) => x.targetKey === t.targetKey));
      const name = names.get(t.targetKey) ?? t.targetKey;
      if (on.some((a) => a.startMonth === data.startMonth)) throw new ConflictError(`“${name}” already has an assignment that starts in ${monthName(data.startMonth)}.`);
      // At most one current (or past) assignment plus one waiting in the future: a second change is refused.
      const waiting = on.filter((a) => a.startMonth > current);
      if (waiting.length > 0) {
        throw new ConflictError(`“${name}” already has a change waiting from ${monthName(waiting[0]!.startMonth)}. Change that assignment instead.`);
      }
    }
  }

  async function withNames(rows: AssignmentRow[]): Promise<AssignmentView[]> {
    const pIds = uniq(rows.flatMap((a) => a.targets.filter((t) => t.kind === 'PROJECT').map((t) => t.id)));
    const dIds = uniq(rows.flatMap((a) => a.targets.filter((t) => t.kind === 'DEPARTMENT').map((t) => t.id)));
    const [projects, departments] = await Promise.all([pIds.length ? store.projects(pIds) : [], dIds.length ? store.departments(dIds) : []]);
    const names = new Map<string, string>([...projects.map((p) => [targetKeyOf('PROJECT', p.id), p.name] as const), ...departments.map((d) => [targetKeyOf('DEPARTMENT', d.id), d.name] as const)]);
    // An older assignment is replaced on a target from the start month of the next newer active one.
    const active = (await store.assignments()).filter((a) => a.active);
    const replacedFrom = (a: AssignmentRow, key: string): string | undefined => {
      const later = active.filter((b) => b.id !== a.id && b.startMonth > a.startMonth && b.targets.some((x) => x.targetKey === key)).map((b) => b.startMonth).sort();
      return a.active ? later[0] : undefined;
    };
    return rows.map((a) => ({
      ...a,
      targets: a.targets.map((t) => {
        const from = replacedFrom(a, t.targetKey);
        return { ...t, name: names.get(t.targetKey) ?? '', ...(from ? { replacedFrom: from } : {}) };
      }),
    }));
  }

  async function listAssignments(v: SetupViewer): Promise<AssignmentView[]> {
    assertAdmin(v);
    const rows = (await store.assignments()).sort((a, b) => (a.active === b.active ? b.startMonth.localeCompare(a.startMonth) : a.active ? -1 : 1));
    const views = await withNames(rows);
    const month = thisMonth();
    const reports = rows.length ? await store.reports({ assignmentIds: rows.map((a) => a.id), months: [month, prevMonth(month), prevMonth(prevMonth(month))] }) : [];
    const newest = new Map<string, AssignmentReport>();
    for (const r of reports) {
      const key = `${r.assignmentId}|${r.targetKey}`;
      if ((newest.get(key)?.month ?? '') < r.month) newest.set(key, { id: r.id, month: r.month, status: r.status, dueOn: r.dueOn });
    }
    return views.map((a) => {
      const upcoming = nextMonth(currentCycle(todayKey(deps.zone, now()), a.openDay));
      return {
        ...a,
        targets: a.targets.map((t) => {
          const report = newest.get(`${a.id}|${t.targetKey}`);
          return report ? { ...t, report } : t;
        }),
        ...(a.active ? { opensOn: openOn(a.startMonth > upcoming ? a.startMonth : upcoming, a.openDay) } : {}),
      };
    });
  }

  /** An active assignment was saved: its report opens now if its day has come. */
  async function openNow(active: boolean): Promise<void> {
    if (active) await deps.openDue?.().catch(() => undefined);
  }

  async function createAssignment(v: SetupViewer, input: AssignmentInput): Promise<AssignmentRow> {
    assertAdmin(v);
    const { data, made } = await store.withSetupLock(async (s) => {
      const { data } = await checkAssignment(s, input, null);
      return { data, made: await s.createAssignment(data, v.id) };
    });
    await audit(v, 'assignment.create', made.id, data);
    await openNow(made.active);
    return made;
  }

  async function updateAssignment(v: SetupViewer, id: string, input: AssignmentInput): Promise<AssignmentRow> {
    assertAdmin(v);
    const { old, data, saved } = await store.withSetupLock(async (s) => {
      const old = await s.assignment(id);
      if (!old) throw new NotFoundError('That assignment doesn’t exist.');
      const { data } = await checkAssignment(s, input, old);
      return { old, data, saved: await s.updateAssignment(id, data) };
    });
    const before: AssignmentData = { templateId: old.templateId, openDay: old.openDay, dueDay: old.dueDay, startMonth: old.startMonth, active: old.active, reviewManagers: old.reviewManagers, targets: old.targets, submitterIds: old.submitterIds, reviewerIds: old.reviewerIds };
    await audit(v, 'assignment.update', id, data, before);
    await openNow(saved.active);
    return saved;
  }

  async function assignmentDefaults(v: SetupViewer, kind: TargetKind, id: string): Promise<{ submitterIds: string[] }> {
    assertAdmin(v);
    let ids: string[];
    if (kind === 'PROJECT') {
      const p = (await store.projects([id]))[0];
      if (!p) throw new NotFoundError('That project doesn’t exist.');
      ids = p.managerIds;
    } else {
      const d = (await store.departments([id]))[0];
      if (!d) throw new NotFoundError('That department doesn’t exist.');
      ids = d.headIds;
    }
    const people = ids.length ? await store.people(uniq(ids)) : [];
    const ok = new Set(people.filter((p) => p.active && !p.client).map((p) => p.id));
    return { submitterIds: uniq(ids).filter((x) => ok.has(x)) };
  }

  /** The assignment a target's report for `month` follows (the cycle sweep's question). */
  async function assignmentFor(targetKey: string, month: string): Promise<AssignmentRow | null> {
    return pickAssignment(await store.assignments(), targetKey, month);
  }

  // ---------------------------------------------------------------- options

  async function options(v: SetupViewer) {
    assertAdmin(v);
    const [projects, departments, people, templates, companies] = await Promise.all([store.projects(), store.departments(), store.people(), store.templates(), store.companies()]);
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    return {
      projects: projects.filter((p) => p.live).map((p) => ({ id: p.id, code: p.code, name: p.name, companyIds: p.companyIds })).sort(byName),
      departments: departments.filter((d) => d.active).map((d) => ({ id: d.id, name: d.name, companyId: d.companyId, shared: d.companyId === null })).sort(byName),
      people: people.filter((p) => p.active && !p.client).map((p) => ({ id: p.id, name: p.name })).sort(byName),
      templates: templates.filter((t) => t.status === 'ACTIVE').map((t) => ({ id: t.id, name: t.name, lang: t.lang })).sort(byName),
      companies: companies.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name })).sort(byName),
    };
  }

  // ---------------------------------------------------------------- settings

  /** `all`, or `company:<id>` of an active company. */
  async function checkScope(scopeKey: string): Promise<'all' | 'company'> {
    if (scopeKey === 'all') return 'all';
    const m = /^company:(.{1,191})$/.exec(scopeKey);
    if (m && (await store.companies()).some((c) => c.id === m[1] && c.active)) return 'company';
    throw new NotFoundError('That company doesn’t exist or isn’t active.');
  }

  /** The named people who may no longer read this scope's report (the sending rule, namedWithAccess, plus active staff). */
  async function withoutAccess(scopeKey: string, userIds: string[]): Promise<SettingsView['noAccess']> {
    if (!userIds.length) return [];
    const [people, allowed] = await Promise.all([store.people(userIds), namedWithAccess(store, companyOfScope(scopeKey), userIds)]);
    const byId = new Map(people.map((p) => [p.id, p]));
    return userIds
      .filter((id) => {
        const p = byId.get(id);
        return !p || !p.active || p.client || !allowed.has(id);
      })
      .map((id) => ({ id, name: byId.get(id)?.name ?? 'Removed person' }))
      .sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  }

  async function getSettings(v: SetupViewer, scopeKey: string): Promise<SettingsView> {
    assertAdmin(v);
    await checkScope(scopeKey);
    const [row, rows, cc] = await Promise.all([store.settings(scopeKey), store.distribution(scopeKey), store.cc(scopeKey)]);
    const aiById = row?.autoAi ? (row.autoAiById ?? null) : null;
    let aiBy: SettingsView['aiBy'] = null;
    if (aiById) {
      const [person] = await store.people([aiById]);
      const admins = await store.activeAdminIds();
      aiBy = { id: aiById, name: person?.name ?? 'Removed person', active: !!person && admins.includes(aiById) };
    }
    const userIds = uniq(rows.filter((r) => r.kind === 'USER' && r.userId).map((r) => r.userId!)).sort();
    const ccIds = cc.filter((c) => c.userId).map((c) => c.userId!).sort();
    return {
      ...(row ?? { scopeKey, ...DEFAULT_SETTINGS }),
      aiBy,
      cc: { userIds: ccIds, emails: cc.filter((c) => !c.userId && c.email).map((c) => ({ email: c.email!, name: c.name })) },
      next: await nextSending(store, scopeKey, row?.consolidationDay ?? DEFAULT_SETTINGS.consolidationDay, todayKey(deps.zone, now())),
      distribution: {
        admins: rows.some((r) => r.kind === 'ADMINS'),
        managers: rows.some((r) => r.kind === 'MANAGERS'),
        userIds,
      },
      noAccess: await withoutAccess(scopeKey, uniq([...userIds, ...ccIds]).sort()),
    };
  }

  /** The lists as they are kept: checked, each person and address once (an address of an active staff account is that person). */
  async function listsOf(scopeKey: string, input: Pick<SettingsInput, 'distribution' | 'cc'>): Promise<{ rows: DistributionRow[]; cc: CcRow[] | null }> {
    const scope = await checkScope(scopeKey);
    if (scope === 'all' && input.distribution.managers) throw new ValidationError('The company Managers option is only for one company’s report.');
    const userIds = uniq(input.distribution.userIds).sort();
    if (userIds.length > SETUP_LIMITS.distribution) throw new ValidationError(`Choose at most ${SETUP_LIMITS.distribution} people.`);
    await staffOnly(userIds);
    // ADMINS / MANAGERS rows have no person: the whole list is replaced (never inserted twice).
    const rows: DistributionRow[] = [
      ...(input.distribution.admins ? [{ kind: 'ADMINS' as const, userId: null }] : []),
      ...(input.distribution.managers ? [{ kind: 'MANAGERS' as const, userId: null }] : []),
      ...userIds.map((userId) => ({ kind: 'USER' as const, userId })),
    ];
    if (!input.cc) return { rows, cc: null };
    const emails = new Map<string, { email: string; name: string }>();
    for (const x of input.cc.emails) {
      const email = x.email.trim().toLowerCase();
      if (!EMAIL.test(email) || email.length > 254) throw new ValidationError(`“${x.email.trim().slice(0, 100)}” isn’t a valid email address.`);
      if (!emails.has(email)) emails.set(email, { email, name: x.name.trim().slice(0, 200) });
    }
    const accounts = await store.accountsByEmail([...emails.keys()]);
    const ids = new Set(input.cc.userIds);
    for (const a of accounts) {
      if (a.client) continue;
      if (!a.active) throw new ValidationError(`“${a.email}” belongs to a staff account that isn’t active.`);
      ids.add(a.id);
      emails.delete(a.email);
    }
    const staff = [...ids].sort();
    await staffOnly(staff);
    if (staff.length + emails.size > SETUP_LIMITS.cc) throw new ValidationError(`A CC list can have at most ${SETUP_LIMITS.cc} people.`);
    const named = new Map((staff.length ? await store.people(staff) : []).map((p) => [p.id, p.name]));
    return { rows, cc: [...staff.map((userId) => ({ userId, email: null, name: named.get(userId) ?? '' })), ...[...emails.values()].map((e) => ({ userId: null, email: e.email, name: e.name || e.email }))] };
  }

  async function planFor(scopeKey: string, lists: { rows: DistributionRow[]; cc: CcRow[] | null }, attachPdf: boolean | undefined): Promise<DistributionPlan> {
    const [row, cc] = await Promise.all([store.settings(scopeKey), lists.cc ?? store.cc(scopeKey)]);
    return distributionPlan(store, { scopeKey, companyId: companyOfScope(scopeKey), rows: lists.rows, cc, attachPdf: attachPdf ?? row?.attachPdf ?? false });
  }

  /** Who the report would go to with these settings (nothing is saved): the same plan every sending uses. */
  async function previewSettings(v: SetupViewer, scopeKey: string, input: Pick<SettingsInput, 'consolidationDay' | 'attachPdf' | 'distribution' | 'cc'>): Promise<SettingsPreview> {
    assertAdmin(v);
    const plan = await planFor(scopeKey, await listsOf(scopeKey, input), input.attachPdf);
    const day = Number.isInteger(input.consolidationDay) && input.consolidationDay >= 1 && input.consolidationDay <= 28 ? input.consolidationDay : DEFAULT_SETTINGS.consolidationDay;
    return { scopeKey, ...plan, next: await nextSending(store, scopeKey, day, todayKey(deps.zone, now())) };
  }

  async function saveSettings(v: SetupViewer, scopeKey: string, input: SettingsInput): Promise<SettingsView> {
    assertAdmin(v);
    const scope = await checkScope(scopeKey);
    if (!Number.isInteger(input.consolidationDay) || input.consolidationDay < 1 || input.consolidationDay > 28) throw new ValidationError('The day the report is put together must be from 1 to 28.');
    const lists = await listsOf(scopeKey, input);

    const before = await getSettings(v, scopeKey);
    let aiChange: { autoAi: boolean; chargedTo: string | null } | null = null;
    // What it was is read inside the same lock and transaction as the save (who turned automatic on stays right).
    await store.withSetupLock(async (s) => {
      const prev = await s.settings(scopeKey);
      // Turning automatic sending on: only on the preview the administrator confirmed, and never with nobody to send to.
      if (input.autoSend && !prev?.autoSend) {
        const plan = await planFor(scopeKey, lists, input.attachPdf);
        if (!plan.people.length) throw new ConflictError('Nobody would receive this report. Add people before you turn on automatic sending.', 'NO_RECIPIENTS');
        if (!input.previewKey) throw new ConflictError('Check who will receive the report before you turn on automatic sending. Reload the page and try again.', 'PREVIEW_NEEDED');
        if (input.previewKey !== plan.key) throw new ConflictError('Who receives this report changed since you looked. Check the list again.', 'DISTRIBUTION_CHANGED');
      }
      // "Turning on" automatic building or sending records who did; a first save with it on counts as turning it on.
      const turnedOn = (input.autoBuild && (!prev || !prev.autoBuild)) || (input.autoSend && (!prev || !prev.autoSend));
      // The AI switch: turning it on makes this administrator the one charged; it stays theirs while it stays on; off
      // clears it. Left out of the input: kept as it is.
      const aiWas = prev?.autoAi ?? false;
      const autoAi = input.autoAi ?? aiWas;
      const autoAiById = !autoAi ? null : aiWas && prev?.autoAiById ? prev.autoAiById : v.id;
      if (autoAi !== aiWas) aiChange = { autoAi, chargedTo: autoAiById };
      const row: ScopeSettingsRow = {
        scopeKey,
        consolidationDay: input.consolidationDay,
        autoBuild: input.autoBuild,
        autoSend: input.autoSend,
        autoById: turnedOn ? v.id : (prev?.autoById ?? null),
        autoAi,
        autoAiById,
        attachPdf: input.attachPdf ?? prev?.attachPdf ?? false,
      };
      await s.saveSettings(row, lists.rows, lists.cc ? { rows: lists.cc, by: v.id } : undefined);
    });
    const after = await getSettings(v, scopeKey);
    await audit(v, 'settings.update', scopeKey, after, before);
    // Who is charged for automatic AI summaries, on its own line in the audit log.
    if (aiChange) await audit(v, 'settings.auto_ai', scopeKey, aiChange);
    return after;
  }

  return {
    listTemplates,
    getTemplate,
    createTemplate,
    updateTemplate,
    removeTemplate,
    duplicateTemplate,
    archiveTemplate,
    templateVersions,
    readyTemplates,
    importReady,
    saveDraft,
    discardDraft,
    publishTemplate,
    restoreVersion,
    listAssignments,
    createAssignment,
    updateAssignment,
    assignmentDefaults,
    assignmentFor,
    options,
    getSettings,
    previewSettings,
    saveSettings,
  };
}

export type SetupService = ReturnType<typeof createSetupService>;
