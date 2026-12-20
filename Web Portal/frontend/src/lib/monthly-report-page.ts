import type { FiguresNote, MonthlyReportDetail, ReportFigures, TemplateField } from '../api/monthly-reports';
import type { KpiUnit } from './kpi-format';
import { msg, t } from './i18n';
import { dateTimeText, dayText } from './i18n/day-words-l10n';
import { dayKeyIn } from './day-words';
import { addMonths } from './monthly-reports';
import { readUserValue, writeUserValue } from './user-storage';

/**
 * Monthly reports (20 Dec 2026): the report page's small rules — kept out of the components so they are tested on
 * their own. The server decides everything (report-service.ts get sends `can`); these only say it in words and keep
 * the person's unsaved typing safe in this browser.
 */

/** How long typing rests before it is saved. */
export const AUTOSAVE_MS = 2000;

// ---------------------------------------------------------------- the copy kept in this browser

/** What is kept in this browser while a save hasn't reached the server (offline, a failed save, a closed tab). */
export interface LocalDraft {
  /** The server's copy it was typed on (its save counter). */
  version: number;
  answers: Record<string, unknown>;
  /** When it was written here (ms). */
  at: number;
}

export const draftName = (reportId: string) => `monthly-report.draft.${reportId}`;

export function readDraft(userId: string | null | undefined, reportId: string): LocalDraft | null {
  const raw = readUserValue(userId, draftName(reportId));
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<LocalDraft>;
    if (!v || typeof v !== 'object' || typeof v.version !== 'number' || typeof v.at !== 'number' || !v.answers || typeof v.answers !== 'object' || Array.isArray(v.answers)) return null;
    return { version: v.version, answers: v.answers as Record<string, unknown>, at: v.at };
  } catch {
    return null;
  }
}

export function writeDraft(userId: string | null | undefined, reportId: string, draft: LocalDraft): void {
  writeUserValue(userId, draftName(reportId), JSON.stringify(draft));
}

export function clearDraft(userId: string | null | undefined, reportId: string): void {
  writeUserValue(userId, draftName(reportId), null);
}

