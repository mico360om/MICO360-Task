/**
 * Monthly report improvements (owner, 21 Dec 2026), the consolidated report's 12 sections: what each approved report's
 * template sections gave to each of them, the company-wise comparison, the significant KPI changes and the recurring
 * problems. Pure, and worked out from approved reports only.
 *
 * Privacy: people's own answers, and counts; never a task title or a name pulled in automatically. A company's report is
 * given its own reports only, so nothing here can name another company: company rows come from `companies`, which the
 * caller limits to the scope.
 */
import { parseRichHtml, richToPlain } from '../../lib/rich-text';
import { cutChars } from '../ai/ai-text';
import { compareValue, ragOf, type Arrow } from './compare-rules';
import type { Condensed } from './consolidate';
import type { ReportRow, TargetKind } from './report-store';
import { goesToOf, type FedSection } from './section-targets';
import { matrixCells, type FieldType, type MatrixCell, type MatrixKind, type TemplateField } from './template-rules';

/** How much of a text the 12 sections show, and of a table's rows. */
export const SECTION_TEXT = 2000;
export const SECTION_ROWS = 30;

export interface EntryNumber {
  value: number;
  last: number | null;
  target: number | null;
  rag: 'green' | 'amber' | 'red' | null;
  change: number | null;
  arrow: Arrow | null;
  good: boolean | null;
  currency?: string;
}

/** One answer, as a section shows it: exactly one of text, day, yes, items, number, table or matrix. */
export interface EntryField {
  fieldId: string;
  type: FieldType;
  label: string;
  text?: string;
  /** The answer was longer. */
  cut?: boolean;
  day?: string;
  yes?: boolean;
  items?: string[];
  number?: EntryNumber;
  table?: { columns: string[]; rows: string[][]; more: number };
  /** The rows with an answer; a cell is the kind its column has (null: left empty). */
  matrix?: { columns: { label: string; kind: MatrixKind }[]; rows: { label: string; cells: (MatrixCell | null)[] }[] };
}

/** What one template section of one approved report gave. */
export interface SectionEntry {
  reportId: string;
  targetKey: string;
  kind: TargetKind;
  id: string;
  /** The project or department. */
  name: string;
  /** The template section's title. */
  title: string;
  fields: EntryField[];
}
export type FedSections = Partial<Record<FedSection, SectionEntry[]>>;

const NUMERIC: ReadonlySet<FieldType> = new Set<FieldType>(['NUMBER', 'MONEY', 'PERCENT', 'RATING']);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Plain text of an answer: long text is stored as cleaned HTML. */
export function plainAnswer(type: FieldType, v: unknown): string {
  if (typeof v !== 'string') return '';
  return (type === 'LONG_TEXT' ? richToPlain(parseRichHtml(v)) : v).trim();
}

function entryField(f: TemplateField, v: unknown, before: unknown): EntryField | null {
  const base = { fieldId: f.id, type: f.type, label: f.label };
  if (NUMERIC.has(f.type)) {
    const value = num(v);
    if (value === null) return null;
    const last = num(before);
    return { ...base, number: { value, last, target: f.target ?? null, rag: f.target !== undefined ? ragOf(value, f.target, f.better ?? 'HIGHER') : null, ...compareValue(value, last, f.better), ...(f.currency ? { currency: f.currency } : {}) } };
  }
  switch (f.type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT': {
      const full = plainAnswer(f.type, v);
      return full ? { ...base, text: cutChars(full, SECTION_TEXT), ...(full.length > SECTION_TEXT ? { cut: true } : {}) } : null;
    }
    case 'CHOICE':
      return typeof v === 'string' && v ? { ...base, text: v } : null;
    case 'DATE':
      return typeof v === 'string' && v ? { ...base, day: v } : null;
    case 'YES_NO':
      return typeof v === 'boolean' ? { ...base, yes: v } : null;
    case 'MULTI_CHOICE': {
      const items = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [];
      return items.length ? { ...base, items } : null;
    }
    case 'TABLE': {
      const columns = f.columns ?? [];
      const rows = (Array.isArray(v) ? v : [])
        .map((r) => columns.map((c) => {
          const cell = r && typeof r === 'object' ? (r as Record<string, unknown>)[c.id] : null;
          return typeof cell === 'number' ? String(cell) : typeof cell === 'string' ? cell.trim() : '';
        }))
        .filter((r) => r.some(Boolean));
      return rows.length ? { ...base, table: { columns: columns.map((c) => c.label), rows: rows.slice(0, SECTION_ROWS), more: Math.max(0, rows.length - SECTION_ROWS) } } : null;
    }
    case 'MATRIX': {
      const rows = matrixCells(f, v).filter((r) => r.cells.some((c) => c !== null));
      return rows.length ? { ...base, matrix: { columns: (f.columns ?? []).map((c) => ({ label: c.label, kind: c.type })), rows } } : null;
    }
    default:
      // FILE: read in the report itself. AUTO: the figures stay with their own project or department.
      return null;
  }
}

