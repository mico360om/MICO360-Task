/**
 * Monthly reports (design §4 "Consolidated monthly management report", §7): which consolidated reports a monthly
 * report belongs to, and what a consolidated report says. Pure — nothing here reads a database or the clock.
 *
 * Scopes: `company:<id>` for every active company, plus `all` (the administrators' "All companies"). A project's
 * report belongs to each of its companies and to `all`; a company-only department to its company and `all`; a shared
 * department to `all` only.
 *
 * Contents: a cover, KPIs at a glance (totals over the project reports, each project once — a department's figures
 * are its projects' figures again, so they are shown in its own section and never added in), each approved report
 * condensed (its number fields compared with last month, the first 600 characters of each text field, and its key
 * figures), month-on-month totals, and what is missing. Counts only: no task or milestone titles and no names of
 * people; training and workload never leave the department's own report.
 *
 * Since 21 Dec 2026 also the 12 sections (management-sections.ts): `sections`, `companies`, `kpiChanges`, `recurring` and
 * `earlier` are left out of versions made before, which are still shown the old way.
 */
import { createHash } from 'node:crypto';
import { parseRichHtml, richToPlain } from '../../lib/rich-text';
import { cutChars } from '../ai/ai-text';
import { compareValue, ragOf, type Arrow, type Better } from './compare-rules';
import { stripFigures, type HealthRag, type ReportFigures } from './report-figures';
import type { ReportRow, ReportStatusValue, TargetKind } from './report-store';
import { companyRows, fedSections, kpiChanges, recurringProblems, routedFields, type CompanyRow, type EarlierProblem, type FedSections, type KpiChange, type RecurringProblem } from './management-sections';
import { showsOverdue } from './status-rules';
import type { FieldType } from './template-rules';

export const ALL_SCOPE = 'all';
export const companyScope = (companyId: string): string => `company:${companyId}`;
/** The company of a `company:<id>` scope (null for `all` or anything else). */
export const companyOfScope = (scopeKey: string): string | null => (scopeKey.startsWith('company:') && scopeKey.length > 8 ? scopeKey.slice(8) : null);

/** How much of each text field a condensed report keeps. */
export const TEXT_EXCERPT = 600;

/** The scopes a report belongs to. `projectCompanies`: each project's ACTIVE companies; `departmentScope`: a department's company (null: shared). */
export function scopesOf(
  report: Pick<ReportRow, 'kind' | 'projectId' | 'departmentId'>,
  projectCompanies: ReadonlyMap<string, readonly string[]>,
  departmentScope: ReadonlyMap<string, string | null>,
): string[] {
  const companies =
    report.kind === 'PROJECT'
      ? [...new Set(report.projectId ? (projectCompanies.get(report.projectId) ?? []) : [])]
      : report.departmentId && departmentScope.get(report.departmentId)
        ? [departmentScope.get(report.departmentId)!]
        : [];
  return [...companies.sort().map(companyScope), ALL_SCOPE];
}

/** The tiles of "KPIs at a glance" and of the month-on-month table, and which way is better. */
export const TILE_KEYS = ['projects', 'departments', 'tasksOpened', 'tasksFinished', 'tasksOverdue', 'milestonesDue', 'milestonesFinished', 'meetingsHeld', 'openActions', 'inspectionsDone', 'failedItems', 'healthGreen', 'healthAmber', 'healthRed'] as const;
export type TileKey = (typeof TILE_KEYS)[number];
export const TILE_LABELS: Record<TileKey, string> = {
  projects: 'Project reports',
  departments: 'Department reports',
  tasksOpened: 'Tasks opened',
  tasksFinished: 'Tasks finished',
  tasksOverdue: 'Tasks overdue',
  milestonesDue: 'Milestones due',
  milestonesFinished: 'Milestones finished',
  meetingsHeld: 'Meetings held',
  openActions: 'Open meeting actions',
  inspectionsDone: 'Inspections done',
  failedItems: 'Failed inspection items',
  healthGreen: 'Projects on track',
  healthAmber: 'Projects at risk',
  healthRed: 'Projects in trouble',
};
const TILE_BETTER: Partial<Record<TileKey, Better>> = {
  tasksFinished: 'HIGHER',
  tasksOverdue: 'LOWER',
  milestonesFinished: 'HIGHER',
  openActions: 'LOWER',
  inspectionsDone: 'HIGHER',
  failedItems: 'LOWER',
  healthGreen: 'HIGHER',
  healthAmber: 'LOWER',
  healthRed: 'LOWER',
};

