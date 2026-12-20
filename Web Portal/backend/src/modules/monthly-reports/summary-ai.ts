/**
 * Monthly reports (design §4 "AI summary", §7 "AI"): the consolidated report's summary for management — highlights,
 * challenges, risks, delays and recommendations, each item pointing to the project or department it came from.
 *
 * The safeguards of ai-projects/status-report.ts: the server works out every fact (from the consolidated content,
 * which holds counts and the approved reports' own words only); a plain summary is built from the same facts at once,
 * so there is always one, with AI off, slow or failing; an AI item that names a number the facts don't hold
 * (numbers.ts onlyKnownNumbers) or points to a source that isn't in the facts is replaced by the plain item at its
 * place. Pure — the job that asks the AI is in management-service.ts.
 */
import { createHash } from 'node:crypto';
import { ValidationError } from '../../lib/http-errors';
import { translateText } from '../../lib/server-i18n';
import { cutChars, wellFormed } from '../ai/ai-text';
import type { AnswerSchema } from '../ai/ai-completion';
import { numberSet, onlyKnownNumbers } from '../ai-projects/numbers';
import { tr, writeIn } from '../ai-projects/lang';
import type { Condensed, ManagementContent } from './consolidate';
import type { HealthRag } from './report-figures';
import type { ReportStatusValue, TemplateLang } from './report-store';
import { monthName } from './report-words';

export const SUMMARY_PARTS = ['highlights', 'challenges', 'risks', 'delays', 'recommendations'] as const;
export type SummaryPart = (typeof SUMMARY_PARTS)[number];
export type SourceKind = 'project' | 'department' | 'scope';

export interface SummarySource {
  kind: SourceKind;
  id: string;
  name: string;
}
export interface SummaryItem {
  text: string;
  source: SummarySource;
}
export type ManagementSummary = Record<SummaryPart, SummaryItem[]>;

/** One project, department or the scope itself, as the AI is told it. */
export interface FactSource {
  kind: SourceKind;
  id: string;
  name: string;
  /** Approved (in the report), or still missing with its status. */
  approved: boolean;
  status: ReportStatusValue | null;
  overdue: boolean;
  rag: HealthRag | null;
  healthCounts: Record<HealthRag, number> | null;
  tasks: { opened: number; finished: number; overdue: number } | null;
  milestones: { due: number; finished: number } | null;
  meetings: { held: number; openActions: number } | null;
  inspections: { done: number; failedItems: number } | null;
  risks: string[];
  numbers: { label: string; value: number | null; last: number | null; target: number | null; rag: string | null; good: boolean | null }[];
  texts: { label: string; text: string }[];
}

export interface SummaryFacts {
  scopeKey: string;
  scopeName: string;
  month: string;
  reports: number;
  approved: number;
  totals: { key: string; label: string; now: number; last: number | null }[];
  sources: FactSource[];
}

/** At most this many items in a part, and characters in an item (longer AI words are cut). */
export const ITEMS_MAX = 8;
export const ITEM_MAX = 400;
/** An administrator's edited item may be longer. */
export const EDITED_ITEM_MAX = 1000;

const keyOf = (kind: string, id: string) => `${kind}:${id}`;

function sourceOf(c: Condensed): FactSource {
  const f = c.figures;
  return {
    kind: c.kind === 'PROJECT' ? 'project' : 'department',
    id: c.id,
    name: c.name,
    approved: true,
    status: c.status,
    overdue: false,
    rag: f?.health.rag ?? null,
    healthCounts: f?.health.counts ?? null,
    tasks: f ? { opened: f.tasks.opened, finished: f.tasks.finished, overdue: f.tasks.overdue } : null,
    milestones: f ? { ...f.milestones } : null,
    meetings: f ? { ...f.meetings } : null,
    inspections: f ? { ...f.inspections } : null,
    risks: (f?.risks ?? []).map((r) => (r.project ? `${r.project}: ${r.text}` : r.text)),
    numbers: c.numbers.map((x) => ({ label: x.label, value: x.value, last: x.last, target: x.target, rag: x.rag, good: x.good })),
    texts: c.texts.map((t) => ({ label: t.label, text: t.text })),
  };
}