/** Where a report's template section goes; a project's achievements are its progress ("Department achievements" is the departments'). */
export function sectionOf(kind: TargetKind, s: { id: string; goesTo?: ReturnType<typeof goesToOf> | 'none' }): FedSection | null {
  const to = goesToOf(s as Parameters<typeof goesToOf>[0]);
  return to === 'achievements' && kind === 'PROJECT' ? 'projects' : to;
}

/** The ids of a report's fields that one of the 12 sections shows (so its own project or department needn't repeat them). */
export function routedFields(r: Pick<ReportRow, 'kind' | 'structure'>): Set<string> {
  return new Set(r.structure.filter((s) => sectionOf(r.kind, s)).flatMap((s) => s.fields.map((f) => f.id)));
}

const byName = (a: { name: string; targetKey: string }, b: { name: string; targetKey: string }) => a.name.localeCompare(b.name) || a.targetKey.localeCompare(b.targetKey);
const targetId = (r: Pick<ReportRow, 'kind' | 'projectId' | 'departmentId'>) => (r.kind === 'PROJECT' ? r.projectId : r.departmentId) ?? '';

/** Sections 3 to 12 from the approved reports (`last`: each target's approved report of the month before). */
export function fedSections(approved: readonly ReportRow[], last: ReadonlyMap<string, ReportRow>, nameOf: (r: ReportRow) => string): FedSections {
  const out: FedSections = {};
  for (const r of [...approved].map((x) => ({ r: x, name: nameOf(x), targetKey: x.targetKey })).sort(byName)) {
    for (const s of r.r.structure) {
      const to = sectionOf(r.r.kind, s);
      if (!to) continue;
      const fields = s.fields.map((f) => entryField(f, r.r.answers[f.id], last.get(r.targetKey)?.answers[f.id])).filter((x): x is EntryField => !!x);
      if (!fields.length) continue;
      (out[to] ??= []).push({ reportId: r.r.id, targetKey: r.targetKey, kind: r.r.kind, id: targetId(r.r), name: r.name, title: s.title, fields });
    }
  }
  return out;
}

// ---------------------------------------------------------------- company-wise performance

export interface CompanyRow {
  /** Null: the departments every company shares (All companies only). */
  companyId: string | null;
  name: string;
  reports: number;
  approved: number;
  overdue: number;
  tasksFinished: number;
  tasksOverdue: number;
  milestonesDue: number;
  milestonesFinished: number;
  healthGreen: number;
  healthAmber: number;
  healthRed: number;
}

/**
 * One row for each company of the scope that has a report this month (a project of two companies counts for each), and in
 * "All companies" one for the shared departments. `companiesOf`: each report's companies; only those in `companies` are used.
 */
