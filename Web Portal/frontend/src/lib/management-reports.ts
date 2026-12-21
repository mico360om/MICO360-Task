import { ALL_SCOPE, SUMMARY_PARTS, type ManagementSummary, type ManagementState, type PlanPerson, type SkipReason, type SummaryBody, type SummaryItem, type SummaryPart, type SummarySourceKind, type TileKey } from '../api/monthly-reports';
import { msg, t } from './i18n';
import type { BadgeTone } from '../components/ui/Badge';

/**
 * Management reports (20 Dec 2026): the words of the consolidated report. The server stores its labels in English
 * with a key (consolidate.ts TILE_LABELS, "All companies"), so the website words them by key in the language in force.
 */

const TILE_WORDS: Record<TileKey, string> = {
  projects: msg('Project reports'),
  departments: msg('Department reports'),
  tasksOpened: msg('Tasks opened'),
  tasksFinished: msg('Tasks finished'),
  tasksOverdue: msg('Tasks overdue'),
  milestonesDue: msg('Milestones due'),
  milestonesFinished: msg('Milestones finished'),
  meetingsHeld: msg('Meetings held'),
  openActions: msg('Open meeting actions'),
  inspectionsDone: msg('Inspections done'),
  failedItems: msg('Failed inspection items'),
  healthGreen: msg('Projects on track'),
  healthAmber: msg('Projects at risk'),
  healthRed: msg('Projects in trouble'),
};

/** A tile's or month-on-month row's name by its key (the stored English label for a key this website doesn't know). */
export const tileWord = (key: string, stored = key): string => (key in TILE_WORDS ? t(TILE_WORDS[key as TileKey]) : stored);

/** The scope's name: "All companies" in the language in force; a company's own name as it is. */
export const scopeWord = (scopeKey: string, stored: string): string => (scopeKey === ALL_SCOPE ? t('All companies') : stored);

const PART_WORDS: Record<SummaryPart, string> = {
  highlights: msg('Highlights'),
  challenges: msg('Challenges'),
  risks: msg('Risks'),
  delays: msg('Delays'),
  recurring: msg('Recurring problems'),
  kpiChanges: msg('Significant KPI changes'),
  attention: msg('Matters for management'),
  recommendations: msg('Recommendations'),
  priorities: msg('Priorities for next month'),
};
export const partWord = (p: SummaryPart): string => t(PART_WORDS[p]);

/** What a summary item points to, in words: the project's or department's name, or the whole report's scope. */
export function sourceWord(s: SummaryItem['source']): string {
  if (s.kind === 'scope') return s.id === ALL_SCOPE ? t('All companies') : t('The whole report');
  return s.name;
}

/** Where a version stands: draft, approved (locked), sent, or made before approvals existed. */
const STATES: Record<ManagementState, { word: string; tone: BadgeTone }> = {
  DRAFT: { word: msg('Draft'), tone: 'warning' },
  APPROVED: { word: msg('Approved'), tone: 'success' },
  SENT: { word: msg('Sent'), tone: 'info' },
  LEGACY: { word: msg('Made before approvals'), tone: 'neutral' },
};
export const stateWord = (s: ManagementState): string => t(STATES[s].word);
export const stateTone = (s: ManagementState): BadgeTone => STATES[s].tone;

/** Why someone on a list isn't sent it, or it didn't reach them. */
const REASONS: Record<SkipReason, string> = {
  left: msg('No longer an active account'),
  no_email: msg('No email address'),
  no_company: msg('No longer in this company'),
  same_address: msg('The same address is already on the list'),
  file_too_large: msg('Not sent: file too large'),
  blocked: msg('This address is blocked for email'),
  not_accepted: msg('The email service didn’t accept it'),
};
export const reasonWord = (r: SkipReason): string => t(REASONS[r] ?? r);
/** What a person's email carries. */
export const viaWord = (v: PlanPerson['via']): string => (v === 'LINK' ? t('Sign-in link') : v === 'PDF' ? t('PDF attached') : v === 'LINK_PDF' ? t('Sign-in link + PDF') : '—');

/** A source to choose for an item in the summary editor. */
export interface SourceOption {
  kind: SummarySourceKind;
  id: string;
  name: string;
}
export const sourceKey = (s: { kind: string; id: string }): string => `${s.kind}:${s.id}`;

/** Has the summary anything in this part? (An older summary doesn't have every part.) */
export const summaryHas = (s: ManagementSummary | null | undefined, p: SummaryPart): boolean => (s?.[p] ?? []).length > 0;

/** An empty summary (every part an empty list). */
export const emptySummary = (): Record<SummaryPart, SummaryItem[]> => Object.fromEntries(SUMMARY_PARTS.map((p) => [p, []])) as unknown as Record<SummaryPart, SummaryItem[]>;

/** The summary as PUT /summary wants it: every part, each item's words trimmed and its source as kind + id. */
export function summaryBody(s: Record<SummaryPart, SummaryItem[]>): SummaryBody {
  return Object.fromEntries(
    SUMMARY_PARTS.map((p) => [
      p,
      (s[p] ?? []).map((i) => ({
        text: i.text.trim(),
        source: { kind: i.source.kind, id: i.source.id },
        ...(i.places?.length ? { places: i.places.map((x) => ({ kind: x.kind, id: x.id, month: x.month })) } : {}),
      })),
    ]),
  ) as SummaryBody;
}

/** Are two summaries the same words, in the same places, pointing to the same sources? */
export function sameSummary(a: ManagementSummary | null | undefined, b: ManagementSummary | null | undefined): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(summaryBody(a)) === JSON.stringify(summaryBody(b));
}

/** "Prepared with AI" (the server's `aiMarked`: the AI's words, or an administrator's edit of them). */
export const preparedWithAi = (m: { summarySource: string; summary?: ManagementSummary | null; aiMarked?: boolean }): boolean =>
  m.aiMarked ?? (m.summarySource === 'ai' || (m.summarySource === 'edited' && m.summary?.aiOrigin === true));