/** The facts of a consolidated report: everything the summary may say, and every source it may point to. */
export function summaryFacts(content: ManagementContent): SummaryFacts {
  const c = content.cover;
  const scope: FactSource = {
    kind: 'scope',
    id: c.scopeKey,
    name: c.scopeName,
    approved: true,
    status: null,
    overdue: false,
    rag: null,
    healthCounts: null,
    tasks: null,
    milestones: null,
    meetings: null,
    inspections: null,
    risks: [],
    numbers: [],
    texts: [],
  };
  const missing: FactSource[] = content.missing.map((m) => ({
    ...scope,
    kind: m.target.kind === 'PROJECT' ? 'project' : 'department',
    id: m.target.id,
    name: m.target.name,
    approved: false,
    status: m.status,
    overdue: m.overdue,
  }));
  return {
    scopeKey: c.scopeKey,
    scopeName: c.scopeName,
    month: c.month,
    reports: c.reports,
    approved: c.approved,
    totals: content.monthOnMonth.map((r) => ({ key: r.key, label: r.label, now: r.now, last: r.last })),
    sources: [scope, ...content.projects.map(sourceOf), ...content.departments.map(sourceOf), ...missing],
  };
}

const counts = (o: Record<string, number> | null) => (o ? Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ') : '');

/**
 * The facts as the AI is given them. `withIds` false: the same without the sources' ids, which is what the number check
 * reads (an id's digits are not figures the AI may use).
 */
export function summaryFactsText(f: SummaryFacts, withIds = true): string {
  const tag = (kind: string, id: string) => (withIds ? `[source ${kind}:${id}]` : '[source]');
  const lines = [
    `Consolidated monthly management report: ${f.scopeName} (${tag('scope', f.scopeKey)}). Month: ${f.month} (${monthName(f.month)}).`,
    `Reports: ${f.approved} of ${f.reports} approved.`,
    `Totals (this month / last month): ${f.totals.map((t) => `${t.label} ${t.now}${t.last === null ? '' : ` / ${t.last}`}`).join('; ')}.`,
  ];
  for (const s of f.sources) {
    if (s.kind === 'scope') continue;
    const head = `${tag(s.kind, s.id)} ${s.kind === 'project' ? 'Project' : 'Department'} "${s.name}"`;
    if (!s.approved) {
      lines.push(`${head}: report not approved (status ${s.status}${s.overdue ? ', overdue' : ''}).`);
      continue;
    }
    const parts = [
      s.rag ? `health ${s.rag}` : s.healthCounts ? `projects by health: ${counts(s.healthCounts)}` : '',
      s.tasks ? `tasks opened ${s.tasks.opened}, finished ${s.tasks.finished}, overdue ${s.tasks.overdue}` : '',
      s.milestones ? `milestones finished ${s.milestones.finished} of ${s.milestones.due} due` : '',
      s.meetings ? `meetings held ${s.meetings.held}, open meeting actions ${s.meetings.openActions}` : '',
      s.inspections ? `inspections done ${s.inspections.done}, failed items ${s.inspections.failedItems}` : '',
      s.risks.length ? `risks: ${s.risks.join(' | ')}` : 'risks: none',
      ...s.numbers.map((x) => `${x.label}: ${x.value ?? 'not given'}${x.last !== null ? ` (last month ${x.last})` : ''}${x.target !== null ? ` (target ${x.target}${x.rag ? `, ${x.rag}` : ''})` : ''}`),
      ...s.texts.map((t) => `${t.label}: "${t.text.replace(/\s+/g, ' ')}"`),
    ].filter(Boolean);
    lines.push(`${head}: ${parts.join('; ')}.`);
  }
  return lines.join('\n');
}

/** The cache key: the same facts in the same language never ask the AI twice. */
export function summaryHash(f: SummaryFacts, lang: TemplateLang): string {
  return createHash('sha256').update(`${summaryFactsText(f)}\nlang:${lang}`).digest('hex');
}

export const STATUS_WORD: Record<ReportStatusValue, string> = {
  PENDING: 'not started',
  DRAFT: 'being written',
  SUBMITTED: 'submitted',
  UNDER_REVIEW: 'under review',
  RETURNED: 'returned',
  APPROVED: 'approved',
};

/** The plain summary: the facts in fixed sentences, in the building administrator's language. */
export function plainSummary(f: SummaryFacts, lang: TemplateLang = 'en'): ManagementSummary {
  const T = tr(lang);
  const scope = f.sources.find((s) => s.kind === 'scope')!;
  const src = (s: FactSource): SummarySource => ({ kind: s.kind, id: s.id, name: s.name });
  const item = (s: FactSource, text: string): SummaryItem => ({ text, source: src(s) });
  const reported = f.sources.filter((s) => s.kind !== 'scope' && s.approved);
  const missing = f.sources.filter((s) => s.kind !== 'scope' && !s.approved);
  const out: ManagementSummary = { highlights: [], challenges: [], risks: [], delays: [], recommendations: [] };

  for (const s of reported) {
    if (s.rag === 'GREEN') out.highlights.push(item(s, T.t('On track: {name}.', { name: s.name })));
    if (s.tasks && s.tasks.finished > 0) out.highlights.push(item(s, T.t('{name} — tasks finished: {count}.', { name: s.name, count: s.tasks.finished })));
    for (const x of s.numbers) {
      if (x.value === null) continue;
      const vars = { name: s.name, label: x.label, value: x.value, last: x.last ?? '' };
      if (x.good === true) out.highlights.push(item(s, T.t('{name} — {label}: {value} (last month {last}).', vars)));
      if (x.good === false) out.challenges.push(item(s, T.t('{name} — {label}: {value} (last month {last}).', vars)));
      if ((x.rag === 'red' || x.rag === 'amber') && x.target !== null) out.challenges.push(item(s, T.t('{name} — {label}: {value} against a target of {target}.', { ...vars, target: x.target })));
    }
    if (s.rag === 'AMBER') out.challenges.push(item(s, T.t('At risk: {name}.', { name: s.name })));
    if (s.rag === 'RED') out.risks.push(item(s, T.t('In trouble: {name}.', { name: s.name })));
    for (const r of s.risks) out.risks.push(item(s, `${s.name} — ${translateText(r, lang)}`));
    if (s.tasks && s.tasks.overdue > 0) out.delays.push(item(s, T.t('{name} — overdue tasks: {count}.', { name: s.name, count: s.tasks.overdue })));
    if (s.milestones && s.milestones.due > s.milestones.finished) out.delays.push(item(s, T.t('{name} — milestones finished: {done} of {due}.', { name: s.name, done: s.milestones.finished, due: s.milestones.due })));
    if (s.rag === 'RED') out.recommendations.push(item(s, T.t('Review {name} with its team.', { name: s.name })));
    if (s.tasks && s.tasks.overdue > 0) out.recommendations.push(item(s, T.t('Help {name} clear its overdue tasks.', { name: s.name })));
  }
  for (const s of missing) {
    const status = T.t(STATUS_WORD[s.status ?? 'PENDING'], undefined, 'mrStatus');
    out.delays.push(item(s, s.overdue ? T.t('Report overdue: {name} ({status}).', { name: s.name, status }) : T.t('Report not approved yet: {name} ({status}).', { name: s.name, status })));
    if (s.overdue) out.recommendations.push(item(s, T.t('Ask for the overdue report of {name}.', { name: s.name })));
  }

  if (!out.highlights.length) out.highlights.push(item(scope, T.t('{scope}: {approved} of {total} reports approved.', { scope: scope.id === 'all' ? T.t('All companies') : scope.name, approved: f.approved, total: f.reports })));
  if (!out.challenges.length) out.challenges.push(item(scope, T.t('No challenges were reported.')));
  if (!out.risks.length) out.risks.push(item(scope, T.t('No risks were flagged.')));
  if (!out.delays.length) out.delays.push(item(scope, T.t('Nothing is late.')));
  if (!out.recommendations.length) out.recommendations.push(item(scope, T.t('Keep the current pace.')));
  for (const p of SUMMARY_PARTS) out[p] = out[p].slice(0, ITEMS_MAX);
  return out;
}

/** The AI's instructions, ending with the language. */
export const summarySystem = (lang: TemplateLang): string =>
  [
    'You write the summary of a consolidated monthly management report for senior management, from approved project and department reports.',
    'Use only the facts given. Never invent names, numbers, dates or projects; every number you write must be one of the facts.',
    'Every item must point to its source: "kind" and "id" exactly as in a [source kind:id] tag (kind "scope" with the scope id for the whole report).',
    'Reply with ONLY JSON: {"highlights": [...], "challenges": [...], "risks": [...], "delays": [...], "recommendations": [...]}, each a list of',
    ` {"text": string (one sentence), "kind": "project" | "department" | "scope", "id": string}, at most ${ITEMS_MAX} per list, the most important first.`,
    writeIn(lang),
  ].join('\n');

const itemSchema = { type: 'object', properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['project', 'department', 'scope'] }, id: { type: 'string' } }, required: ['text', 'kind', 'id'] };
export const SUMMARY_SCHEMA: AnswerSchema = {
  name: 'monthly_summary',
  schema: { type: 'object', properties: Object.fromEntries(SUMMARY_PARTS.map((p) => [p, { type: 'array', items: itemSchema }])), required: [...SUMMARY_PARTS] },
};

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? cutChars(wellFormed(v.trim()), max) : null);

