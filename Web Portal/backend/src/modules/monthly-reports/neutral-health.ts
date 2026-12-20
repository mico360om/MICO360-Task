/**
 * Monthly reports: a project's health and risks as a report may show them — the code plus neutral, count-only
 * words. Never a task or milestone title, never a person's name: a report's reviewers and readers need not be
 * members of the project, and nobody is ranked (so the per-person workload risk is left out, and the workload
 * reason says only that work is concentrated on one person). Pure.
 */
import type { HealthRag, ProjectHealthNow } from './report-figures';

/** The parts of the project health service's detail this reads (codes and counts only). */
export interface HealthDetailLike {
  rag: string;
  reasons: { code: string }[];
  risks: { code: string; taskIds?: readonly string[]; tasks?: readonly unknown[] }[];
  counts?: { open: number; overdue: number };
}

const RAGS: readonly HealthRag[] = ['GREEN', 'AMBER', 'RED'];

/** Reason words without counts (the health service's own words may name milestones or people). */
const REASON_WORDS: Record<string, string> = {
  MILESTONE_LATE: 'Milestones are late',
  MILESTONE_AT_RISK: 'Milestones are at risk',
  MANY_LATE: 'Many open tasks are late',
  LATE_TASKS: 'Some tasks are late',
  MANY_MISSING_CHECKS: 'Many scheduled checks are missing',
  MISSING_CHECKS: 'Some scheduled checks are missing',
  NO_ACTIVITY: 'No recent activity',
  ON_TRACK: 'On track',
  FAR_BEHIND: 'Far behind the plan',
  BEHIND: 'Behind the plan',
  MANY_BLOCKED: 'Many tasks are blocked',
  BLOCKED: 'Some tasks are blocked',
  WORKLOAD: 'Work is concentrated on one person',
};

/** Risk words with a count hole (one line per code). */
const RISK_WORDS: Record<string, string> = {
  MILESTONE_LATE: 'Late milestones: {count}',
  MILESTONE_AT_RISK: 'Milestones at risk: {count}',
  BLOCKED: 'Tasks blocked for over 7 days: {count}',
  OVERDUE: 'Tasks long overdue: {count}',
  UNASSIGNED: 'Tasks due soon with no one assigned: {count}',
};
/** Risks shown as a fixed line, without a count. */
const RISK_FIXED: Record<string, string> = { NO_ACTIVITY: 'No recent activity' };
/** Never shown: about one named person. */
const RISK_DROPPED = new Set(['WORKLOAD']);
const RISK_ORDER = ['MILESTONE_LATE', 'MILESTONE_AT_RISK', 'OVERDUE', 'BLOCKED', 'UNASSIGNED', 'NO_ACTIVITY'];

/** Health and risks in neutral, count-only words (null: no usable mark). */
export function neutralHealth(d: HealthDetailLike | null): ProjectHealthNow | null {
  if (!d || !RAGS.includes(d.rag as HealthRag)) return null;
  const reasons: ProjectHealthNow['reasons'] = [];
  for (const r of d.reasons) {
    if (reasons.some((x) => x.code === r.code)) continue;
    reasons.push({ code: r.code, text: REASON_WORDS[r.code] ?? 'Needs attention' });
  }
  // Milestone risks come one per milestone: count them; the others count their tasks.
  const counts = new Map<string, number>();
  for (const k of d.risks) {
    if (RISK_DROPPED.has(k.code)) continue;
    const n = k.code === 'MILESTONE_LATE' || k.code === 'MILESTONE_AT_RISK' ? 1 : (k.taskIds?.length ?? k.tasks?.length ?? 0);
    counts.set(k.code, (counts.get(k.code) ?? 0) + n);
  }
  const risks: ProjectHealthNow['risks'] = [];
  const codes = [...counts.keys()].sort((a, b) => (RISK_ORDER.indexOf(a) + 1 || 99) - (RISK_ORDER.indexOf(b) + 1 || 99));
  for (const code of codes) {
    if (RISK_FIXED[code]) risks.push({ code, text: RISK_FIXED[code]! });
    else if (RISK_WORDS[code]) risks.push({ code, text: RISK_WORDS[code]!.replace('{count}', String(counts.get(code) ?? 0)) });
    else risks.push({ code, text: 'Needs attention' });
  }
  return { rag: d.rag as HealthRag, reasons, risks };
}
