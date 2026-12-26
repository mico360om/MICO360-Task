/**
 * Monthly reports (design §7): the one store every part of the feature reads and writes through. It grows task by
 * task (plan Ruling A): the setup (templates, their versions, assignments, a scope's settings and distribution, the
 * pickers' options) and the few report methods a template change needs; the report, cycle and management methods
 * come later. memory-report-store.ts (tests) and prisma-report-store.ts are kept in step.
 */
import type { TemplateSection } from './template-rules';

export type TemplateLang = 'en' | 'ar';
export type TemplateStatus = 'ACTIVE' | 'ARCHIVED';
export type TargetKind = 'PROJECT' | 'DEPARTMENT';
export type PersonRole = 'SUBMITTER' | 'REVIEWER';
export type DistributionKind = 'ADMINS' | 'MANAGERS' | 'USER';

export interface TemplateRow {
  id: string;
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
  version: number;
  status: TemplateStatus;
  /** When the first report was opened from it (then it can only be archived, never deleted). */
  usedAt: Date | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** What an administrator is still changing (null: nothing). No report ever reads it. */
  draft: TemplateDraft | null;
  /** Counts every change of the draft or of the published version: a save names the count it was opened with. */
  draftRev: number;
  /** The ready-made template it was imported from ("hr:en"); null: made here. */
  readyKey: string | null;
}

export interface TemplateDraft extends TemplateData {
  byId: string | null;
  at: Date;
}

export interface TemplateVersionRow {
  templateId: string;
  version: number;
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
  createdById: string | null;
  createdAt: Date;
}

/** What a template is saved with (and a version row written with). */
export interface TemplateData {
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
}

export interface AssignmentTarget {
  kind: TargetKind;
  /** The project's or the department's id. */
  id: string;
  /** `project:<id>` or `department:<id>`. */
  targetKey: string;
}

export interface AssignmentData {
  templateId: string;
  openDay: number;
  dueDay: number;
  startMonth: string;
  active: boolean;
  reviewManagers: boolean;
  targets: AssignmentTarget[];
  submitterIds: string[];
  reviewerIds: string[];
}

