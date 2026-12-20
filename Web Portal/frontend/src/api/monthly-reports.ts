import type { ApiClient } from '../lib/api-client';
import { MONTHLY_ACCESS_KEY, fetchMonthlyAccess } from './monthly-access';

export { MONTHLY_ACCESS_KEY, fetchMonthlyAccess, type MonthlyAccess } from './monthly-access';

/**
 * Monthly Management Reporting (20 Dec 2026). Types follow the server (Web Portal/backend/src/modules/monthly-reports):
 * setup-routes.ts (administrators: templates, assignments, settings and distribution), report-routes.ts (one report)
 * and management-routes.ts (the consolidated report). Every request carries the company picked in the top bar
 * (api/client.ts); the server refuses a foreign one. Clients and guests get 404 everywhere.
 */

export const FIELD_TYPES = ['SHORT_TEXT', 'LONG_TEXT', 'NUMBER', 'MONEY', 'PERCENT', 'DATE', 'YES_NO', 'CHOICE', 'MULTI_CHOICE', 'RATING', 'FILE', 'TABLE', 'AUTO'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** The figures an automatic block shows (training and workload: departments only, admins and Training managers). */
export const AUTO_BLOCKS = ['tasks', 'milestones', 'health', 'risks', 'meetings', 'inspections', 'kpis', 'projectKpis', 'training', 'workload'] as const;
export type AutoBlock = (typeof AUTO_BLOCKS)[number];

/** The template limits (template-rules.ts LIMITS). */
export const TEMPLATE_LIMITS = { sections: 20, fieldsPerSection: 40, fields: 200, label: 200, help: 500, options: 30, option: 100, columns: 8, name: 200 } as const;

export interface TemplateColumn {
  id: string;
  label: string;
  type: 'text' | 'number';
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
  block?: AutoBlock;
}

export interface TemplateSection {
  id: string;
  title: string;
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
}

export interface TemplateVersion {
  templateId: string;
  version: number;
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
  createdById: string | null;
  createdAt: string;
}

export interface TemplateInput {
  name?: string;
  lang?: TemplateLang;
  sections?: TemplateSection[];
}

export interface TemplateUpdate extends TemplateInput {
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
  distribution: Distribution;
}

export interface SettingsInput {
  consolidationDay: number;
  autoBuild: boolean;
  autoSend: boolean;
  distribution: Distribution;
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

/** One report (the report page fills in the rest of its shape). */
export interface MonthlyReportDetail {
  report: Record<string, unknown> & { id: string; status: ReportStatus; month: string; dueOn: string; version: number };
  structure: TemplateSection[];
  answers: Record<string, unknown>;
  [key: string]: unknown;
}

export const MONTHLY_REPORT_KEYS = {
  all: ['monthly-reports'] as const,
  access: MONTHLY_ACCESS_KEY,
  templates: ['monthly-reports', 'templates'] as const,
  template: (id: string) => ['monthly-reports', 'templates', id] as const,
  versions: (id: string) => ['monthly-reports', 'templates', id, 'versions'] as const,
  assignments: ['monthly-reports', 'assignments'] as const,
  options: ['monthly-reports', 'options'] as const,
  settings: (scopeKey: string) => ['monthly-reports', 'settings', scopeKey] as const,
  list: (q: { month?: string; status?: string; scope?: string }) => ['monthly-reports', 'list', q] as const,
  report: (id: string) => ['monthly-reports', 'report', id] as const,
  history: (id: string) => ['monthly-reports', 'report', id, 'history'] as const,
  trends: (target: string, key: string) => ['monthly-reports', 'trends', target, key] as const,
  management: ['management-reports'] as const,
  managementList: (month?: string) => ['management-reports', 'list', month ?? ''] as const,
  managementReport: (id: string) => ['management-reports', 'report', id] as const,
  managementVersions: (id: string) => ['management-reports', 'report', id, 'versions'] as const,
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
    updateTemplate: (id: string, input: TemplateUpdate) => client.put<{ data: { template: ReportTemplate; applied: number } }>(tpl(id), input).then((r) => r.data),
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

    // ---------------------------------------------------------------- one report
    list: (q: { month?: string; status?: ReportStatus; scope?: 'mine' | 'review' | 'all' } = {}) => client.get<{ data: MonthlyReportListItem[] }>(`/monthly-reports${query(q)}`).then((r) => r.data),
    report: (id: string) => client.get<{ data: MonthlyReportDetail }>(rep(id)).then((r) => r.data),
    saveAnswers: (id: string, answers: Record<string, unknown>, version: number) => client.put<{ data: unknown }>(`${rep(id)}/answers`, { answers, version }).then((r) => r.data),
    lock: (id: string, takeOver = false) => client.post<{ data: unknown }>(`${rep(id)}/lock`, takeOver ? { takeOver: true } : {}).then((r) => r.data),
    submit: (id: string) => client.post<{ data: unknown }>(`${rep(id)}/submit`, {}).then((r) => r.data),
    recall: (id: string) => client.post<{ data: unknown }>(`${rep(id)}/recall`, {}).then((r) => r.data),
    startReview: (id: string) => client.post<{ data: unknown }>(`${rep(id)}/start-review`, {}).then((r) => r.data),
    returnReport: (id: string, reason: string, comments?: Array<{ fieldId: string; body: string }>) => client.post<{ data: unknown }>(`${rep(id)}/return`, { reason, ...(comments?.length ? { comments } : {}) }).then((r) => r.data),
    approve: (id: string) => client.post<{ data: unknown }>(`${rep(id)}/approve`, {}).then((r) => r.data),
    reopen: (id: string, reason: string) => client.post<{ data: unknown }>(`${rep(id)}/reopen`, { reason }).then((r) => r.data),
    comment: (id: string, body: string, fieldId?: string | null) => client.post<{ data: unknown }>(`${rep(id)}/comments`, { body, ...(fieldId ? { fieldId } : {}) }).then((r) => r.data),
    history: (id: string) => client.get<{ data: unknown[] }>(`${rep(id)}/history`).then((r) => r.data),
    trends: (target: string, key: string) => client.get<{ data: unknown }>(`/monthly-reports/trends${query({ target, key })}`).then((r) => r.data),
    uploadFile: (id: string, fieldId: string, file: File) => {
      const form = new FormData();
      form.append('fieldId', fieldId);
      form.append('file', file);
      return client.upload<{ data: unknown }>(`${rep(id)}/files`, form).then((r) => r.data);
    },
    file: (id: string, fileId: string) => client.getBlob(`${rep(id)}/files/${enc(fileId)}`),
    removeFile: (id: string, fileId: string) => client.del<void>(`${rep(id)}/files/${enc(fileId)}`),

    // ---------------------------------------------------------------- the consolidated report
    managementList: (month?: string) => client.get<{ data: unknown[] }>(`/management-reports${query({ month })}`).then((r) => r.data),
    managementReport: (id: string) => client.get<{ data: unknown }>(mgmt(id)).then((r) => r.data),
    managementVersions: (id: string) => client.get<{ data: unknown[] }>(`${mgmt(id)}/versions`).then((r) => r.data),
    build: (scopeKey: string, month: string) => client.post<{ data: unknown }>('/management-reports/build', { scopeKey, month }).then((r) => r.data),
    editSummary: (id: string, summary: Record<string, unknown>) => client.put<{ data: unknown }>(`${mgmt(id)}/summary`, { summary }).then((r) => r.data),
    regenerate: (id: string, lang: TemplateLang) => client.post<{ data: unknown }>(`${mgmt(id)}/summary/regenerate`, { lang }).then((r) => r.data),
    pdf: (id: string) => client.getBlob(`${mgmt(id)}/pdf`),
    send: (id: string) => client.post<{ data: unknown }>(`${mgmt(id)}/send`, {}).then((r) => r.data),
  };
}
