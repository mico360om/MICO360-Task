/**
 * Monthly report improvements (owner, 21 Dec 2026): the 12 sections of the consolidated management report, and which of
 * them a template section feeds ("Goes to"). The executive summary and the company-wise performance are worked out by
 * the system, so a template section can only go to the other ten — or stay under its own project or department.
 */
export const REPORT_SECTIONS = ['summary', 'companies', 'achievements', 'projects', 'hr', 'finance', 'operations', 'hse', 'challenges', 'pending', 'decisions', 'plans'] as const;
export type ReportSectionKey = (typeof REPORT_SECTIONS)[number];

/** What "Goes to" may name. */
export const GOES_TO = ['achievements', 'projects', 'hr', 'finance', 'operations', 'hse', 'challenges', 'pending', 'decisions', 'plans', 'none'] as const;
export type GoesTo = (typeof GOES_TO)[number];
export type FedSection = Exclude<GoesTo, 'none'>;

export const SECTION_TITLES: Record<ReportSectionKey, string> = {
  summary: 'Executive summary',
  companies: 'Company-wise performance',
  achievements: 'Department achievements',
  projects: 'Project progress',
  hr: 'HR and manpower',
  finance: 'Finance',
  operations: 'Operations and activities',
  hse: 'HSE',
  challenges: 'Challenges and risks',
  pending: 'Pending matters',
  decisions: 'Management decisions required',
  plans: 'Plans and priorities for next month',
};

/** The standard sections (made before "Goes to" existed) are matched by their own ids. */
const STANDARD: Readonly<Record<string, FedSection>> = {
  s_achievements: 'achievements',
  s_activities: 'operations',
  s_progress: 'projects',
  s_challenges: 'challenges',
  s_pending: 'pending',
  's_next-plan': 'plans',
};

/** Where a template section goes: its own choice, else the standard section's, else nowhere (null). */
export function goesToOf(section: { id: string; goesTo?: GoesTo }): FedSection | null {
  if (section.goesTo) return section.goesTo === 'none' ? null : section.goesTo;
  return STANDARD[section.id] ?? null;
}
