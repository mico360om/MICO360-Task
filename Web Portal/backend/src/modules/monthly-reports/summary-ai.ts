/**
 * Monthly reports (design §4 "AI summary", §7 "AI"): the consolidated report's summary for management — highlights,
 * challenges, risks, delays, recurring problems, significant KPI changes, matters for management, recommendations and
 * next month's priorities, each item pointing to the project or department it came from.
 *
 * The safeguards of ai-projects/status-report.ts: the server works out every fact (from the consolidated content,
 * which holds counts and the approved reports' own words only); a plain summary is built from the same facts at once,
 * so there is always one, with AI off, slow or failing; an AI item that names a number the facts don't hold
 * (numbers.ts onlyKnownNumbers) or points to a source that isn't in the facts is replaced by the plain item at its
 * place. The KPI changes are always the system's own sentences (a missed target, or a change of a fifth or more). A
 * recurring problem names where it came from: approved reports of two months or more, or of two projects or departments
 * this month; one the AI finds is kept only when its places are in the facts and meet that rule. A report that isn't
 * approved gives no facts: it may be named only as missing (MAY_NAME_MISSING). Pure — the job that asks the AI is in management-service.ts.
 */
import { createHash } from 'node:crypto';
import { ValidationError } from '../../lib/http-errors';
import { translateText } from '../../lib/server-i18n';
import { cutChars, wellFormed } from '../ai/ai-text';
import type { AnswerSchema } from '../ai/ai-completion';
import { numberSet, onlyKnownNumbers } from '../ai-projects/numbers';
import { tr, writeIn } from '../ai-projects/lang';
import type { Condensed, ManagementContent } from './consolidate';
import { recurs, type EarlierProblem, type EntryField, type KpiChange, type RecurringProblem } from './management-sections';
import type { HealthRag } from './report-figures';
import type { ReportStatusValue, TemplateLang } from './report-store';
import { monthName } from './report-words';

export const SUMMARY_PARTS = ['highlights', 'challenges', 'risks', 'delays', 'recurring', 'kpiChanges', 'attention', 'recommendations', 'priorities'] as const;
/** The parts the AI words (the KPI changes are the system's). */
export const AI_PARTS = SUMMARY_PARTS.filter((p) => p !== 'kpiChanges');
/** Where an item may be about a report that isn't approved yet: only to say that it is missing. */
const MAY_NAME_MISSING: ReadonlySet<string> = new Set(['delays', 'attention', 'recommendations']);
export type SummaryPart = (typeof SUMMARY_PARTS)[number];
export type SourceKind = 'project' | 'department' | 'scope';

export interface SummarySource {
  kind: SourceKind;
  id: string;
  name: string;
}
/** Where a recurring problem was reported. */
export interface SummaryPlace extends SummarySource {
  month: string;
}
export interface SummaryItem {
  text: string;
  source: SummarySource;
  /** Recurring problems: every report it came from. */
  places?: SummaryPlace[];
}
/** A summary saved before 21 Dec 2026 has the first five parts only: read a stored one with `?? []`. */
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
  kpiChanges: KpiChange[];
  recurring: RecurringProblem[];
  /** What earlier months' approved reports said under Challenges. */
  earlier: EarlierProblem[];
  /** What the approved reports ask management to decide, and plan for next month. */
  decisions: { source: SummarySource; text: string }[];
  plans: { source: SummarySource; text: string }[];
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

const factKind = (k: 'PROJECT' | 'DEPARTMENT'): SourceKind => (k === 'PROJECT' ? 'project' : 'department');

/** What was written into a matrix ("Purchasing: A, R; …"): its texts and numbers; the colours and ticks are for the report itself. */
function matrixWords(m: EntryField['matrix']): string {
  const said = (m?.rows ?? []).map((r) => ({ label: r.label, words: r.cells.filter((c, i) => c !== null && (m!.columns[i]?.kind === 'text' || m!.columns[i]?.kind === 'number')).join(', ') }));
  return said.filter((r) => r.words).map((r) => `${r.label}: ${r.words}`).join('; ');
}