export function companyRows(
  reports: readonly ReportRow[],
  projects: readonly Condensed[],
  overdue: (r: ReportRow) => boolean,
  companies: readonly { id: string; name: string }[],
  companiesOf: ReadonlyMap<string, readonly string[]>,
  shared: boolean,
): CompanyRow[] {
  const condensed = new Map(projects.map((p) => [p.reportId, p]));
  const row = (companyId: string | null, name: string, mine: readonly ReportRow[]): CompanyRow => {
    const out: CompanyRow = { companyId, name, reports: mine.length, approved: 0, overdue: 0, tasksFinished: 0, tasksOverdue: 0, milestonesDue: 0, milestonesFinished: 0, healthGreen: 0, healthAmber: 0, healthRed: 0 };
    for (const r of mine) {
      if (r.status === 'APPROVED') out.approved += 1;
      else if (overdue(r)) out.overdue += 1;
      const f = condensed.get(r.id)?.figures;
      if (!f) continue;
      out.tasksFinished += f.tasks.finished;
      out.tasksOverdue += f.tasks.overdue;
      out.milestonesDue += f.milestones.due;
      out.milestonesFinished += f.milestones.finished;
      if (f.health.rag === 'GREEN') out.healthGreen += 1;
      if (f.health.rag === 'AMBER') out.healthAmber += 1;
      if (f.health.rag === 'RED') out.healthRed += 1;
    }
    return out;
  };
  const rows = [...companies].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((c) => row(c.id, c.name, reports.filter((r) => companiesOf.get(r.id)?.includes(c.id))));
  const none = shared ? reports.filter((r) => !companies.some((c) => companiesOf.get(r.id)?.includes(c.id))) : [];
  return [...rows.filter((r) => r.reports > 0), ...(none.length ? [row(null, '', none)] : [])];
}

// ---------------------------------------------------------------- significant KPI changes

/** A change of a fifth or more is significant, and so is a missed target. */
export const SIGNIFICANT_CHANGE = 0.2;
export const KPI_CHANGES_MAX = 40;

export interface KpiChange {
  targetKey: string;
  kind: TargetKind;
  id: string;
  name: string;
  label: string;
  type: FieldType | 'PROJECT_KPI';
  unit?: string;
  value: number;
  last: number | null;
  target: number | null;
  missed: boolean;
  /** Per cent against last month (null: no last month, or it was 0). */
  pct: number | null;
  good: boolean | null;
}

export function kpiChanges(reports: readonly Condensed[]): KpiChange[] {
  const out: KpiChange[] = [];
  for (const r of reports) {
    const of = { targetKey: r.targetKey, kind: r.kind, id: r.id, name: r.name };
    for (const n of r.numbers) {
      if (n.value === null) continue;
      const missed = n.rag === 'red' || n.rag === 'amber';
      const share = n.last !== null && n.last !== 0 ? (n.value - n.last) / Math.abs(n.last) : null;
      const moved = share !== null ? Math.abs(share) >= SIGNIFICANT_CHANGE - 1e-9 : n.last === 0 && n.value !== 0;
      if (missed || moved) out.push({ ...of, label: n.label, type: n.type, value: n.value, last: n.last, target: n.target, missed, pct: share === null ? null : Math.round(share * 100), good: n.good });
    }
    // A department's figures repeat its projects' KPIs: they are named under the project.
    if (r.kind !== 'PROJECT') continue;
    for (const k of r.figures?.projectKpis ?? []) {
      const rag = ragOf(k.value, k.target, k.direction);
      if (k.value !== null && (rag === 'red' || rag === 'amber')) out.push({ ...of, label: k.name, type: 'PROJECT_KPI', ...(k.unit ? { unit: k.unit } : {}), value: k.value, last: null, target: k.target, missed: true, pct: null, good: false });
    }
  }
  const weight = (c: KpiChange) => (c.missed ? 0 : c.good === false ? 1 : 2);
  return out.sort((a, b) => weight(a) - weight(b) || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0) || byName(a, b) || a.label.localeCompare(b.label)).slice(0, KPI_CHANGES_MAX);
}