export interface Tile {
  key: TileKey;
  label: string;
  value: number;
}

export interface CondensedNumber {
  fieldId: string;
  label: string;
  type: FieldType;
  value: number | null;
  last: number | null;
  target: number | null;
  better: Better | null;
  rag: 'green' | 'amber' | 'red' | null;
  change: number | null;
  arrow: Arrow | null;
  good: boolean | null;
  /** One of the 12 sections shows it: its own project or department needn't repeat it. */
  routed?: boolean;
}

export interface CondensedText {
  fieldId: string;
  label: string;
  /** Plain text, at most TEXT_EXCERPT characters. */
  text: string;
  /** The answer was longer. */
  cut: boolean;
  routed?: boolean;
}

/** A report's figures as the consolidated report keeps them (training and workload never). */
export type KeyFigures = Pick<ReportFigures, 'tasks' | 'milestones' | 'health' | 'risks' | 'meetings' | 'inspections' | 'kpis' | 'projectKpis'> & { projects?: number };

export interface Condensed {
  reportId: string;
  targetKey: string;
  kind: TargetKind;
  /** The project's or department's id. */
  id: string;
  name: string;
  status: ReportStatusValue;
  /** Its save counter and reopen count when it was taken (what the inputs hash is made of). */
  version: number;
  reopenCount: number;
  approvedAt: string | null;
  numbers: CondensedNumber[];
  texts: CondensedText[];
  figures: KeyFigures | null;
}

export interface MissingReport {
  target: { key: string; kind: TargetKind; id: string; name: string };
  reportId: string;
  status: ReportStatusValue;
  dueOn: string;
  overdue: boolean;
}

export interface MonthOnMonthRow {
  key: TileKey;
  label: string;
  now: number;
  last: number | null;
  change: number | null;
  good: boolean | null;
}

export interface ManagementContent {
  cover: { scopeKey: string; scopeName: string; month: string; reports: number; approved: number; missing: number; builtOn: string };
  kpis: Tile[];
  projects: Condensed[];
  departments: Condensed[];
  monthOnMonth: MonthOnMonthRow[];
  missing: MissingReport[];
  /** What the approved reports gave to sections 3 to 12 (a section nobody gave anything to is left out). */
  sections?: FedSections;
  /** Company-wise performance: the scope's own companies only. */
  companies?: CompanyRow[];
  kpiChanges?: KpiChange[];
  recurring?: RecurringProblem[];
  /** What earlier months' approved reports said under Challenges: for the AI's facts, never sent to the page. */
  earlier?: EarlierProblem[];
}

export interface ContentNames {
  /** The company's name, or "All companies". */
  scope: string;
  /** Each target's name (project / department). */
  targets: ReadonlyMap<string, string>;
  /** Today in the site's time zone (what "overdue" is measured against, and the cover's day). */
  today: string;
  /** The scope's companies (a company's report: itself only), and each report's companies by report id. */
  companies?: readonly { id: string; name: string }[];
  companiesOf?: ReadonlyMap<string, readonly string[]>;
  /** The approved reports of the month before last, for the problems that came back. */
  before?: readonly ReportRow[];
}

