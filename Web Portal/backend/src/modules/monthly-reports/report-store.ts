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
  autoById: string | null;
}

export interface DistributionRow {
  kind: DistributionKind;
  userId: string | null;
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
  createTemplate(data: TemplateData, createdById: string | null): Promise<TemplateRow>;
  /** Saves the template at `version`, and writes that version's row (one transaction). */
  updateTemplate(id: string, data: TemplateData, version: number, createdById: string | null): Promise<TemplateRow>;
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
  /** Writes the settings and REPLACES the scope's distribution rows, in one transaction. */
  saveSettings(row: ScopeSettingsRow, distribution: DistributionRow[]): Promise<void>;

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
}
