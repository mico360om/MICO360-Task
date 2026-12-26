import type { ApiClient } from '../lib/api-client';
import type { GoesTo, ReportSectionKey } from '../lib/report-sections';
import { MONTHLY_ACCESS_KEY, fetchMonthlyAccess } from './monthly-access';

export { MONTHLY_ACCESS_KEY, fetchMonthlyAccess, type MonthlyAccess } from './monthly-access';

/**
 * Monthly Management Reporting (20 Dec 2026). Types follow the server (Web Portal/backend/src/modules/monthly-reports):
 * setup-routes.ts (administrators: templates, assignments, settings and distribution), report-routes.ts (one report)
 * and management-routes.ts (the consolidated report). Every request carries the company picked in the top bar
 * (api/client.ts); the server refuses a foreign one. Clients and guests get 404 everywhere.
 */

export const FIELD_TYPES = ['SHORT_TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'PERCENT', 'DATE', 'YES_NO', 'CHOICE', 'MULTI_CHOICE', 'RATING', 'FILE', 'TABLE', 'MATRIX', 'AUTO'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** The figures an automatic block shows (training and workload: departments only, admins and Training managers). */
export const AUTO_BLOCKS = ['tasks', 'milestones', 'health', 'risks', 'meetings', 'inspections', 'kpis', 'projectKpis', 'training', 'workload'] as const;
export type AutoBlock = (typeof AUTO_BLOCKS)[number];

/** The template limits (template-rules.ts LIMITS). */
export const TEMPLATE_LIMITS = { sections: 20, fieldsPerSection: 40, fields: 200, label: 200, help: 500, options: 30, option: 100, columns: 8, matrixRows: 20, name: 200 } as const;

/** What a matrix column's cells are: a colour rating, yes or no, a number or a short text. */
export const MATRIX_KINDS = ['rating', 'yesno', 'number', 'text'] as const;
export type MatrixKind = (typeof MATRIX_KINDS)[number];
export type MatrixColour = 'GREEN' | 'AMBER' | 'RED';
export type MatrixCell = MatrixColour | boolean | number | string;

export interface TemplateColumn {
  id: string;
  label: string;
  /** A table's columns are text or number; a matrix's any of MATRIX_KINDS. */
  type: MatrixKind;
}
export interface TemplateRow {
  id: string;
  label: string;
}

export interface TemplateField {
  id: string;
  type: FieldType;
  label: string;
  help?: string;
  required: boolean;
  target?: number;
  better?: 'HIGHER' | 'LOWER';
  currency?: string;
  options?: string[];
  columns?: TemplateColumn[];
  /** MATRIX: its rows, named by the template. */
  rows?: TemplateRow[];
  block?: AutoBlock;
}

export interface TemplateSection {
  id: string;
  title: string;
  /** The management report's section it feeds (lib/report-sections.ts goesToOf). */
  goesTo?: GoesTo;
  fields: TemplateField[];
}

export type TemplateLang = 'en' | 'ar';

export interface ReportTemplate {
  id: string;
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
  version: number;
  status: 'ACTIVE' | 'ARCHIVED';
  /** When the first report was opened from it (then it can only be archived). */
  usedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  /** How many assignments use it (list and get only). */
  assignments?: number;
  /** Changes not published yet (null: none). No report uses them. */
  draft?: { name: string; lang: TemplateLang; sections: TemplateSection[]; byId: string | null; at: string } | null;
  /** Who saved the draft last. */
  draftBy?: string | null;
  /** Counts every change: a save names the count the page was opened with (409 when someone changed it meanwhile). */
  draftRev?: number;
  /** The ready-made template it was imported from ("hr:en"). */
  readyKey?: string | null;
}

export const READY_KEYS = ['hr', 'finance', 'it', 'operations', 'projects', 'hse', 'management', 'procurement', 'sales', 'marketing', 'customers', 'quality', 'engineering', 'admin', 'legal', 'site', 'maintenance', 'fleet', 'warehouse', 'training', 'government', 'tenders', 'documents', 'branch'] as const;
export type ReadyKey = (typeof READY_KEYS)[number];

/** A ready-made template (ready-templates.ts); `imported`: how many templates were made from it in this language. */
export interface ReadyTemplate {
  key: ReadyKey;
  lang: TemplateLang;
  name: string;
  about: string;
  sections: TemplateSection[];
  imported: number;
}

export interface TemplateVersion {
  templateId: string;
  version: number;
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
  createdById: string | null;
  createdBy?: string | null;
  createdAt: string;
}

export interface TemplateInput {
  name?: string;
  lang?: TemplateLang;
  sections?: TemplateSection[];
}

export interface TemplateUpdate extends TemplateInput {
  rev: number;
  /** "Apply to reports still in Draft or Pending" (off unless ticked). */
  applyToOpen?: boolean;
}

export type TargetKind = 'PROJECT' | 'DEPARTMENT';

export interface AssignmentTarget {
  kind: TargetKind;
  id: string;
  targetKey: string;
  name: string;
  /** A newer assignment takes this target over from this month. */
  replacedFrom?: string;
  /** Its newest report under this assignment (of the last three months). */
  report?: { id: string; month: string; status: ReportStatus; dueOn: string };
}

export interface Assignment {
  id: string;
  templateId: string;
  openDay: number;
  dueDay: number;
  startMonth: string;
  active: boolean;
  reviewManagers: boolean;
  targets: AssignmentTarget[];
  /** The day its next report opens (the server's; absent while paused). */
  opensOn?: string;
  submitterIds: string[];
  reviewerIds: string[];
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssignmentInput {
  templateId: string;
  targets: Array<{ kind: TargetKind; id: string }>;
  submitterIds: string[];
  reviewerIds: string[];
  reviewManagers: boolean;
  openDay: number;
  dueDay: number;
  startMonth: string;
  active: boolean;
}

export interface SetupOptions {
  projects: Array<{ id: string; code: string; name: string; companyIds: string[] }>;
  departments: Array<{ id: string; name: string; companyId: string | null; shared: boolean }>;
  people: Array<{ id: string; name: string }>;
  templates: Array<{ id: string; name: string; lang: TemplateLang }>;
  companies: Array<{ id: string; name: string }>;
}

export interface Distribution {
  /** Every administrator. */
  admins: boolean;
  /** The company's Managers (a company's own report only). */
  managers: boolean;
  userIds: string[];
}

export interface ScopeSettings {
  scopeKey: string;
  consolidationDay: number;
  autoBuild: boolean;
  autoSend: boolean;
  autoById: string | null;
  /** "Add the AI summary to automatic builds" (off by default: automatic builds are plain). */
  autoAi?: boolean;
  autoAiById?: string | null;
  /**
   * The administrator who switched the AI switch on: automatic AI summaries count against their AI limits.
   * `active` false: no longer an active administrator (automatic summaries are plain). Null: the switch is off.
   */
  aiBy?: { id: string; name: string; active: boolean } | null;
  distribution: Distribution;
  /** Named people (the list's and the CC's) who no longer have access: never sent it. */
  noAccess?: Array<{ id: string; name: string }>;
  /** Copies: staff, and outside email addresses (always the PDF, never a sign-in link). */
  cc?: CcList;
  /** Attach the PDF to the emails (off by default: a sign-in link only). */
  attachPdf?: boolean;
  /** The next automatic sending, whether the switch is on or not. */
  next?: NextSending;
}

export interface CcList {
  userIds: string[];
  emails: Array<{ email: string; name: string }>;
}
/** The month that would go next by itself: its day (`due`: the day has come), and its version (null: not built yet). */
export interface NextSending {
  month: string;
  on: string;
  due: boolean;
  version: number | null;
  approved: boolean;
  /** Earlier months that still go by themselves once approved. */
  waiting?: Array<{ month: string; version: number; approved: boolean }>;
}

export type SendVia = 'LINK' | 'PDF' | 'LINK_PDF' | 'NONE';
export type SkipReason = 'left' | 'no_email' | 'no_company' | 'same_address' | 'file_too_large' | 'blocked' | 'not_accepted';
export interface PlanPerson {
  userId: string | null;
  name: string;
  email: string;
  role: 'TO' | 'CC';
  via: SendVia;
  reason?: SkipReason;
}
/** Who a report goes to: worked out by the code that sends it (distribution.ts distributionPlan). */
export interface DistributionPlan {
  people: PlanPerson[];
  skipped: PlanPerson[];
  attachPdf: boolean;
  /** The PDF is over the limit, so it isn't attached. */
  tooLarge: boolean;
  /** Names this list: a confirm on an older one is refused (409 DISTRIBUTION_CHANGED). */
  key: string;
}
export interface SettingsPreview extends DistributionPlan {
  scopeKey: string;
  next: NextSending;
}
export interface SendPreview extends DistributionPlan {
  scopeKey: string;
  scopeName: string;
  month: string;
  version: number;
  approved: boolean;
  /** This version's newest sending (null: it never went); `sending`: one is still going out. */
  lastSent?: { at: string; recipients: number; sending: boolean } | null;
}

export interface SettingsInput {
  consolidationDay: number;
  autoBuild: boolean;
  autoSend: boolean;
  autoAi: boolean;
  distribution: Distribution;
  /** Left out: they stay as they are. */
  cc?: CcList;
  attachPdf?: boolean;
  /** Turning automatic sending on names the preview it was confirmed on. */
  previewKey?: string;
}

export const REPORT_STATUSES = ['PENDING', 'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED', 'APPROVED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** One row of the reports list. */
export interface MonthlyReportListItem {
  id: string;
  targetKey: string;
  kind: TargetKind;
  name: string;
  month: string;
  status: ReportStatus;
  openedOn: string;
  dueOn: string;
  openedLate: boolean;
  overdue: boolean;
  submittedAt: string | null;
  approvedAt: string | null;
  role: { submitter: boolean; reviewer: boolean };
}

export type HealthRag = 'GREEN' | 'AMBER' | 'RED';
export type KpiLight = 'green' | 'amber' | 'red' | 'none' | null;

/**
 * The figures a report shows next to what its people write (report-figures.ts ReportFigures): counts worked out by
 * the system, never typed. `training` and `workload` come only to administrators and Training managers, and only
 * for a department; `health.counts` and `projects` only for a department.
 */
export interface ReportFigures {
  tasks: { opened: number; finished: number; overdue: number; onTimePct: number | null };
  milestones: { due: number; finished: number };
  health: { rag: HealthRag | null; reasons: Array<{ code: string; text: string }>; counts?: Record<HealthRag, number> };
  risks: Array<{ code: string; text: string; project?: string }>;
  meetings: { held: number; openActions: number };
  inspections: { done: number; failedItems: number };
  kpis: Array<{ metric: string; value: number | null; light: KpiLight }>;
  projectKpis: Array<{ name: string; unit: string; value: number | null; target: number | null; direction: 'HIGHER' | 'LOWER'; project?: string }>;
  training?: { completionPct: number | null } | null;
  workload?: { openTasks: number; people: number } | null;
  projects?: number;
}

/** How the figures were taken: the month still running (up to a day), as at a moment (the snapshots), or final (approved). */
export type FiguresNote = { kind: 'running'; upTo: string } | { kind: 'asAt'; at: string } | { kind: 'final'; at: string };

export interface ReportFile {
  id: string;
  fieldId: string;
  name: string;
  mime: string;
  size: number;
  /** Their name, or "Removed person". */
  uploadedBy: string;
  createdAt: string;
}

export interface ReportComment {
  id: string;
  /** A comment, or the reason given when it was returned or reopened. */
  type: 'COMMENT' | 'RETURNED' | 'REOPENED';
  fieldId: string | null;
  body: string | null;
  at: string;
  by: { id: string; name: string } | null;
  /** Their name, or "Removed person". */
  byName: string;
}

/** What this person may do with the report now (report-service.ts get). */
export interface ReportCan {
  edit: boolean;
  submit: boolean;
  recall: boolean;
  startReview: boolean;
  comment: boolean;
  return: boolean;
  /** Only from day 2 of the next month (then `approvalOpensOn` is null). */
  approve: boolean;
  reopen: boolean;
  approvalOpensOn: string | null;
  /** This person submitted it: someone else must approve it (administrators too). */
  approveBlockedOwn?: true;
  /** …and nobody else could: no other reviewer, and no other administrator. */
  noOtherReviewer?: true;
}

export interface ReportLock {
  holder: { id: string | null; name: string };
  until: string;
  mine: boolean;
}

export interface MonthlyReportInfo {
  id: string;
  targetKey: string;
  kind: TargetKind;
  projectId: string | null;
  departmentId: string | null;
  name: string;
  month: string;
  status: ReportStatus;
  lang: TemplateLang;
  openedOn: string;
  dueOn: string;
  openedLate: boolean;
  overdue: boolean;
  /** The save counter: a save names the copy it was made on. */
  version: number;
  templateVersion: number;
  submittedAt: string | null;
  submittedById: string | null;
  approvedAt: string | null;
  approvedById: string | null;
  reopenCount: number;
}

/** One report (GET /monthly-reports/:id; also what every action and comment answers with). */
export interface MonthlyReportDetail {
  report: MonthlyReportInfo;
  structure: TemplateSection[];
  answers: Record<string, unknown>;
  files: ReportFile[];
  figures: ReportFigures | null;
  figuresNote: FiguresNote;
  /** Last month's report of the same target, when this person may see it (answers by field id). */
  last: { month: string; answers: Record<string, unknown>; figures: ReportFigures | null } | null;
  comments: ReportComment[];
  can: ReportCan;
  role: { submitter: boolean; reviewer: boolean; admin: boolean };
  /** Someone holds the 5-minute editing lock (null: nobody does). */
  lock: ReportLock | null;
}

export interface SaveResult {
  version: number;
  status: ReportStatus;
  savedAt: string;
  lock: { until: string };
}

/** The 409 when someone else holds the lock (details of REPORT_LOCKED). */
export interface LockedDetails {
  holder: { id: string | null; name: string };
  until: string | null;
}

export type ReportEventType = 'OPENED' | 'SAVED' | 'SUBMITTED' | 'RECALLED' | 'REVIEW_STARTED' | 'COMMENT' | 'RETURNED' | 'APPROVED' | 'REOPENED' | 'TEMPLATE_APPLIED';

export interface ReportHistoryItem {
  id: string;
  type: ReportEventType;
  at: string;
  actor: { id: string; name: string } | null;
  /** Written by the system itself (actorName "Automatic"). */
  system: boolean;
  /** Their name, "Automatic" or "Removed person". */
  actorName: string;
  fieldId: string | null;
  body: string | null;
  meta: { submissionNo?: number; tookOverFrom?: string; reopenCount?: number; system?: boolean; [key: string]: unknown } | null;
  version: number;
}

/** 12 months of one field ('<field id>') or figure ('auto:<block>.<name>'), oldest first. */
export interface TrendSeries {
  targetKey: string;
  name: string;
  key: string;
  months: string[];
  values: Array<number | null>;
}

export interface UploadedReportFile {
  id: string;
  fieldId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
}

export type ListScope = 'mine' | 'review' | 'all';

// ---------------------------------------------------------------- the consolidated report (management-service.ts, consolidate.ts, summary-ai.ts)

/** "All companies" — the administrators' consolidated report over every company. */
export const ALL_SCOPE = 'all';

/** The tiles of "KPIs at a glance" and the month-on-month rows (consolidate.ts TILE_KEYS; labels stored in English). */
export const TILE_KEYS = ['projects', 'departments', 'tasksOpened', 'tasksFinished', 'tasksOverdue', 'milestonesDue', 'milestonesFinished', 'meetingsHeld', 'openActions', 'inspectionsDone', 'failedItems', 'healthGreen', 'healthAmber', 'healthRed'] as const;
export type TileKey = (typeof TILE_KEYS)[number];

export interface ManagementTile {
  key: TileKey;
  label: string;
  value: number;
}

export interface CondensedNumber {
  fieldId: string;
  label: string;
  type: FieldType;
  value: number | null;
  last: number | null;
  target: number | null;
  better: 'HIGHER' | 'LOWER' | null;
  rag: 'green' | 'amber' | 'red' | null;
  change: number | null;
  arrow: 'up' | 'down' | 'same' | null;
  good: boolean | null;
  /** One of the 12 sections shows it already. */
  routed?: boolean;
}

export interface CondensedText {
  fieldId: string;
  label: string;
  /** Plain text, at most 600 characters. */
  text: string;
  /** The answer was longer. */
  cut: boolean;
  /** One of the 12 sections shows it already. */
  routed?: boolean;
}

/** One answer as a section shows it: exactly one of text, day, yes, items, number, table or matrix (management-sections.ts). */
export interface EntryField {
  fieldId: string;
  type: FieldType;
  label: string;
  text?: string;
  cut?: boolean;
  day?: string;
  yes?: boolean;
  items?: string[];
  number?: { value: number; last: number | null; target: number | null; rag: 'green' | 'amber' | 'red' | null; change: number | null; good: boolean | null; currency?: string };
  table?: { columns: string[]; rows: string[][]; more: number };
  matrix?: { columns: { label: string; kind: MatrixKind }[]; rows: { label: string; cells: (MatrixCell | null)[] }[] };
}
/** What one template section of one approved report gave. */
export interface SectionEntry {
  reportId: string;
  targetKey: string;
  kind: TargetKind;
  id: string;
  name: string;
  title: string;
  fields: EntryField[];
}
export interface CompanyRow {
  /** Null: the departments every company shares. */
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

/** A report's figures as the consolidated report keeps them (training and workload never). */
export type KeyFigures = Pick<ReportFigures, 'tasks' | 'milestones' | 'health' | 'risks' | 'meetings' | 'inspections' | 'kpis' | 'projectKpis'> & { projects?: number };

/** One approved monthly report, condensed. */
export interface CondensedReport {
  reportId: string;
  targetKey: string;
  kind: TargetKind;
  /** The project's or department's id. */
  id: string;
  name: string;
  status: ReportStatus;
  version: number;
  reopenCount: number;
  approvedAt: string | null;
  numbers: CondensedNumber[];
  texts: CondensedText[];
  figures: KeyFigures | null;
}

export interface MissingReport {
  target: { key: string; kind: TargetKind; id: string; name: string };
  reportId: string;
  status: ReportStatus;
  dueOn: string;
  overdue: boolean;
}

export interface MonthOnMonthRow {
  key: TileKey;
  label: string;
  now: number;
  last: number | null;
  change: number | null;
  good: boolean | null;
}

export interface ManagementContent {
  cover: { scopeKey: string; scopeName: string; month: string; reports: number; approved: number; missing: number; builtOn: string };
  kpis: ManagementTile[];
  projects: CondensedReport[];
  departments: CondensedReport[];
  monthOnMonth: MonthOnMonthRow[];
  missing: MissingReport[];
  /** What the approved reports gave to sections 3 to 12 (absent: built before the 12 sections). */
  sections?: Partial<Record<ReportSectionKey, SectionEntry[]>>;
  /** Company-wise performance: the scope's own companies only. */
  companies?: CompanyRow[];
}

/** A summary saved before 21 Dec 2026 has only five of these: read a part with `?? []`. */
export const SUMMARY_PARTS = ['highlights', 'challenges', 'risks', 'delays', 'recurring', 'kpiChanges', 'attention', 'recommendations', 'priorities'] as const;
export type SummaryPart = (typeof SUMMARY_PARTS)[number];
export type SummarySourceKind = 'project' | 'department' | 'scope';

export interface SummaryItem {
  text: string;
  /** What it came from: a project, a department, or the whole report (kind 'scope', id = the scope key). */
  source: { kind: SummarySourceKind; id: string; name: string };
  /** A recurring problem: every report it came from. */
  places?: Array<{ kind: SummarySourceKind; id: string; name: string; month: string }>;
}
/** An item as PUT /summary wants it. */
export type SummaryBody = Record<SummaryPart, Array<{ text: string; source: { kind: SummarySourceKind; id: string }; places?: Array<{ kind: SummarySourceKind; id: string; month: string }> }>>;

/** The summary; `aiOrigin` on an administrator's edit of the AI's wording. */
export type ManagementSummary = Record<SummaryPart, SummaryItem[]> & { aiOrigin?: boolean };

/** none: no summary yet; plain: worked out by the server; ai: the AI's wording; edited: an administrator's edit. */
export type SummarySourceValue = 'none' | 'plain' | 'ai' | 'edited';

/** LEGACY: made before approvals existed (it may still be approved). */
export type ManagementState = 'DRAFT' | 'APPROVED' | 'SENT' | 'LEGACY';

/** One version of a consolidated report, as lists show it. */
export interface ManagementReportMeta {
  id: string;
  scopeKey: string;
  scopeName: string;
  companyId: string | null;
  month: string;
  version: number;
  builtAt: string;
  builtAuto: boolean;
  builtById: string | null;
  /** Who prepared it (null: automatic). */
  builtBy: string | null;
  state: ManagementState;
  approvedAt: string | null;
  approvedBy: string | null;
  /** Null: not sent. `failed` null: a sending made before each person was recorded. */
  distribution: { times: number; at: string; recipients: number; failed: number | null } | null;
  summarySource: SummarySourceValue;
  summaryLang: TemplateLang;
  /** "Prepared with AI": the AI's wording, or an administrator's edit of it. */
  aiMarked: boolean;
  reports: number;
  approved: number;
  missing: number;
}

/** The list: the newest version of each scope and month, with how many versions it has. */
export interface ManagementListItem extends ManagementReportMeta {
  versions: number;
}

export interface ManagementSend {
  sentAt: string;
  /** The administrator who sent it (null: sent automatically, or the person was removed and `auto` is false). */
  by: string | null;
  auto: boolean;
  recipients: number;
  version: number;
  /** Administrators only: each person, and what happened. */
  people?: Array<{ name: string; email: string; role: 'TO' | 'CC'; via: SendVia; result: 'SENDING' | 'SENT' | 'QUEUED' | 'FAILED' | 'SKIPPED'; reason: SkipReason | null }>;
}

/** The administrators' cards for one company and month (GET /management-reports/overview). */
export interface ReportingOverview {
  scopeKey: string;
  month: string;
  expected: number;
  projects: number;
  departments: number;
  submitted: number;
  pending: number;
  overdue: number;
  approved: number;
  percent: number | null;
}

export interface ManagementReportDetail extends ManagementReportMeta {
  newestVersion: number;
  newestApproved: number | null;
  /** The save counter: an edit or approval names the copy it was made on (409 REPORT_CHANGED). */
  rev: number;
  note: string | null;
  decisions: string | null;
  content: ManagementContent;
  summary: ManagementSummary | null;
  sends: ManagementSend[];
  /** askApproval: a company Manager may ask the administrators to approve this draft. openReports: the single monthly reports open for them. */
  can: { edit: boolean; approve: boolean; build: boolean; send: boolean; askApproval?: boolean; openReports?: boolean };
  /** A company Manager asked for this version's approval (whoever runs the report sees it). */
  approvalAsked?: { at: string; by: string } | null;
  /** Whoever runs the report: how many people "Send to management" would reach now. */
  recipientCount?: number;
}

export interface ManagementSendResult {
  version: number;
  recipients: number;
  emailed: number;
  failed: number;
  sentAt: string;
}


export const MONTHLY_REPORT_KEYS = {
  all: ['monthly-reports'] as const,
  access: MONTHLY_ACCESS_KEY,
  templates: ['monthly-reports', 'templates'] as const,
  template: (id: string) => ['monthly-reports', 'templates', id] as const,
  ready: (lang: TemplateLang) => ['monthly-reports', 'templates', 'ready', lang] as const,
  versions: (id: string) => ['monthly-reports', 'templates', id, 'versions'] as const,
  assignments: ['monthly-reports', 'assignments'] as const,
  options: ['monthly-reports', 'options'] as const,
  settings: (scopeKey: string) => ['monthly-reports', 'settings', scopeKey] as const,
  list: (q: { month?: string; status?: string; scope?: string; projectId?: string }) => ['monthly-reports', 'list', q] as const,
  report: (id: string) => ['monthly-reports', 'report', id] as const,
  history: (id: string) => ['monthly-reports', 'report', id, 'history'] as const,
  trends: (target: string, key: string) => ['monthly-reports', 'trends', target, key] as const,
  management: ['management-reports'] as const,
  managementLists: ['management-reports', 'list'] as const,
  managementList: (month?: string) => ['management-reports', 'list', month ?? ''] as const,
  managementReport: (id: string) => ['management-reports', 'report', id] as const,
  managementVersions: (id: string) => ['management-reports', 'report', id, 'versions'] as const,
  overview: (scopeKey: string, month: string) => ['management-reports', 'list', 'overview', scopeKey, month] as const,
};

const enc = encodeURIComponent;
const query = (q: Record<string, string | undefined>) => {
  const parts = Object.entries(q).filter((e): e is [string, string] => !!e[1]).map(([k, v]) => `${k}=${enc(v)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export function monthlyReportsApi(client: ApiClient) {
  const tpl = (id: string) => `/monthly-reports/templates/${enc(id)}`;
  const rep = (id: string) => `/monthly-reports/${enc(id)}`;
  const mgmt = (id: string) => `/management-reports/${enc(id)}`;
  return {
    access: () => fetchMonthlyAccess(client),

    // ---------------------------------------------------------------- setup (administrators)
    templates: () => client.get<{ data: ReportTemplate[] }>('/monthly-reports/templates').then((r) => r.data),
    template: (id: string) => client.get<{ data: ReportTemplate }>(tpl(id)).then((r) => r.data),
    createTemplate: (input: TemplateInput) => client.post<{ data: ReportTemplate }>('/monthly-reports/templates', input).then((r) => r.data),
    readyTemplates: (lang: TemplateLang) => client.get<{ data: ReadyTemplate[] }>(`/monthly-reports/templates/ready${query({ lang })}`).then((r) => r.data),
    importReady: (input: { keys: ReadyKey[]; lang: TemplateLang; missingOnly?: boolean; name?: string }) => client.post<{ data: { made: ReportTemplate[]; already: number } }>('/monthly-reports/templates/ready/import', input).then((r) => r.data),
    saveTemplateDraft: (id: string, input: TemplateInput & { rev: number }) => client.put<{ data: ReportTemplate }>(`${tpl(id)}/draft`, input).then((r) => r.data),
    discardTemplateDraft: (id: string, rev: number) => client.post<{ data: ReportTemplate }>(`${tpl(id)}/draft/discard`, { rev }).then((r) => r.data),
    publishTemplate: (id: string, input: TemplateUpdate) => client.post<{ data: { template: ReportTemplate; applied: number } }>(`${tpl(id)}/publish`, input).then((r) => r.data),
    restoreTemplateVersion: (id: string, version: number, rev: number) => client.post<{ data: ReportTemplate }>(`${tpl(id)}/versions/${version}/restore`, { rev }).then((r) => r.data),
    removeTemplate: (id: string) => client.del<void>(tpl(id)),
    duplicateTemplate: (id: string) => client.post<{ data: ReportTemplate }>(`${tpl(id)}/duplicate`, {}).then((r) => r.data),
    archiveTemplate: (id: string, archived: boolean) => client.post<{ data: ReportTemplate }>(`${tpl(id)}/archive`, { archived }).then((r) => r.data),
    templateVersions: (id: string) => client.get<{ data: TemplateVersion[] }>(`${tpl(id)}/versions`).then((r) => r.data),
    assignments: () => client.get<{ data: Assignment[] }>('/monthly-reports/assignments').then((r) => r.data),
    createAssignment: (input: AssignmentInput) => client.post<{ data: Assignment }>('/monthly-reports/assignments', input).then((r) => r.data),
    updateAssignment: (id: string, input: AssignmentInput) => client.put<{ data: Assignment }>(`/monthly-reports/assignments/${enc(id)}`, input).then((r) => r.data),
    assignmentDefaults: (kind: TargetKind, id: string) => client.get<{ data: { submitterIds: string[] } }>(`/monthly-reports/assignments/defaults${query({ kind, id })}`).then((r) => r.data),
    options: () => client.get<{ data: SetupOptions }>('/monthly-reports/options').then((r) => r.data),
    settings: (scopeKey: string) => client.get<{ data: ScopeSettings }>(`/monthly-reports/settings/${enc(scopeKey)}`).then((r) => r.data),
    saveSettings: (scopeKey: string, input: SettingsInput) => client.put<{ data: ScopeSettings }>(`/monthly-reports/settings/${enc(scopeKey)}`, input).then((r) => r.data),

    previewSettings: (scopeKey: string, input: Pick<SettingsInput, 'consolidationDay' | 'attachPdf' | 'distribution' | 'cc'>) => client.post<{ data: SettingsPreview }>(`/monthly-reports/settings/${enc(scopeKey)}/preview`, input).then((r) => r.data),

    // ---------------------------------------------------------------- one report
    list: (q: { month?: string; status?: ReportStatus; scope?: ListScope; projectId?: string } = {}) => client.get<{ data: MonthlyReportListItem[] }>(`/monthly-reports${query(q)}`).then((r) => r.data),
    report: (id: string) => client.get<{ data: MonthlyReportDetail }>(rep(id)).then((r) => r.data),
    saveAnswers: (id: string, answers: Record<string, unknown>, version: number) => client.put<{ data: SaveResult }>(`${rep(id)}/answers`, { answers, version }).then((r) => r.data),
    lock: (id: string, takeOver = false) => client.post<{ data: ReportLock }>(`${rep(id)}/lock`, takeOver ? { takeOver: true } : {}).then((r) => r.data),
    /** Submit, return and approve name the copy the person saw (`version`): 409 REPORT_VERSION when it moved on. */
    submit: (id: string, version: number) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/submit`, { version }).then((r) => r.data),
    recall: (id: string) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/recall`, {}).then((r) => r.data),
    startReview: (id: string) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/start-review`, {}).then((r) => r.data),
    returnReport: (id: string, reason: string, version: number, comments?: Array<{ fieldId: string; body: string }>) =>
      client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/return`, { reason, version, ...(comments?.length ? { comments } : {}) }).then((r) => r.data),
    approve: (id: string, version: number) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/approve`, { version }).then((r) => r.data),
    reopen: (id: string, reason: string) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/reopen`, { reason }).then((r) => r.data),
    comment: (id: string, body: string, fieldId?: string | null) => client.post<{ data: MonthlyReportDetail }>(`${rep(id)}/comments`, { body, ...(fieldId ? { fieldId } : {}) }).then((r) => r.data),
    history: (id: string) => client.get<{ data: ReportHistoryItem[] }>(`${rep(id)}/history`).then((r) => r.data),
    trends: (target: string, key: string) => client.get<{ data: TrendSeries }>(`/monthly-reports/trends${query({ target, key })}`).then((r) => r.data),
    uploadFile: (id: string, fieldId: string, file: File) => {
      const form = new FormData();
      form.append('fieldId', fieldId);
      form.append('file', file);
      // The field goes in the address too: the server reads only the text fields sent before the file.
      return client.upload<{ data: UploadedReportFile }>(`${rep(id)}/files${query({ fieldId })}`, form).then((r) => r.data);
    },
    file: (id: string, fileId: string) => client.getBlob(`${rep(id)}/files/${enc(fileId)}`),
    removeFile: (id: string, fileId: string) => client.del<void>(`${rep(id)}/files/${enc(fileId)}`),

    // ---------------------------------------------------------------- the consolidated report
    managementList: (month?: string) => client.get<{ data: ManagementListItem[] }>(`/management-reports${query({ month })}`).then((r) => r.data),
    managementReport: (id: string) => client.get<{ data: ManagementReportDetail }>(mgmt(id)).then((r) => r.data),
    managementVersions: (id: string) => client.get<{ data: ManagementReportMeta[] }>(`${mgmt(id)}/versions`).then((r) => r.data),
    build: (scopeKey: string, month: string) => client.post<{ data: ManagementReportDetail }>('/management-reports/build', { scopeKey, month }).then((r) => r.data),
    overview: (scopeKey: string, month: string) => client.get<{ data: ReportingOverview }>(`/management-reports/overview${query({ scopeKey, month })}`).then((r) => r.data),
    editSummary: (id: string, summary: SummaryBody, rev: number) => client.put<{ data: ManagementReportDetail }>(`${mgmt(id)}/summary`, { summary, rev }).then((r) => r.data),
    editNotes: (id: string, input: { note?: string | null; decisions?: string | null; rev: number }) => client.put<{ data: ManagementReportDetail }>(`${mgmt(id)}/notes`, input).then((r) => r.data),
    approveManagement: (id: string, rev: number) => client.post<{ data: ManagementReportDetail }>(`${mgmt(id)}/approve`, { rev }).then((r) => r.data),
    askApproval: (id: string) => client.post<{ data: ManagementReportDetail }>(`${mgmt(id)}/ask-approval`, {}).then((r) => r.data),
    sendPreview: (id: string) => client.get<{ data: SendPreview }>(`${mgmt(id)}/distribution`).then((r) => r.data),
    regenerate: (id: string, lang: TemplateLang) => client.post<{ data: ManagementReportDetail }>(`${mgmt(id)}/summary/regenerate`, { lang }).then((r) => r.data),
    pdf: (id: string) => client.getBlob(`${mgmt(id)}/pdf`),
    send: (id: string, previewKey: string) => client.post<{ data: ManagementSendResult }>(`${mgmt(id)}/send`, { previewKey }).then((r) => r.data),
  };
}
