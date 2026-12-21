import type { TemplateSection } from '../api/monthly-reports';
import { msg, t } from './i18n';

/**
 * The 12 sections of the consolidated management report and a template section's "Goes to" (21 Dec 2026): the same
 * lists and rule as the server's section-targets.ts.
 */
export const REPORT_SECTIONS = ['summary', 'companies', 'achievements', 'projects', 'hr', 'finance', 'operations', 'hse', 'challenges', 'pending', 'decisions', 'plans'] as const;
export type ReportSectionKey = (typeof REPORT_SECTIONS)[number];

/** What "Goes to" may name ('none': it stays under its project or department). */
export const GOES_TO = ['achievements', 'projects', 'hr', 'finance', 'operations', 'hse', 'challenges', 'pending', 'decisions', 'plans', 'none'] as const;
export type GoesTo = (typeof GOES_TO)[number];

const TITLES: Record<ReportSectionKey, string> = {
  summary: msg('Executive summary'),
  companies: msg('Company-wise performance'),
  achievements: msg('Department achievements'),
  projects: msg('Project progress'),
  hr: msg('HR and manpower'),
  finance: msg('Finance'),
  operations: msg('Operations and activities'),
  hse: msg('HSE'),
  challenges: msg('Challenges and risks'),
  pending: msg('Pending matters'),
  decisions: msg('Management decisions required'),
  plans: msg('Plans and priorities for next month'),
};

export const sectionTitle = (key: ReportSectionKey): string => t(TITLES[key] ?? key);
/** "3. Department achievements" */
export const sectionNumber = (key: ReportSectionKey): number => REPORT_SECTIONS.indexOf(key) + 1;
export const goesToLabel = (g: GoesTo): string => (g === 'none' ? t('Its own project or department only') : sectionTitle(g));

/** The standard sections (made before "Goes to" existed) are matched by their own ids. */
const STANDARD: Readonly<Record<string, GoesTo>> = {
  s_achievements: 'achievements',
  s_activities: 'operations',
  s_progress: 'projects',
  s_challenges: 'challenges',
  s_pending: 'pending',
  's_next-plan': 'plans',
};

/** Where a section goes now: its own choice, else the standard section's, else nowhere. */
export const goesToOf = (s: Pick<TemplateSection, 'id' | 'goesTo'>): GoesTo => s.goesTo ?? STANDARD[s.id] ?? 'none';
