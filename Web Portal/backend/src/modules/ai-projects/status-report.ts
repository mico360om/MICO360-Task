/**
 * AI for projects · Team update (feature 5): a plain-English update for the project's own team — progress, risks,
 * late items and next steps — never sent to clients. The server works out every fact (project health, risks, Next
 * actions, finished work) with the viewer's access; the AI only words five short parts. The plain version is built
 * from the same facts at once, so there is always an update even with AI off, slow or failing; an AI part that names
 * a number the facts don't hold is replaced by the plain part.
 */
import { cutChars, wellFormed } from '../ai/ai-text';
import { numberSet, onlyKnownNumbers } from './numbers';
import { dayIn, tr, word, writeIn, type Lang } from './lang';
import { reasonsIn, riskIn } from '../project-health/health-lang';

export type Rag = 'GREEN' | 'AMBER' | 'RED';

export interface StatusFacts {
  today: string;
  project: { id: string; name: string; code: string; number: string | null; status: string; startDate: string | null; targetDate: string | null };
  rag: Rag;
  /** The health mark's reasons, in words. */
  reasons: string[];
  completion: { pct: number; done: number; total: number; mode: 'COUNT' | 'WEIGHT' };
  open: number;
  overdue: number;
  /** Share of the planned time used (null without start and target dates). */
  timeUsedPct: number | null;
  risks: { level: 'RED' | 'AMBER'; title: string; detail: string }[];
  /** Late open tasks, the latest first (at most LATE_LISTED). */
  late: { key: string; title: string; daysLate: number; people: string[] }[];
  /** What comes next (the project's Next actions, not late ones), at most NEXT_LISTED. */
  next: { key: string; title: string; due: string | null; why: string }[];
  /** Finished in the last DONE_DAYS days, at most DONE_LISTED. */
  doneLately: { key: string; title: string }[];
}

export interface StatusReport {
  headline: string;
  progress: string;
  risks: string[];
  late: string[];
  nextSteps: string[];
}

export const LATE_LISTED = 10;
export const NEXT_LISTED = 8;
export const DONE_LISTED = 8;
export const DONE_DAYS = 7;
/** Each part's length as kept (the AI's longer words are cut). */
const LINE_MAX = 400;
const LIST_MAX = 10;

const RAG_WORD: Record<Rag, string> = { GREEN: 'on track', AMBER: 'at risk', RED: 'in trouble' };
const people = (names: string[]) => (names.length ? names.join(', ') : 'no one');

/**
 * The plain update: the facts in fixed sentences (always right; the AI's version only reads better), in the viewer's
 * language (owner, 16 Dec 2026 — Arabic words in locales/ar/e-sentences.json). The health mark's reasons and risks
 * are put in that language too (project-health/health-lang).
 */
export function plainStatus(f: StatusFacts, lang: Lang = 'en'): StatusReport {
  const T = tr(lang);
  const c = f.completion;
  const target = dayIn(f.project.targetDate, lang);
  const headline =
    T.t('{name} is {rag}: {pct}% done', { name: f.project.name, rag: T.t(RAG_WORD[f.rag], undefined, 'rag'), pct: c.pct }) +
    (f.overdue ? T.plural(f.overdue, { one: ', {count} task late', other: ', {count} tasks late' }) : '') +
    (target ? T.t(', target {date}.', { date: target }) : '.');
  const more = (n: number) => (n > 0 ? T.t(' and {count} more', { count: n }) : '');
  const progressParts = [
    c.mode === 'WEIGHT'
      ? T.plural(c.total, { one: '{pct}% of the work is done by weight ({done} of {count} task finished).', other: '{pct}% of the work is done by weight ({done} of {count} tasks finished).' }, { pct: c.pct, done: c.done })
      : T.plural(c.total, { one: '{done} of {count} task finished ({pct}%).', other: '{done} of {count} tasks finished ({pct}%).' }, { pct: c.pct, done: c.done }),
    T.plural(f.open, { one: '{count} task still open.', other: '{count} tasks still open.' }),
    f.timeUsedPct !== null ? T.t('{pct}% of the planned time is used.', { pct: f.timeUsedPct }) : '',
    f.doneLately.length
      ? T.t('Finished in the last {days} days: {keys}.', { days: DONE_DAYS, keys: f.doneLately.slice(0, 4).map((t) => t.key).join(', ') + more(f.doneLately.length - 4) })
      : T.t('Nothing was finished in the last {days} days.', { days: DONE_DAYS }),
  ];
  return {
    headline,
    progress: progressParts.filter(Boolean).join(' '),
    risks: f.risks.length
      ? f.risks.map((r) => riskIn(r, lang)).map((r) => `${r.title}. ${r.detail}`)
      : f.reasons.length
        ? reasonsIn(f.reasons.map((text) => ({ text })), lang).map((r) => r.text)
        : [T.t('No risks spotted right now.')],
    late: f.late.map((t) =>
      T.plural(t.daysLate, { one: '{key} {title} — {count} day late ({people})', other: '{key} {title} — {count} days late ({people})' }, { key: t.key, title: t.title, people: t.people.length ? t.people.join(', ') : T.t('no one', undefined, 'teamUpdate') }),
    ),
    nextSteps: f.next.length
      ? f.next.map((t) => (t.due ? T.t('{key} {title} — due {date} ({why})', { key: t.key, title: t.title, date: dayIn(t.due, lang), why: T.t(t.why, undefined, 'why') }) : `${t.key} ${t.title} (${T.t(t.why, undefined, 'why')})`))
      : [T.t('No open work is waiting right now.')],
  };
}