/**
 * The AI's answer, item by item: an item whose text is empty, names a number the facts don't hold, or points to a
 * source the facts don't have is the plain item at its place (dropped when there is none). A part that is missing or
 * empty is the plain part. `aiParts`: how many AI items were kept (0 = all plain).
 */
export function acceptSummary(answer: Record<string, unknown>, f: SummaryFacts, lang: TemplateLang = 'en'): { summary: ManagementSummary; aiParts: number } {
  const plain = plainSummary(f, lang);
  const known = numberSet(summaryFactsText(f, false));
  const sources = new Map(f.sources.map((s) => [keyOf(s.kind, s.id), s]));
  let aiParts = 0;
  const summary = {} as ManagementSummary;
  for (const part of SUMMARY_PARTS) {
    const raw = answer?.[part];
    if (!Array.isArray(raw) || raw.length === 0) {
      summary[part] = plain[part];
      continue;
    }
    const items: SummaryItem[] = [];
    raw.slice(0, ITEMS_MAX).forEach((x, i) => {
      const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      const text = str(o.text, ITEM_MAX);
      const s = typeof o.kind === 'string' && typeof o.id === 'string' ? sources.get(keyOf(o.kind, o.id)) : undefined;
      if (text && s && onlyKnownNumbers(text, known)) {
        aiParts++;
        items.push({ text, source: { kind: s.kind, id: s.id, name: s.name } });
      } else if (plain[part][i]) items.push(plain[part][i]!);
    });
    summary[part] = items;
  }
  return { summary, aiParts };
}