const NUMERIC: ReadonlySet<FieldType> = new Set<FieldType>(['NUMBER', 'MONEY', 'PERCENT', 'RATING']);
const TEXTUAL: ReadonlySet<FieldType> = new Set<FieldType>(['SHORT_TEXT', 'LONG_TEXT']);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const targetId = (r: Pick<ReportRow, 'kind' | 'projectId' | 'departmentId'>) => (r.kind === 'PROJECT' ? r.projectId : r.departmentId) ?? '';

/** Plain text of an answer: long text is stored as cleaned HTML. */
function plainOf(type: FieldType, v: unknown): string {
  if (typeof v !== 'string') return '';
  const text = type === 'LONG_TEXT' ? richToPlain(parseRichHtml(v)) : v;
  return text.trim();
}

/** The figures the consolidated report may carry: known blocks only, training and workload taken out. */
export function keyFigures(raw: unknown): KeyFigures | null {
  const f = stripFigures((raw as ReportFigures | null) ?? null, { admin: false, trainingManager: false });
  if (!f || typeof f !== 'object' || !f.tasks) return null;
  return {
    tasks: f.tasks,
    milestones: f.milestones,
    health: f.health,
    risks: f.risks ?? [],
    meetings: f.meetings,
    inspections: f.inspections,
    kpis: f.kpis ?? [],
    projectKpis: f.projectKpis ?? [],
    ...(typeof f.projects === 'number' ? { projects: f.projects } : {}),
  };
}

function condense(r: ReportRow, last: ReportRow | undefined, name: string): Condensed {
  const numbers: CondensedNumber[] = [];
  const texts: CondensedText[] = [];
  const routed = routedFields(r);
  const mark = (id: string) => (routed.has(id) ? { routed: true } : {});
  for (const section of r.structure) {
    for (const f of section.fields) {
      if (NUMERIC.has(f.type)) {
        const value = num(r.answers[f.id]);
        const before = last ? num(last.answers[f.id]) : null;
        const better = f.better ?? null;
        const cmp = compareValue(value, before, better ?? undefined);
        numbers.push({ fieldId: f.id, label: f.label, type: f.type, value, last: before, target: f.target ?? null, better, rag: f.target !== undefined ? ragOf(value, f.target, better ?? 'HIGHER') : null, ...cmp, ...mark(f.id) });
      } else if (TEXTUAL.has(f.type)) {
        const full = plainOf(f.type, r.answers[f.id]);
        if (full) texts.push({ fieldId: f.id, label: f.label, text: cutChars(full, TEXT_EXCERPT), cut: full.length > TEXT_EXCERPT, ...mark(f.id) });
      }
    }
  }
  return {
    reportId: r.id,
    targetKey: r.targetKey,
    kind: r.kind,
    id: targetId(r),
    name,
    status: r.status,
    version: r.version,
    reopenCount: r.reopenCount,
    approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
    numbers,
    texts,
    figures: keyFigures(r.figures),
  };
}

/** The tile totals of these condensed reports (project figures only, each project once). */
function totals(projects: Condensed[], departments: Condensed[]): Record<TileKey, number> {
  const t = Object.fromEntries(TILE_KEYS.map((k) => [k, 0])) as Record<TileKey, number>;
  const seen = new Set<string>();
  for (const p of projects) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    t.projects += 1;
    const f = p.figures;
    if (!f) continue;
    t.tasksOpened += f.tasks.opened;
    t.tasksFinished += f.tasks.finished;
    t.tasksOverdue += f.tasks.overdue;
    t.milestonesDue += f.milestones.due;
    t.milestonesFinished += f.milestones.finished;
    t.meetingsHeld += f.meetings.held;
    t.openActions += f.meetings.openActions;
    t.inspectionsDone += f.inspections.done;
    t.failedItems += f.inspections.failedItems;
    const rag: HealthRag | null = f.health.rag;
    if (rag === 'GREEN') t.healthGreen += 1;
    if (rag === 'AMBER') t.healthAmber += 1;
    if (rag === 'RED') t.healthRed += 1;
  }
  t.departments = new Set(departments.map((d) => d.id)).size;
  return t;
}

