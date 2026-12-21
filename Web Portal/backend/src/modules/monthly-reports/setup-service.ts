import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { todayKey } from '../../lib/due-date';
import { isEffectiveAdmin } from '../auth/manager-view';
import { isClientRoles } from '../clients/client-kind';
import { defaultSections, parseSections, type TemplateSection } from './template-rules';
import { monthName } from './report-words';
import { companyOfScope } from './consolidate';
import { namedWithAccess } from './distribution';
import type {
  AssignmentData,
  AssignmentRow,
  AssignmentTarget,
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
}

export interface TemplateInput {
  name?: string;
  lang?: TemplateLang;
  sections?: unknown;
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
  distribution: { admins: boolean; managers: boolean; userIds: string[] };
}

export interface SettingsView extends ScopeSettingsRow {
  distribution: { admins: boolean; managers: boolean; userIds: string[] };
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
}

export type TemplateView = TemplateRow & { assignments: number };
/** `replacedFrom`: a newer active assignment takes this target over from that month. */
export type AssignmentView = Omit<AssignmentRow, 'targets'> & { targets: Array<AssignmentTarget & { name: string; replacedFrom?: string }> };

export const MODULE = 'monthly-reports';
export const SETUP_LIMITS = { name: 200, targets: 200, people: 100, distribution: 200 } as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const COPY: Record<TemplateLang, string> = { en: ' (copy)', ar: ' (نسخة)' };
const DEFAULT_SETTINGS = { consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null } as const;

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
    return { ...t, assignments: (await store.assignmentCounts()).get(t.id) ?? 0 };
  }

  async function listTemplates(v: SetupViewer): Promise<TemplateView[]> {
    assertAdmin(v);
    const [rows, counts] = await Promise.all([store.templates(), store.assignmentCounts()]);
    return rows
      .map((t) => ({ ...t, assignments: counts.get(t.id) ?? 0 }))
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
      const name = input.name === undefined ? old.name : cleanName(input.name);
      const lang = input.lang === undefined ? old.lang : langOf(input.lang);
      const sections = input.sections === undefined ? old.sections : cleanSections(input.sections);
      const changed = name !== old.name || lang !== old.lang || JSON.stringify(sections) !== JSON.stringify(old.sections);
      return { old, template: changed ? await s.updateTemplate(id, { name, lang, sections }, old.version + 1, v.id) : old };
    });
    if (template !== old) await audit(v, 'template.update', id, { name: template.name, lang: template.lang, version: template.version }, { name: old.name, lang: old.lang, version: old.version });
    const applied = input.applyToOpen === true ? await applyToOpen(v, id) : 0;
    return { template, applied };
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
    if (t.usedAt) throw new ConflictError('This template has been used for reports. Archive it instead.');
    if (((await store.assignmentCounts()).get(id) ?? 0) > 0) throw new ConflictError('An assignment uses this template. Archive it instead.');
    try {
      await store.removeTemplate(id);
    } catch (err) {
      // An assignment made meanwhile (the foreign key refuses it).
      if ((err as { code?: unknown })?.code === 'P2003') throw new ConflictError('An assignment uses this template. Archive it instead.');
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

  async function templateVersions(v: SetupViewer, id: string): Promise<TemplateVersionRow[]> {
    assertAdmin(v);
    await templateOr404(id);
    return store.templateVersions(id);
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
    if (template.status === 'ARCHIVED' && (!old || old.templateId !== template.id)) throw new ValidationError('That template is archived. Restore it first.');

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
    return withNames(rows);
  }

  async function createAssignment(v: SetupViewer, input: AssignmentInput): Promise<AssignmentRow> {
    assertAdmin(v);
    const { data, made } = await store.withSetupLock(async (s) => {
      const { data } = await checkAssignment(s, input, null);
      return { data, made: await s.createAssignment(data, v.id) };
    });
    await audit(v, 'assignment.create', made.id, data);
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
    const [row, rows] = await Promise.all([store.settings(scopeKey), store.distribution(scopeKey)]);
    const aiById = row?.autoAi ? (row.autoAiById ?? null) : null;
    let aiBy: SettingsView['aiBy'] = null;
    if (aiById) {
      const [person] = await store.people([aiById]);
      const admins = await store.activeAdminIds();
      aiBy = { id: aiById, name: person?.name ?? 'Removed person', active: !!person && admins.includes(aiById) };
    }
    const userIds = uniq(rows.filter((r) => r.kind === 'USER' && r.userId).map((r) => r.userId!)).sort();
    return {
      ...(row ?? { scopeKey, ...DEFAULT_SETTINGS }),
      aiBy,
      distribution: {
        admins: rows.some((r) => r.kind === 'ADMINS'),
        managers: rows.some((r) => r.kind === 'MANAGERS'),
        userIds,
      },
      noAccess: await withoutAccess(scopeKey, userIds),
    };
  }

  async function saveSettings(v: SetupViewer, scopeKey: string, input: SettingsInput): Promise<SettingsView> {
    assertAdmin(v);
    const scope = await checkScope(scopeKey);
    if (!Number.isInteger(input.consolidationDay) || input.consolidationDay < 1 || input.consolidationDay > 28) throw new ValidationError('The day the report is put together must be from 1 to 28.');
    if (scope === 'all' && input.distribution.managers) throw new ValidationError('The company Managers option is only for one company’s report.');
    const userIds = uniq(input.distribution.userIds).sort();
    if (userIds.length > SETUP_LIMITS.distribution) throw new ValidationError(`Choose at most ${SETUP_LIMITS.distribution} people.`);
    await staffOnly(userIds);

    const before = await getSettings(v, scopeKey);
    let aiChange: { autoAi: boolean; chargedTo: string | null } | null = null;
    // What it was is read inside the same lock and transaction as the save (who turned automatic on stays right).
    await store.withSetupLock(async (s) => {
      const prev = await s.settings(scopeKey);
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
      };
      // ADMINS / MANAGERS rows have no person: the whole list is replaced (never inserted twice).
      const rows: DistributionRow[] = [
        ...(input.distribution.admins ? [{ kind: 'ADMINS' as const, userId: null }] : []),
        ...(input.distribution.managers ? [{ kind: 'MANAGERS' as const, userId: null }] : []),
        ...userIds.map((userId) => ({ kind: 'USER' as const, userId })),
      ];
      await s.saveSettings(row, rows);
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
    listAssignments,
    createAssignment,
    updateAssignment,
    assignmentDefaults,
    assignmentFor,
    options,
    getSettings,
    saveSettings,
  };
}

export type SetupService = ReturnType<typeof createSetupService>;