// ---------------------------------------------------------------- recurring problems

export interface ProblemPlace {
  targetKey: string;
  kind: TargetKind;
  id: string;
  name: string;
  month: string;
}
export type ProblemCode = 'written' | 'red' | 'overdueTasks' | 'failedItems' | 'missedTarget';
export interface RecurringProblem {
  code: ProblemCode;
  /** `written`: this month's words; `missedTarget`: the KPI's label; else empty (the code says it). */
  text: string;
  places: ProblemPlace[];
}
/** What earlier approved reports said under Challenges and risks (the AI may point at these too). */
export interface EarlierProblem extends ProblemPlace {
  text: string;
}

export const RECURRING_MAX = 12;
/** How many months before this one are looked at. */
export const RECURRING_MONTHS = 2;
export const PROBLEM_TEXT = 200;
/** Comparing the problems stays quick however long the reports are: at most this many of each report, and of each its first words. */
export const PROBLEMS_PER_REPORT = 30;
const PROBLEM_READ = 1000;
/** The different problems of one month that are followed. */
export const PROBLEM_GROUPS = 1500;
const PLACES_MAX = 12;

const STOP = new Set(
  ('the a an and or of in on at to for with by from is are was were be been has have had this that these those it its as not no we our they their still due will can more some all one two new also only which who what when ' +
    'في من على إلى الى عن مع هذا هذه ذلك التي الذي كان كانت لم لا ما قد أن ان إن او أو ثم كل بعض بعد قبل بسبب').split(' '),
);
/** The words that say what a problem is about: lower case, no Arabic vowel marks, no small words, a plain English plural made single. */
export function problemWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
    .map((w) => (/^[a-z]{4,}s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .map((w) => (/^ال.{3,}/.test(w) ? w.slice(2) : w));
  return new Set(words);
}

/** The same problem: at least two words in common, and they are half of the shorter one's or 40 % of both together. */
export function sameProblem(a: Set<string>, b: Set<string>): boolean {
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  if (common < 2) return false;
  const small = Math.min(a.size, b.size);
  return common / (a.size + b.size - common) >= 0.4 || (common >= 3 && common / small >= 0.6);
}

/** The first PROBLEMS_PER_REPORT problems a report writes under Challenges and risks: each line of its texts, and each table row's first words. */
function writtenProblems(r: ReportRow): Array<{ text: string; words: Set<string> }> {
  const out: string[] = [];
  for (const s of r.structure) {
    if (sectionOf(r.kind, s) !== 'challenges') continue;
    for (const f of s.fields) {
      const v = r.answers[f.id];
      if (f.type === 'SHORT_TEXT' || f.type === 'LONG_TEXT') out.push(...plainAnswer(f.type, v).split(/\n+|(?<=[.!?؟])\s+/));
      else if (f.type === 'TABLE' && Array.isArray(v)) {
        const col = (f.columns ?? []).find((c) => c.type !== 'number');
        if (col) for (const row of v) if (row && typeof row === 'object' && typeof (row as Record<string, unknown>)[col.id] === 'string') out.push((row as Record<string, string>)[col.id]!);
      }
    }
  }
  const found: Array<{ text: string; words: Set<string> }> = [];
  for (const line of out) {
    if (found.length >= PROBLEMS_PER_REPORT) break;
    const text = line.replace(/^[\s•\-–*\d.)]+/, '').trim();
    const words = problemWords(text.slice(0, PROBLEM_READ));
    if (words.size >= 2) found.push({ text, words });
  }
  return found;
}

const placeKey = (p: ProblemPlace) => `${p.targetKey}|${p.month}`;
/** It is in the reports of two months or more, or of two projects or departments in one month; and still there this month. */
export function recurs(places: readonly ProblemPlace[], month: string): boolean {
  const now = new Set(places.filter((p) => p.month === month).map((p) => p.targetKey));
  return now.size > 0 && (now.size >= 2 || new Set(places.map((p) => p.month)).size >= 2);
}

