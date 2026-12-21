import type { ApiClient } from '../lib/api-client';
import type { DepartmentReportRow } from './departments';

export interface ProjectPerformanceRow {
  projectId: string;
  projectName: string;
  total: number;
  completed: number;
  overdue: number;
  completionPct: number;
  /** 1.23.5: how the project counts its completion (an older server sends none: by number). */
  completionBy?: 'COUNT' | 'WEIGHT';
  /** Activity count: the changes recorded in the project (an older server sends none). */
  activity?: number;
}

export interface UserWorkloadRow {
  userId: string;
  username: string;
  /** Full name, else the username (servers before 0.3.0 leave it out). */
  name?: string;
  assigned: number;
  completed: number;
  overdue: number;
  /** Activity count: the changes this person made (an older server sends none). */
  activity?: number;
}

export interface CompletionStats {
  total: number;
  completed: number;
  onTime: number;
  late: number;
  unclassified: number;
  onTimeRate: number;
}

export interface TimeSeriesPoint {
  date: string;
  created: number;
  completed: number;
  overdue: number;
  remaining: number;
  ideal: number;
}
export interface VelocityPoint {
  weekStart: string;
  completed: number;
}
export interface TimeSeriesResult {
  from: string;
  to: string;
  points: TimeSeriesPoint[];
  velocity: VelocityPoint[];
  velocityPerWeek: number;
}

/** Scope every report, chart and export to one project and/or one team member. */
export interface ReportFilters {
  projectId?: string;
  /** A team member: only tasks assigned to them. */
  userId?: string;
  /** Task archive: "Include archived" (off by default: archived tasks are left out of every report). */
  includeArchived?: boolean;
  /**
   * Reports date range (owner, 16 Dec 2026): the period, company days 'YYYY-MM-DD'. Every report and export counts the
   * work in it (a server without it, or no period: all time).
   */
  from?: string;
  to?: string;
  /** Department Management (20 Dec 2026): `a,b` or `a,none` — the chosen departments' projects and people only. */
  departmentIds?: string;
}

/** The filters as query args (every report, chart and export takes the same). */
export function filterParams(f: ReportFilters = {}): Record<string, string | undefined> {
  return { projectId: f.projectId, userId: f.userId, includeArchived: f.includeArchived ? 'true' : undefined, from: f.from, to: f.to, departmentIds: f.departmentIds || undefined };
}

export type TimeSeriesParams = ReportFilters;

/** 'export' is the full report: every section in one workbook / PDF. */
export type ReportKind = 'export' | 'status' | 'projects' | 'workload' | 'timeseries' | 'departments';
export type ReportFormat = 'csv' | 'xlsx' | 'pdf';

function queryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export function reportsApi(client: ApiClient) {
  return {
    /** Department Management: one row per department I may report on, for the same filters and period. */
    departments: (f: ReportFilters = {}) =>
      client.get<{ data: DepartmentReportRow[] }>(`/reports/departments${queryString(filterParams(f))}`).then((r) => r.data),
    projectPerformance: (f: ReportFilters = {}) =>
      client.get<{ data: ProjectPerformanceRow[] }>(`/reports/projects${queryString(filterParams(f))}`).then((r) => r.data),
    status: (f: ReportFilters = {}) =>
      client.get<{ data: Record<string, number> }>(`/reports/status${queryString(filterParams(f))}`).then((r) => r.data),
    workload: (f: ReportFilters = {}) =>
      client.get<{ data: UserWorkloadRow[] }>(`/reports/workload${queryString(filterParams(f))}`).then((r) => r.data),
    completion: (f: ReportFilters = {}) =>
      client.get<{ data: CompletionStats }>(`/reports/completion${queryString(filterParams(f))}`).then((r) => r.data),
    /** Activity count (21 Dec 2026): how many changes the Activity page has for these filters and period. */
    activity: (f: ReportFilters = {}) =>
      client.get<{ data: { total: number } }>(`/reports/activity${queryString(filterParams(f))}`).then((r) => r.data),
    /** Daily time series: completion, overdue trend, burndown + weekly velocity over a date range. */
    timeSeries: (params: TimeSeriesParams = {}) =>
      client
        .get<{ data: TimeSeriesResult }>(
          `/reports/timeseries${queryString(filterParams(params))}`,
        )
        .then((r) => r.data),
    /** Download a report in the given format; `params` (the filters and the period) become query args. */
    exportFile: (kind: ReportKind, format: ReportFormat, params: Record<string, string | undefined> = {}) =>
      client.getBlob(`/reports/${kind}.${format}${queryString(params)}`),
  };
}