/** The words a section was given, one line for each answer (a table's rows as "a, b"). */
function saidIn(content: ManagementContent, key: 'decisions' | 'plans'): { source: SummarySource; text: string }[] {
  return (content.sections?.[key] ?? []).flatMap((e) => {
    const source = { kind: factKind(e.kind), id: e.id, name: e.name };
    return e.fields
      .map((f) => f.text ?? f.items?.join(', ') ?? f.table?.rows.map((x) => x.filter(Boolean).join(', ')).join('; ') ?? matrixWords(f.matrix))
      .map((x) => cutChars(x.replace(/\s+/g, ' ').trim(), 300))
      .filter(Boolean)
      .map((text) => ({ source, text }));
  });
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
    kpiChanges: content.kpiChanges ?? [],
    recurring: content.recurring ?? [],
    earlier: content.earlier ?? [],
    decisions: saidIn(content, 'decisions'),
    plans: saidIn(content, 'plans'),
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
  const at = (p: { kind: 'PROJECT' | 'DEPARTMENT'; id: string; month: string }) => `${tag(factKind(p.kind), p.id)} ${p.month}`;
  if (f.recurring.length) {
    lines.push('Problems found in more than one approved report (already worked out):');
    for (const p of f.recurring) lines.push(`- ${PROBLEM_WORDS[p.code].replace('{label}', p.text)}: ${p.places.map(at).join(', ')}.`);
  }
  if (f.earlier.length) {
    lines.push('Challenges written in the approved reports of the months before:');
    for (const p of f.earlier) lines.push(`- ${at(p)}: "${p.text.replace(/\s+/g, ' ')}"`);
  }
  for (const [head, list] of [['Decisions asked from management:', f.decisions], ['Plans for next month:', f.plans]] as const)
    if (list.length) lines.push(head, ...list.map((x) => `- ${tag(x.source.kind, x.source.id)}: "${x.text}"`));
  return lines.join('\n');
}

/** The cache key: the same facts in the same language never ask the AI twice. */
export function summaryHash(f: SummaryFacts, lang: TemplateLang): string {
  return createHash('sha256').update(`${summaryFactsText(f)}\nlang:${lang}`).digest('hex');
}

/** A recurring problem in words ({label}: a missed target's, or the written words themselves). */
export const PROBLEM_WORDS: Record<RecurringProblem['code'], string> = {
  written: '{label}',
  red: 'Projects in trouble',
  overdueTasks: 'Overdue tasks',
  failedItems: 'Failed inspection items',
  missedTarget: 'Target missed: {label}',
};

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
  const out = Object.fromEntries(SUMMARY_PARTS.map((p) => [p, []])) as unknown as ManagementSummary;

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

  for (const p of f.recurring) {
    const places = p.places.map((x) => ({ kind: factKind(x.kind), id: x.id, name: x.name, month: x.month }));
    const { month: _m, ...source } = places[0]!;
    out.recurring.push({ text: p.code === 'written' ? p.text : T.t(PROBLEM_WORDS[p.code], { label: p.text }), source, places });
  }
  for (const k of f.kpiChanges) {
    const vars = { name: k.name, label: k.label, value: k.value, last: k.last ?? '', target: k.target ?? '', pct: Math.abs(k.pct ?? 0) };
    const text = k.missed
      ? k.last !== null && k.pct !== null && k.pct !== 0
        ? T.t('{name} — {label}: {value} against a target of {target}; last month {last}.', vars)
        : T.t('{name} — {label}: {value} against a target of {target}.', vars)
      : k.pct === null
        ? T.t('{name} — {label}: {value} (last month {last}).', vars)
        : T.t(k.pct > 0 ? '{name} — {label}: {value}, {pct}% more than last month ({last}).' : '{name} — {label}: {value}, {pct}% less than last month ({last}).', vars);
    out.kpiChanges.push({ text, source: { kind: factKind(k.kind), id: k.id, name: k.name } });
  }
  for (const d of f.decisions) out.attention.push({ text: T.t('{name} asks for a decision: {text}', { name: d.source.name, text: d.text }), source: d.source });
  for (const s of reported) if (s.rag === 'RED') out.attention.push(item(s, T.t('In trouble: {name}.', { name: s.name })));
  for (const s of missing) if (s.overdue) out.attention.push(item(s, T.t('Report overdue: {name} ({status}).', { name: s.name, status: T.t(STATUS_WORD[s.status ?? 'PENDING'], undefined, 'mrStatus') })));
  for (const p of f.plans) out.priorities.push({ text: `${p.source.name}: ${p.text}`, source: p.source });

  if (!out.recurring.length) out.recurring.push(item(scope, T.t('No problem came back.')));
  if (!out.kpiChanges.length) out.kpiChanges.push(item(scope, T.t('No target was missed and no figure changed by 20% or more.')));
  if (!out.attention.length) out.attention.push(item(scope, T.t('Nothing needs a decision from management.')));
  if (!out.priorities.length) out.priorities.push(item(scope, T.t('No plans were given for next month.')));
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
    'A report that is not approved gives no facts: name it only as missing, and only under delays, attention or recommendations.',
    '"recurring": the same problem in approved reports of two months or more, or of two projects or departments this month; give every one of its "places" as { "kind", "id", "month" } from the facts.',
    '"attention": what management must know about or decide. "priorities": what matters most next month, from the plans given.',
    'Reply with ONLY JSON: {"highlights": [...], "challenges": [...], "risks": [...], "delays": [...], "recurring": [...], "attention": [...], "recommendations": [...], "priorities": [...]}, each a list of',
    ` {"text": string (one sentence), "kind": "project" | "department" | "scope", "id": string} (recurring items also have "places"), at most ${ITEMS_MAX} per list, the most important first.`,
    writeIn(lang),
  ].join('\n');

