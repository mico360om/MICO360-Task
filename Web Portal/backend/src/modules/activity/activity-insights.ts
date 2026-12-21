/**
 * The Activity page's insights (21 Dec 2026): at most four plain facts, worked out by fixed rules from the same figures
 * the page shows (no AI). The website words them in the reader's language. Never about one person against another.
 */
import type { ActivityFigures } from './activity-repository';

export type ActivityInsight =
  /** Of the tasks worked on, how many are overdue now. */
  | { code: 'OVERDUE'; count: number; of: number }
  /** More finished than created, or the other way round (never when they are the same). */
  | { code: 'MORE_FINISHED' | 'MORE_CREATED'; completed: number; created: number }
  /** Active projects in the reader's scope with no change at all in the period; up to three by name. */
  | { code: 'QUIET_PROJECTS'; count: number; of: number; names: string[] }
  /** The one day with the most changes. */
  | { code: 'BUSIEST_DAY'; day: string; count: number };

/** Quiet projects are named when there are this many or fewer. */
export const QUIET_NAMES = 3;

export function activityInsights(facts: {
  figures: ActivityFigures;
  days: { day: string; count: number }[];
  /** null: not asked (a filter is on that would make a busy project look quiet). */
  quiet: { count: number; of: number; names: string[] } | null;
}): ActivityInsight[] {
  const { figures: f, days, quiet } = facts;
  const out: ActivityInsight[] = [];
  if (f.overdue > 0) out.push({ code: 'OVERDUE', count: f.overdue, of: f.tasks });
  if (f.completed !== f.created) out.push({ code: f.completed > f.created ? 'MORE_FINISHED' : 'MORE_CREATED', completed: f.completed, created: f.created });
  if (quiet && quiet.count > 0) out.push({ code: 'QUIET_PROJECTS', ...quiet });
  const top = Math.max(0, ...days.map((d) => d.count));
  const busiest = days.filter((d) => d.count === top);
  if (days.length > 1 && busiest.length === 1) out.push({ code: 'BUSIEST_DAY', ...busiest[0]! });
  return out;
}