/** An administrator's edit: every part a list of { text, source: { kind, id } } pointing at a known source. */
export function checkEditedSummary(input: unknown, f: SummaryFacts): ManagementSummary {
  const sources = new Map(f.sources.map((s) => [keyOf(s.kind, s.id), s]));
  const o = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!o) throw new ValidationError('The summary must list highlights, challenges, risks, delays and recommendations.');
  const out = {} as ManagementSummary;
  for (const part of SUMMARY_PARTS) {
    const raw = o[part] ?? [];
    if (!Array.isArray(raw)) throw new ValidationError('Each part of the summary must be a list.');
    if (raw.length > ITEMS_MAX * 2) throw new ValidationError(`Each part of the summary can have at most ${ITEMS_MAX * 2} items.`);
    out[part] = raw.map((x) => {
      const item = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      const text = typeof item.text === 'string' ? wellFormed(item.text.trim()) : '';
      if (!text) throw new ValidationError('Every item of the summary needs some words.');
      if (text.length > EDITED_ITEM_MAX) throw new ValidationError(`An item of the summary can have at most ${EDITED_ITEM_MAX} characters.`);
      const src = item.source && typeof item.source === 'object' ? (item.source as Record<string, unknown>) : {};
      const s = typeof src.kind === 'string' && typeof src.id === 'string' ? sources.get(keyOf(src.kind, src.id)) : undefined;
      if (!s) throw new ValidationError('Every item of the summary must point to a project or department of this report.');
      return { text, source: { kind: s.kind, id: s.id, name: s.name } };
    });
  }
  return out;
}