export interface AssignmentRow extends AssignmentData {
  id: string;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ScopeSettingsRow {
  scopeKey: string;
  consolidationDay: number;
  autoBuild: boolean;
  autoSend: boolean;
  /** The administrator who last switched automatic building or sending on (a record; no cost attached). */
  autoById: string | null;
  /** Automatic builds also ask the AI for the summary (off by default; off = automatic builds are plain). */
  autoAi: boolean;
  /** Who switched autoAi on: automatic AI summaries count against their AI limits. Null while it is off. */
  autoAiById: string | null;
  /** Attach the PDF to account holders' emails (off by default; an outside address always gets it). */
  attachPdf: boolean;
}

/** What saveSettings writes: the AI and PDF switches may be left out (a new row: off; an existing one: kept). */
export type ScopeSettingsWrite = Omit<ScopeSettingsRow, 'autoAi' | 'autoAiById' | 'attachPdf'> & Partial<Pick<ScopeSettingsRow, 'autoAi' | 'autoAiById' | 'attachPdf'>>;

export interface DistributionRow {
  kind: DistributionKind;
  userId: string | null;
}

/** One person on a scope's CC list: an account (userId) or an outside address (email). */
export interface CcRow {
  userId: string | null;
  email: string | null;
  name: string;
}

/** A person as the setup pages need them. */
export interface SetupPerson {
  id: string;
  name: string;
  /** ACTIVE and not deleted. */
  active: boolean;
  client: boolean;
}

export interface SetupProject {
  id: string;
  code: string;
  name: string;
  /** Not deleted and not archived (its own status, or every company of it archived). */
  live: boolean;
  companyIds: string[];
  /** Its owner, named manager and MANAGER members (the default submitters). */
  managerIds: string[];
}

export interface SetupDepartment {
  id: string;
  name: string;
  active: boolean;
  /** Null: a shared department. */
  companyId: string | null;
  headIds: string[];
}

export interface SetupCompany {
  id: string;
  name: string;
  active: boolean;
}

/** A report that is still being written (PENDING or DRAFT): what a template change may replace. */
export interface OpenReport {
  id: string;
  status: 'PENDING' | 'DRAFT';
  templateVersion: number;
  structure: TemplateSection[];
  answers: Record<string, unknown>;
  /** Its save counter: a template change is written only over the copy it read. */
  version: number;
}

export interface ReportEventData {
  reportId: string;
  actorId: string | null;
  type: string;
  fieldId?: string | null;
  body?: string | null;
  meta?: unknown;
  version?: number;
  /** When it happened (default: the database's clock); SAVED lines use the service's clock so they merge by it. */
  at?: Date;
}

export type ReportStatusValue = 'PENDING' | 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'RETURNED' | 'APPROVED';

/** A monthly report as the report service reads it. */
export interface ReportRow {
  id: string;
  assignmentId: string;
  targetKey: string;
  kind: TargetKind;
  projectId: string | null;
  departmentId: string | null;
  month: string;
  templateId: string;
  templateVersion: number;
  structure: TemplateSection[];
  lang: TemplateLang;
  status: ReportStatusValue;
  openedOn: string;
  dueOn: string;
  openedLate: boolean;
  answers: Record<string, unknown>;
  figures: unknown;
  figuresAt: Date | null;
  figuresFinal: boolean;
  version: number;
  lockedById: string | null;
  lockedUntil: Date | null;
  submittedAt: Date | null;
  submittedById: string | null;
  approvedAt: Date | null;
  approvedById: string | null;
  reopenCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** What a report write may change. */
export type ReportChange = Partial<
  Pick<
    ReportRow,
    'status' | 'answers' | 'figures' | 'figuresAt' | 'figuresFinal' | 'lockedById' | 'lockedUntil' | 'submittedAt' | 'submittedById' | 'approvedAt' | 'approvedById' | 'reopenCount'
  >
> & {
  /** Count a save (version + 1). */
  bumpVersion?: boolean;
};

/**
 * A conditional write: only while the report still matches. `version`: its save counter; `status`: one of these;
 * `lockFree`: nobody else holds an unexpired lock (`by` may hold it); `notFinal`: its figures aren't frozen.
 */
export interface ReportGuard {
  version?: number;
  status?: readonly ReportStatusValue[];
  lockFree?: { by: string; now: Date };
  notFinal?: boolean;
}

export interface ReportEventRow {
  id: string;
  reportId: string;
  actorId: string | null;
  type: string;
  fieldId: string | null;
  body: string | null;
  meta: unknown;
  version: number;
  createdAt: Date;
}

export interface ReportFileRow {
  id: string;
  reportId: string;
  fieldId: string;
  fileKey: string;
  name: string;
  mime: string;
  size: number;
  uploadedById: string | null;
  createdAt: Date;
}

export interface ReportQuery {
  ids?: string[];
  assignmentIds?: string[];
  targetKeys?: string[];
  month?: string;
  status?: ReportStatusValue;
  /** Any of these statuses (the cycle sweep reads every report still open or waiting). */
  statuses?: readonly ReportStatusValue[];
  /** Any of these months (the automatic build reads last month and the earlier months already consolidated at once). */
  months?: readonly string[];
}

/** What the cycle sweep opens a report with (its structure is the template's frozen copy). */
export interface NewReport {
  assignmentId: string;
  targetKey: string;
  kind: TargetKind;
  projectId: string | null;
  departmentId: string | null;
  month: string;
  templateId: string;
  templateVersion: number;
  structure: TemplateSection[];
  lang: TemplateLang;
  openedOn: string;
  dueOn: string;
  openedLate: boolean;
}

/** A target as the access check needs it: its (main) company, and whether it is a shared department. */
export interface TargetCompany {
  targetKey: string;
  name: string;
  companyId: string | null;
  /** Every company the target belongs to (a project may be in several; the main one is first). */
  companyIds: string[];
  shared: boolean;
}


export type SummarySourceValue = 'none' | 'plain' | 'ai' | 'edited';

/** A consolidated monthly management report (one version of it). */
export interface ManagementRow {
  id: string;
  /** `company:<id>` or `all`. */
  scopeKey: string;
  companyId: string | null;
  month: string;
  version: number;
  content: unknown;
  summary: unknown;
  summarySource: SummarySourceValue;
  summaryLang: TemplateLang;
  /** What it was made from (consolidate.ts inputsHash). */
  inputsHash: string;
  builtById: string | null;
  builtAuto: boolean;
  pdfKey: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** False: made before approvals (v1.48.1 or earlier): readable as it was. True: a draft until approvedAt is set. */
  needsApproval: boolean;
  /** Set once: from then on nothing writes to it. */
  approvedAt: Date | null;
  approvedById: string | null;
  /** Counts the edits: an approval names the copy that was read. */
  rev: number;
  note: string | null;
  decisions: string | null;
  /** A company Manager asked the administrators to approve this version (once), and who. */
  approvalAskedAt: Date | null;
  approvalAskedById: string | null;
}

export type NewManagement = Omit<ManagementRow, 'id' | 'version' | 'pdfKey' | 'createdAt' | 'updatedAt' | 'approvedAt' | 'approvedById' | 'rev' | 'approvalAskedAt' | 'approvalAskedById'>;

/** A consolidated version without its content (what the automatic build compares with). */
export type ManagementHead = Pick<ManagementRow, 'id' | 'scopeKey' | 'month' | 'version' | 'inputsHash' | 'createdAt' | 'needsApproval' | 'approvedAt'>;

/** What the lists and cards show of a version: its cover, not its whole content or summary. */
export type ManagementMetaRow = Omit<ManagementRow, 'content' | 'summary'> & {
  /** content.cover as it was stored (null: none). */
  cover: unknown;
  /** The summary is an administrator's edit of the AI's words. */
  aiOrigin: boolean;
};

export interface ManagementQuery {
  ids?: string[];
  scopeKeys?: string[];
  month?: string;
}

/** What may be written on a version that isn't approved. */
export interface ManagementChange {
  summary?: unknown;
  summarySource?: SummarySourceValue;
  summaryLang?: TemplateLang;
  note?: string | null;
  decisions?: string | null;
}

export interface ReportStore {
  /**
   * One setup change at a time across the site (a template's next version, the one-assignment-per-target check):
   * `work` runs with a store inside the lock's transaction.
   */
  withSetupLock<T>(work: (store: ReportStore) => Promise<T>): Promise<T>;