/** The facts as the AI is given them (and as the number check reads them). */
export function statusFactsText(f: StatusFacts): string {
  const p = f.project;
  const lines = [
    `Project: ${p.name} (${p.code}${p.number ? `, number ${p.number}` : ''}); status ${p.status}.`,
    `Today: ${f.today}. Start: ${p.startDate ?? 'not set'}. Target: ${p.targetDate ?? 'not set'}.`,
    `Health: ${RAG_WORD[f.rag]} (${f.rag}).${f.reasons.length ? ` Why: ${f.reasons.join('; ')}.` : ''}`,
    `Completion: ${f.completion.pct}%${f.completion.mode === 'WEIGHT' ? ' by weight' : ''}; ${f.completion.done} of ${f.completion.total} tasks finished; ${f.open} open; ${f.overdue} late.`,
    f.timeUsedPct !== null ? `Time used: ${f.timeUsedPct}% of the planned time.` : 'Time used: no start and target dates.',
    `Risks: ${f.risks.length ? f.risks.map((r) => `[${r.level}] ${r.title}. ${r.detail}`).join(' | ') : 'none'}.`,
    `Late tasks: ${f.late.length ? f.late.map((t) => `${t.key} "${t.title}" ${t.daysLate} days late, with ${people(t.people)}`).join(' | ') : 'none'}.`,
    `Next: ${f.next.length ? f.next.map((t) => `${t.key} "${t.title}"${t.due ? ` due ${t.due}` : ''} (${t.why})`).join(' | ') : 'nothing waiting'}.`,
    `Finished in the last ${DONE_DAYS} days: ${f.doneLately.length ? f.doneLately.map((t) => `${t.key} "${t.title}"`).join(' | ') : 'nothing'}.`,
  ];
  return lines.join('\n');
}

/** The AI's instructions, ending with the viewer's language (owner, 16 Dec 2026). */
export const statusSystem = (lang: Lang): string => [
  'You write a short status update for a project team (internal, never for clients), in plain English.',
  'Use only the facts given. Never invent names, numbers, dates or tasks; every number you write must be one of the facts.',
  'Reply with ONLY JSON: {"headline": string (one sentence), "progress": string (2-3 sentences), "risks": string[] (one line each),',
  ' "late": string[] (one line per late task, naming who has it), "nextSteps": string[] (one line each, the most important first)}.',
  'Leave a list empty when the facts give nothing for it.',
  writeIn(lang),
].join('\n');

const str = (v: unknown, max = LINE_MAX): string | null => (typeof v === 'string' && v.trim() ? cutChars(wellFormed(v.trim()), max) : null);
const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => !!x).slice(0, LIST_MAX) : null);

/**
 * The AI's answer, part by part: a part that is missing, empty or names a number the facts don't hold is the plain
 * part instead. `aiParts` says how many parts the AI's words were kept for (0 = all plain).
 */
export function acceptStatus(answer: Record<string, unknown>, f: StatusFacts, lang: Lang = 'en'): { report: StatusReport; aiParts: number } {
  const plain = plainStatus(f, lang);
  const known = numberSet(statusFactsText(f));
  let aiParts = 0;
  const one = (v: unknown, fallback: string) => {
    const s = str(v);
    if (s && onlyKnownNumbers(s, known)) {
      aiParts++;
      return s;
    }
    return fallback;
  };
  const list = (v: unknown, fallback: string[], allowEmpty: boolean) => {
    const l = strings(v);
    if (l && (l.length || allowEmpty) && l.every((s) => onlyKnownNumbers(s, known))) {
      aiParts++;
      return l;
    }
    return fallback;
  };
  const report: StatusReport = {
    headline: one(answer.headline, plain.headline),
    progress: one(answer.progress, plain.progress),
    risks: list(answer.risks, plain.risks, false),
    // An empty late list is only right when nothing is late.
    late: list(answer.late, plain.late, f.late.length === 0),
    nextSteps: list(answer.nextSteps, plain.nextSteps, false),
  };
  return { report, aiParts };
}

/** A report sent back by the page (copy or PDF): its parts cut to size, and its numbers checked again against the facts. */
export function checkedReport(sent: StatusReport, f: StatusFacts, lang: Lang = 'en'): StatusReport {
  return acceptStatus(sent as unknown as Record<string, unknown>, f, lang).report;
}

/** The update as plain text ("Copy"). */
export function statusText(r: StatusReport, f: StatusFacts, lang: Lang = 'en'): string {
  const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((i) => `• ${i}`), ''] : []);
  return [
    `${word('teamUpdate', lang)} — ${f.project.name} (${f.project.code}) · ${f.today}`,
    word('forTeam', lang),
    '',
    r.headline,
    '',
    r.progress,
    '',
    ...list(word('risks', lang), r.risks),
    ...list(word('late', lang), r.late),
    ...list(word('nextSteps', lang), r.nextSteps),
  ]
    .join('\n')
    .trim();
}