/** JSON with keys in a fixed order (two copies of the same answers compare equal). */
function stable(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

export const sameAnswers = (a: Record<string, unknown>, b: Record<string, unknown>) => stable(a) === stable(b);

/**
 * The browser's copy is put back only when it is newer than the server's: it was typed on the copy the server still
 * has (nobody saved since) and it says something else. A copy typed on an older version is not put back — someone
 * saved meanwhile, and their words win (the person sees the server's copy).
 */
export function draftToRestore(draft: LocalDraft | null, server: { version: number; answers: Record<string, unknown> }): LocalDraft | null {
  if (!draft) return null;
  if (draft.version !== server.version) return null;
  return sameAnswers(draft.answers, server.answers) ? null : draft;
}

// ---------------------------------------------------------------- what the page says

/** "Month still running — figures up to 20 Dec 2026", "Figures as at …", "Final figures, as at …". */
export function figuresNoteText(note: FiguresNote, timeZone?: string): string {
  if (note.kind === 'running') return t('Month still running — figures up to {date}', { date: dayText(note.upTo) });
  if (note.kind === 'final') return t('Final figures, as at {date}', { date: dateTimeText(note.at, timeZone) });
  return t('Figures as at {date}', { date: dateTimeText(note.at, timeZone) });
}

export type ApproveState =
  /** No Approve button for this person now. */
  | { show: false }
  | { show: true; enabled: true }
  /** Shown, but it can't be pressed: why, in words. */
  | { show: true; enabled: false; reason: string };

/**
 * The Approve button: only for a report waiting for review and a person who reviews it (or an administrator).
 * Nobody approves what they submitted (administrators included), and approval opens on day 2 of the next month.
 */
export function approveState(d: Pick<MonthlyReportDetail, 'can' | 'report'>): ApproveState {
  const waiting = d.report.status === 'SUBMITTED' || d.report.status === 'UNDER_REVIEW';
  if (!waiting) return { show: false };
  if (d.can.approveBlockedOwn) {
    return {
      show: true,
      enabled: false,
      reason: d.can.noOtherReviewer
        ? t('You submitted this report, so someone else must approve it. No other reviewer or administrator can approve it yet: an administrator must add a reviewer in Monthly reports setup.')
        : t('You submitted this report, so someone else must approve it.'),
    };
  }
  if (d.can.approve) return { show: true, enabled: true };
  // Return is open to exactly the people who could approve (reviewers and administrators) — only the date stops them.
  if (d.can.return && d.can.approvalOpensOn) return { show: true, enabled: false, reason: t('Approval opens on {date}.', { date: dayText(d.can.approvalOpensOn) }) };
  return { show: false };
}

/** "Editing is locked: {name} is editing this report right now." with the time it frees up. */
const SENT: readonly string[] = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'];

/**
 * "Part-month": the report went in before its month ended, so its figures stop short of the month's end.
 * Shown while the month is still running and the report waits, and after the month ends too: whenever its
 * latest submission (submittedAt) falls before the 1st of the next month, on the company's calendar.
 */
export function isPartMonth(d: Pick<MonthlyReportDetail, 'report' | 'figuresNote'>, timeZone?: string): boolean {
  const r = d.report;
  if (!SENT.includes(r.status)) return false;
  if (d.figuresNote.kind === 'running' && r.status !== 'APPROVED') return true;
  if (!r.submittedAt) return false;
  const at = new Date(r.submittedAt);
  if (Number.isNaN(at.getTime())) return false;
  return dayKeyIn(at, timeZone) < `${addMonths(r.month, 1)}-01`;
}

export function lockText(holder: string, until: string | null | undefined, timeZone?: string): string {
  return until
    ? t('{name} is editing this report right now. It frees up at {time} unless they keep typing.', { name: holder, time: dateTimeText(until, timeZone) })
    : t('{name} is editing this report right now.', { name: holder });
}

// ---------------------------------------------------------------- numbers and figures

/** The field types that are a number (they get last month's value and a trend). */
export const NUMERIC_TYPES: readonly TemplateField['type'][] = ['NUMBER', 'MONEY', 'PERCENT', 'RATING'];
export const isNumericField = (f: TemplateField) => NUMERIC_TYPES.includes(f.type);

export const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The project KPIs a report shows (report-figures.ts: every project metric but Open blocked), named as the KPI pages do. */
export const REPORT_METRICS: Readonly<Record<string, { label: string; unit: KpiUnit; better: 'HIGHER' | 'LOWER' }>> = {
  onTime: { label: msg('On-time completion'), unit: 'percent', better: 'HIGHER' },
  overdue: { label: msg('Overdue'), unit: 'percent', better: 'LOWER' },
  daysLate: { label: msg('Average days late'), unit: 'days', better: 'LOWER' },
  progress: { label: msg('Progress vs time'), unit: 'percent', better: 'HIGHER' },
  throughput: { label: msg('Tasks finished per week'), unit: 'perWeek', better: 'HIGHER' },
  cycleTime: { label: msg('Start to done'), unit: 'days', better: 'LOWER' },
  approvalTurnaround: { label: msg('Approval turnaround'), unit: 'hours', better: 'LOWER' },
};

/** A count the figures hold ('auto:<block>.<name>' for a trend), its words and which way is better. */
export interface FigureKey {
  key: string;
  block: keyof ReportFigures;
  name: string;
  label: string;
  better?: 'HIGHER' | 'LOWER';
  percent?: boolean;
}

export const FIGURE_KEYS: readonly FigureKey[] = [
  { key: 'auto:tasks.opened', block: 'tasks', name: 'opened', label: msg('Tasks opened') },
  { key: 'auto:tasks.finished', block: 'tasks', name: 'finished', label: msg('Tasks finished'), better: 'HIGHER' },
  { key: 'auto:tasks.overdue', block: 'tasks', name: 'overdue', label: msg('Tasks overdue'), better: 'LOWER' },
  { key: 'auto:tasks.onTimePct', block: 'tasks', name: 'onTimePct', label: msg('Finished on time'), better: 'HIGHER', percent: true },
  { key: 'auto:milestones.due', block: 'milestones', name: 'due', label: msg('Milestones due') },
  { key: 'auto:milestones.finished', block: 'milestones', name: 'finished', label: msg('Milestones finished'), better: 'HIGHER' },
  { key: 'auto:meetings.held', block: 'meetings', name: 'held', label: msg('Meetings held') },
  { key: 'auto:meetings.openActions', block: 'meetings', name: 'openActions', label: msg('Open action items'), better: 'LOWER' },
  { key: 'auto:inspections.done', block: 'inspections', name: 'done', label: msg('Inspections done'), better: 'HIGHER' },
  { key: 'auto:inspections.failedItems', block: 'inspections', name: 'failedItems', label: msg('Failed inspection items'), better: 'LOWER' },
];

/** One count of a figures block (null when there is none). */
export function figureValue(figures: ReportFigures | null | undefined, block: keyof ReportFigures, name: string): number | null {
  const b = figures?.[block];
  return b && typeof b === 'object' && !Array.isArray(b) ? numberOf((b as unknown as Record<string, unknown>)[name]) : null;
}