  // Templates
  templates(): Promise<TemplateRow[]>;
  template(id: string): Promise<TemplateRow | null>;
  /** Makes the template at version 1, and its version 1 row. */
  createTemplate(data: TemplateData, createdById: string | null, readyKey?: string | null): Promise<TemplateRow>;
  /** Saves the template at `version`, and writes that version's row (one transaction). Its draft goes; draftRev counts. Only while draftRev is still `rev`: null (nothing written) when someone changed it meanwhile. */
  updateTemplate(id: string, rev: number, data: TemplateData, version: number, createdById: string | null): Promise<TemplateRow | null>;
  /** Keeps (or, null, removes) the draft while draftRev is still `rev`, and counts it. Null: someone changed it meanwhile. */
  saveTemplateDraft(id: string, rev: number, draft: TemplateDraft | null): Promise<TemplateRow | null>;
  setTemplateStatus(id: string, status: TemplateStatus): Promise<TemplateRow>;
  removeTemplate(id: string): Promise<void>;
  templateVersions(id: string): Promise<TemplateVersionRow[]>;
  /** How many assignments (active or not) use each template. */
  assignmentCounts(): Promise<Map<string, number>>;

  // Assignments
  assignments(): Promise<AssignmentRow[]>;
  assignment(id: string): Promise<AssignmentRow | null>;
  createAssignment(data: AssignmentData, createdById: string | null): Promise<AssignmentRow>;
  /** Replaces its fields, targets and people (one transaction). */
  updateAssignment(id: string, data: AssignmentData): Promise<AssignmentRow>;

  // A scope's settings and distribution list
  settings(scopeKey: string): Promise<ScopeSettingsRow | null>;
  distribution(scopeKey: string): Promise<DistributionRow[]>;
  /** The scope's CC list, by name. */
  cc(scopeKey: string): Promise<CcRow[]>;
  /** Writes the settings and REPLACES the scope's distribution rows — and its CC list, when given — in one transaction. */
  saveSettings(row: ScopeSettingsWrite, distribution: DistributionRow[], cc?: { rows: readonly CcRow[]; by: string }): Promise<void>;