const itemSchema = { type: 'object', properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['project', 'department', 'scope'] }, id: { type: 'string' } }, required: ['text', 'kind', 'id'] };
const placeSchema = { type: 'object', properties: { kind: { type: 'string', enum: ['project', 'department'] }, id: { type: 'string' }, month: { type: 'string' } }, required: ['kind', 'id', 'month'] };
const recurringSchema = { ...itemSchema, properties: { ...itemSchema.properties, places: { type: 'array', items: placeSchema } }, required: [...itemSchema.required, 'places'] };
export const SUMMARY_SCHEMA: AnswerSchema = {
  name: 'monthly_summary',
  schema: { type: 'object', properties: Object.fromEntries(AI_PARTS.map((p) => [p, { type: 'array', items: p === 'recurring' ? recurringSchema : itemSchema }])), required: [...AI_PARTS] },
};

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? cutChars(wellFormed(v.trim()), max) : null);

const placeId = (p: { kind: unknown; id: unknown; month: unknown }) => `${String(p.kind)}:${String(p.id)}:${String(p.month)}`;
/** Every place a recurring problem may name: this month's approved reports, and the earlier ones in the facts. */
function placesIn(f: SummaryFacts): Map<string, SummaryPlace> {
  const list: SummaryPlace[] = [
    ...f.sources.filter((s) => s.kind !== 'scope' && s.approved).map((s) => ({ kind: s.kind, id: s.id, name: s.name, month: f.month })),
    ...[...f.earlier, ...f.recurring.flatMap((p) => p.places)].map((p) => ({ kind: factKind(p.kind), id: p.id, name: p.name, month: p.month })),
  ];
  return new Map(list.map((p) => [placeId(p), p]));
}
/** The places an item names, when all are known and it really came back (recurs); else null. */
function recurringPlaces(raw: unknown, known: Map<string, SummaryPlace>, month: string): SummaryPlace[] | null {
  if (!Array.isArray(raw)) return null;
  const places = new Map<string, SummaryPlace>();
  for (const x of raw.slice(0, 24)) {
    const p = x && typeof x === 'object' ? known.get(placeId(x as { kind: unknown; id: unknown; month: unknown })) : undefined;
    if (!p) return null;
    places.set(placeId(p), p);
  }
  const list = [...places.values()];
  return recurs(list.map((p) => ({ targetKey: `${p.kind}:${p.id}`, kind: 'PROJECT', id: p.id, name: p.name, month: p.month })), month) ? list : null;
}

/**
 * The AI's answer, item by item: an item whose text is empty, names a number the facts don't hold, or points to a
 * source the facts don't have is the plain item at its place (dropped when there is none). A part that is missing or
 * empty is the plain part. `aiParts`: how many AI items were kept (0 = all plain).
 */
export function acceptSummary(answer: Record<string, unknown>, f: SummaryFacts, lang: TemplateLang = 'en'): { summary: ManagementSummary; aiParts: number } {
  const plain = plainSummary(f, lang);
  const known = numberSet(summaryFactsText(f, false));
  const sources = new Map(f.sources.map((s) => [keyOf(s.kind, s.id), s]));
  const missing = f.sources.filter((s) => s.kind !== 'scope' && !s.approved && s.name.trim().length > 2).map((s) => s.name.toLowerCase());
  const placeOf = placesIn(f);
  let aiParts = 0;
  const summary = {} as ManagementSummary;
  for (const part of SUMMARY_PARTS) {
    const raw = part === 'kpiChanges' ? null : answer?.[part];
    if (!Array.isArray(raw) || raw.length === 0) {
      summary[part] = plain[part];
      continue;
    }
    const items: SummaryItem[] = [];
    raw.slice(0, ITEMS_MAX).forEach((x, i) => {
      const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      const text = str(o.text, ITEM_MAX);
      const s = typeof o.kind === 'string' && typeof o.id === 'string' ? sources.get(keyOf(o.kind, o.id)) : undefined;
      const aboutMissing = !!s && !MAY_NAME_MISSING.has(part) && (!s.approved || (!!text && missing.some((n) => text.toLowerCase().includes(n))));
      const places = part === 'recurring' ? recurringPlaces(o.places, placeOf, f.month) : undefined;
      if (text && s && !aboutMissing && places !== null && onlyKnownNumbers(text, known)) {
        aiParts++;
        items.push({ text, source: { kind: s.kind, id: s.id, name: s.name }, ...(places ? { places } : {}) });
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
  if (!o) throw new ValidationError('The summary must be a list of items for each of its parts.');
  const placeOf = placesIn(f);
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
      // Where a recurring problem came from isn't the administrator's to write: only places the facts hold are kept.
      const places = part === 'recurring' && Array.isArray(item.places) ? item.places.map((p) => placeOf.get(placeId((p ?? {}) as { kind: unknown; id: unknown; month: unknown }))).filter((p): p is SummaryPlace => !!p) : [];
      return { text, source: { kind: s.kind, id: s.id, name: s.name }, ...(places.length ? { places } : {}) };
    });
  }
  return out;
}