/**
 * The problems that came back: in the approved reports of two months or more, or of two projects or departments this
 * month. `reports`: approved reports of this month and the RECURRING_MONTHS before it, in the same scope. A written
 * problem comes first; the ones from figures (in trouble, overdue tasks, failed inspection items, a missed target)
 * count projects only, as a department's figures are its projects'.
 */
export function recurringProblems(month: string, reports: ReadonlyArray<{ r: ReportRow; c: Condensed }>): { recurring: RecurringProblem[]; earlier: EarlierProblem[] } {
  const place = (x: { r: ReportRow; c: Condensed }): ProblemPlace => ({ targetKey: x.r.targetKey, kind: x.r.kind, id: x.c.id, name: x.c.name, month: x.r.month });
  // This month's words first: a group is named by them.
  const ordered = [...reports].sort((a, b) => b.r.month.localeCompare(a.r.month) || byName(a.c, b.c));
  const groups: Array<{ text: string; words: Set<string>; places: ProblemPlace[] }> = [];
  // Which groups a word is in: only those can be the same problem.
  const byWord = new Map<string, number[]>();
  const sameAs = (words: Set<string>) => {
    let first = -1;
    const looked = new Set<number>();
    for (const w of words)
      for (const i of byWord.get(w) ?? []) {
        if (first >= 0 && i >= first) break;
        if (looked.has(i)) continue;
        looked.add(i);
        if (sameProblem(groups[i]!.words, words)) first = i;
      }
    return groups[first];
  };
  const earlier: EarlierProblem[] = [];
  const figures = new Map<string, { code: ProblemCode; text: string; places: ProblemPlace[] }>();
  const add = (list: ProblemPlace[], p: ProblemPlace) => {
    if (!list.some((x) => placeKey(x) === placeKey(p))) list.push(p);
  };
  for (const x of ordered) {
    const p = place(x);
    for (const { text, words } of writtenProblems(x.r)) {
      const g = sameAs(words);
      if (g) add(g.places, p);
      // One that isn't in this month's reports can't be a problem that came back: only this month's start a group.
      else if (x.r.month === month && groups.length < PROBLEM_GROUPS) {
        for (const w of words) byWord.set(w, [...(byWord.get(w) ?? []), groups.length]);
        groups.push({ text: cutChars(text, PROBLEM_TEXT), words, places: [p] });
      }
      if (x.r.month !== month) earlier.push({ ...p, text: cutChars(text, PROBLEM_TEXT) });
    }
    const seen = (code: ProblemCode, text = '') => {
      const key = `${code}|${text.toLowerCase()}`;
      if (!figures.has(key)) figures.set(key, { code, text, places: [] });
      add(figures.get(key)!.places, p);
    };
    for (const n of x.c.numbers) if (n.rag === 'red') seen('missedTarget', n.label);
    if (x.r.kind !== 'PROJECT' || !x.c.figures) continue;
    if (x.c.figures.health.rag === 'RED') seen('red');
    if (x.c.figures.tasks.overdue > 0) seen('overdueTasks');
    if (x.c.figures.inspections.failedItems > 0) seen('failedItems');
  }
  const order = (a: { places: unknown[] }, b: { places: unknown[] }) => b.places.length - a.places.length;
  const written = groups.filter((g) => recurs(g.places, month)).sort(order).map((g): RecurringProblem => ({ code: 'written', text: g.text, places: g.places }));
  const counted = [...figures.values()].filter((g) => recurs(g.places, month)).sort(order);
  return { recurring: [...written, ...counted].slice(0, RECURRING_MAX).map((g) => ({ ...g, places: g.places.slice(0, PLACES_MAX) })), earlier: earlier.slice(0, 60) };
}