  // What the pickers offer, and what the checks look up
  projects(ids?: string[]): Promise<SetupProject[]>;
  departments(ids?: string[]): Promise<SetupDepartment[]>;
  people(ids?: string[]): Promise<SetupPerson[]>;
  companies(): Promise<SetupCompany[]>;

  // Reports (the part a template change needs)
  openReportsOfTemplate(templateId: string): Promise<OpenReport[]>;
  /** One report, while it is still PENDING or DRAFT (null otherwise). */
  openReport(reportId: string): Promise<OpenReport | null>;
  /**
   * Replaces a still-open report's structure and answers (and counts a save, so an editor holding the old copy is
   * told), with its TEMPLATE_APPLIED event — only while it is still PENDING or DRAFT and still at save counter
   * `version` (then it becomes version + 1). False: it was saved or moved on meanwhile.
   */
  applyTemplate(reportId: string, version: number, data: { structure: TemplateSection[]; answers: Record<string, unknown>; templateVersion: number; lang: TemplateLang }, event: ReportEventData): Promise<boolean>;
  addEvent(event: ReportEventData): Promise<void>;

  // Reports (the report service)
  report(id: string): Promise<ReportRow | null>;
  reports(q: ReportQuery): Promise<ReportRow[]>;
  /**
   * Writes `change` only while the report matches `guard` (one conditional update), with these events in the same
   * transaction. Null: it no longer matched (re-read to find out why).
   */
  updateReport(id: string, guard: ReportGuard, change: ReportChange, events?: ReportEventData[]): Promise<ReportRow | null>;
  events(reportId: string): Promise<ReportEventRow[]>;
  /** The person's newest event of a type on a report. */
  lastEventOf(reportId: string, actorId: string, type: string): Promise<ReportEventRow | null>;
  updateEvent(id: string, change: { version?: number; meta?: unknown }): Promise<void>;
  countEvents(reportId: string, type: string): Promise<number>;
  files(reportId: string): Promise<ReportFileRow[]>;
  addFile(row: Omit<ReportFileRow, 'id' | 'createdAt'>): Promise<ReportFileRow>;
  removeFile(id: string): Promise<void>;
  /** Names and companies of targets (`project:<id>` / `department:<id>`). */
  targetCompanies(targetKeys: string[]): Promise<Map<string, TargetCompany>>;
  /** The companies this person is a company Manager of (MANAGER role + member), and whether they are a Training manager. */
  viewerFacts(userId: string): Promise<{ managerCompanyIds: string[]; trainingManager: boolean }>;
  /** Active staff who are company Managers of this company. */
  companyManagers(companyId: string): Promise<string[]>;
  /** Which of these people belong to this company (company_members). */
  companyMemberIds(companyId: string, userIds: string[]): Promise<string[]>;
  /**
   * Everyone any scope's report may go to, as rows; staff on a CC list as USER rows (they may open it too), also one
   * whose address was added as an outside one.
   */
  allDistribution(): Promise<Array<DistributionRow & { scopeKey: string }>>;
  /**
   * Opens a report unless one exists for this target and month (UNIQUE(targetKey, month), createMany skipDuplicates):
   * writes it with its OPENED event and marks the template used, in one transaction. Null: it already existed.
   */
  createReport(data: NewReport, event: Omit<ReportEventData, 'reportId'>): Promise<ReportRow | null>;
  /** Active staff administrators (who may approve when no reviewer other than the submitter is left). */
  activeAdminIds(): Promise<string[]>;