const byName = (a: { name: string; targetKey: string }, b: { name: string; targetKey: string }) => a.name.localeCompare(b.name) || a.targetKey.localeCompare(b.targetKey);

/**
 * The consolidated report of a scope and month. `reports`: every monthly report of the month in the scope (any
 * status: the approved ones are condensed, the others listed as missing); `lastMonthReports`: the scope's reports of
 * the month before (only approved ones are compared with).
 */
export function buildContent(scopeKey: string, month: string, reports: readonly ReportRow[], lastMonthReports: readonly ReportRow[], names: ContentNames): ManagementContent {
  const last = new Map(lastMonthReports.filter((r) => r.status === 'APPROVED').map((r) => [r.targetKey, r]));
  const nameOf = (r: ReportRow) => names.targets.get(r.targetKey) ?? '';
  const approved = reports.filter((r) => r.status === 'APPROVED');
  const condensed = approved.map((r) => condense(r, last.get(r.targetKey), nameOf(r)));
  const projects = condensed.filter((c) => c.kind === 'PROJECT').sort(byName);
  const departments = condensed.filter((c) => c.kind === 'DEPARTMENT').sort(byName);
  const missing = reports
    .filter((r) => r.status !== 'APPROVED')
    .map((r) => ({
      target: { key: r.targetKey, kind: r.kind, id: targetId(r), name: nameOf(r) },
      reportId: r.id,
      status: r.status,
      dueOn: r.dueOn,
      overdue: showsOverdue(r, names.today),
    }))
    .sort((a, b) => byName({ name: a.target.name, targetKey: a.target.key }, { name: b.target.name, targetKey: b.target.key }));

  const history = [...last.values(), ...(names.before ?? []).filter((r) => r.status === 'APPROVED')];
  const problems = recurringProblems(month, [...approved.map((r, i) => ({ r, c: condensed[i]! })), ...history.map((r) => ({ r, c: condense(r, undefined, nameOf(r)) }))]);

  const now = totals(projects, departments);
  const lastCondensed = [...last.values()].map((r) => condense(r, undefined, nameOf(r)));
  const before = lastCondensed.length ? totals(lastCondensed.filter((c) => c.kind === 'PROJECT'), lastCondensed.filter((c) => c.kind === 'DEPARTMENT')) : null;

  return {
    cover: { scopeKey, scopeName: names.scope, month, reports: reports.length, approved: approved.length, missing: missing.length, builtOn: names.today },
    kpis: TILE_KEYS.map((key) => ({ key, label: TILE_LABELS[key], value: now[key] })),
    projects,
    departments,
    monthOnMonth: TILE_KEYS.map((key) => {
      const cmp = compareValue(now[key], before ? before[key] : null, TILE_BETTER[key]);
      return { key, label: TILE_LABELS[key], now: now[key], last: before ? before[key] : null, change: cmp.change, good: cmp.good };
    }),
    missing,
    sections: fedSections(approved, last, nameOf),
    companies: companyRows(reports, projects, (r) => showsOverdue(r, names.today), names.companies ?? [], names.companiesOf ?? new Map(), scopeKey === ALL_SCOPE),
    kpiChanges: kpiChanges([...projects, ...departments]),
    recurring: problems.recurring,
    earlier: problems.earlier,
  };
}

/**
 * What a consolidated report was made from: the approved reports, each with its save counter and reopen count,
 * sorted. A reopened and re-approved report changes it; a report still being written doesn't.
 */
export function inputsHash(reports: readonly Pick<ReportRow, 'id' | 'status' | 'version' | 'reopenCount'>[]): string {
  const parts = reports
    .filter((r) => r.status === 'APPROVED')
    .map((r) => `${r.id}:${r.version}:${r.reopenCount}`)
    .sort();
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}