  // Consolidated reports (management-service)
  /** Newest month first, then scope, newest version first. Whole contents: for a list, use managementMetas. */
  managementReports(q: ManagementQuery): Promise<ManagementRow[]>;
  /** The same order, with only what the lists and cards show. */
  managementMetas(ids: readonly string[]): Promise<ManagementMetaRow[]>;
  managementReport(id: string): Promise<ManagementRow | null>;
  /** Every version of these months (null: every month) and, when given, these scopes, without content: a light read. */
  managementHeads(months: readonly string[] | null, scopeKeys?: readonly string[]): Promise<ManagementHead[]>;
  /**
   * Adds the next version of a scope's month (UNIQUE(scopeKey, month, version): two builds at once never share a
   * number). `onlyIfChanged`: not when the newest version was made from the same inputs (null then).
   */
  createManagement(data: NewManagement, opts?: { onlyIfChanged?: boolean }): Promise<ManagementRow | null>;
  /**
   * Writes a version while it isn't approved (always: an approved one is locked here, not only in the page) and still is
   * what the guard says: its summary's source and language (an AI answer never overwrites an edit), or its `rev`. Counts
   * the edit. Null: it no longer matched.
   */
  updateManagementSummary(id: string, guard: { sources?: readonly SummarySourceValue[]; lang?: TemplateLang; rev?: number }, change: ManagementChange): Promise<ManagementRow | null>;
  /** Approves it once, while it isn't approved and still is the copy that was read. Null: someone was first, or it changed. */
  approveManagement(id: string, rev: number, by: string, at: Date): Promise<ManagementRow | null>;
  /** Marks that its approval was asked for: true only for the first ask of a version that isn't approved. */
  askManagementApproval(id: string, by: string, at: Date): Promise<boolean>;
  /** The AI summary cached for these facts and language (monthly_summary_cache). */
  summaryCache(hash: string): Promise<unknown | null>;
  /** Keeps it (the first one written for a hash stays). */
  saveSummaryCache(hash: string, lang: TemplateLang, summary: unknown): Promise<void>;

  // Distribution (Task 8)
  /** The accounts that use these email addresses (lower case), whatever their state. */
  accountsByEmail(emails: readonly string[]): Promise<Array<{ id: string; email: string; active: boolean; client: boolean }>>;
  /** People with their email address, for the distribution email (whoever of `ids` exists). */
  mailContacts(ids: string[]): Promise<MailContact[]>;
  /** Writes one sending of a version and everyone on it, before the first email goes (management_report_sends, _recipients). */
  openSend(row: Omit<ManagementSendRow, 'id' | 'sentAt'>, people: readonly NewSendPerson[]): Promise<{ row: ManagementSendRow; peopleIds: string[] }>;
  /** What happened to one person's email. */
  setSendPerson(id: string, outcome: { result: SendPersonResult; reason: SkipReason | null }): Promise<void>;
  /** The people of these sendings, as they were written. A sending made before 21 Dec 2026 has none. */
  sendPeople(sendIds: readonly string[]): Promise<SendPersonRow[]>;
  /** The sendings of one version, newest first. */
  sends(reportId: string): Promise<ManagementSendRow[]>;
  /** The same for several versions at once. */
  sendsOf(reportIds: readonly string[]): Promise<ManagementSendRow[]>;
  /** The once-only claims (reminder_logs) that begin with this. */
  claimedKeys(prefix: string): Promise<string[]>;
  /** Where its PDF is cached in the private folder (null: none). Never changes anything else. */
  setManagementPdfKey(id: string, pdfKey: string | null): Promise<void>;
}

/** A person as the distribution email needs them. */
export interface MailContact {
  id: string;
  name: string;
  email: string | null;
  /** ACTIVE and not deleted. */
  active: boolean;
  client: boolean;
}

/** LINK: a sign-in link; PDF: the file only (an outside person); LINK_PDF: both; NONE: no email. */
export type SendVia = 'LINK' | 'PDF' | 'LINK_PDF' | 'NONE';
/** SENT: the email service accepted it. SENDING: the server stopped before it could tell. */
export type SendPersonResult = 'SENDING' | 'SENT' | 'QUEUED' | 'FAILED' | 'SKIPPED';
export type SkipReason = 'left' | 'no_email' | 'no_company' | 'same_address' | 'file_too_large' | 'blocked' | 'not_accepted';
export interface NewSendPerson {
  userId: string | null;
  name: string;
  email: string;
  role: 'TO' | 'CC';
  via: SendVia;
  result: SendPersonResult;
  reason: SkipReason | null;
}
export interface SendPersonRow extends NewSendPerson {
  id: string;
  sendId: string;
  /** When it was written, then when its outcome was known. */
  at: Date;
}

/** One sending of a consolidated report's version. */
export interface ManagementSendRow {
  id: string;
  reportId: string;
  sentById: string | null;
  auto: boolean;
  /** How many people it went to. */
  recipients: number;
  version: number;
  sentAt: Date;
}
