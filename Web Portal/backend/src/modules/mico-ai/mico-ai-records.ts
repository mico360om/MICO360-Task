import { z } from 'zod';
import { matchesNormalized, normalizeForSearch } from '../search/text-normalize';
import { matchProject } from './mico-ai-resolve';
import type { ToolInfo } from './mico-ai-loop';
import type { MicoAiDataPort, Viewer } from './mico-ai-data';
import { MAX_RESULT_ROWS, type ResultRow, type ToolResult } from './mico-ai-types';

/**
 * MICO AI's lookups of monthly reports and departments (owner, 21 Dec 2026: "update the MICO AI also with the latest
 * modification"). Each reads through the feature's own service as the person asking, so a report is found only by its
 * writers, reviewers and administrators, and a department only shows what its page shows them. Read-only, and never
 * reused from an earlier question (a status or someone's part may have changed): the model asks again.
 */
export const RECORD_TOOL_NAMES = ['monthly_reports', 'departments'] as const;
export type RecordToolName = (typeof RECORD_TOOL_NAMES)[number];
export const isRecordTool = (name: string): name is RecordToolName => (RECORD_TOOL_NAMES as readonly string[]).includes(name);

export interface AiReportRec {
  id: string;
  kind: 'PROJECT' | 'DEPARTMENT';
  name: string;
  month: string;
  status: 'PENDING' | 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'RETURNED' | 'APPROVED';
  dueOn: string;
  overdue: boolean;
  role: { submitter: boolean; reviewer: boolean };
}

export interface AiDepartmentRec {
  id: string;
  name: string;
  code: string | null;
  scope: 'shared' | 'company';
  companyName: string | null;
  heads: Array<{ name: string }>;
  people: number;
  projects: number;
}

export interface MicoAiRecordsPort {
  /** The monthly reports this person may see (report-service.ts list). */
  monthlyReports(viewer: Viewer, q: { month?: string; scope?: 'mine' | 'review' | 'all'; projectId?: string }): Promise<AiReportRec[]>;
  /** The active departments this person sees (department-service.ts list). */
  departments(viewer: Viewer): Promise<AiDepartmentRec[]>;
}

const words = z.string().trim().min(1).max(120);
const lower = <T extends [string, ...string[]]>(values: T) => z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '_') : v), z.enum(values));
const SCHEMAS: Record<RecordToolName, z.ZodType> = {
  monthly_reports: z.object({
    project: words.optional(),
    department: words.optional(),
    month: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be a month (YYYY-MM)').optional(),
    show: lower(['to_fill', 'to_review', 'overdue', 'approved', 'all']).optional(),
  }),
  departments: z.object({ name: words.optional() }),
};

const CATALOGUE: Record<RecordToolName, Omit<ToolInfo, 'name'>> = {
  monthly_reports: {
    purpose: 'Monthly reports the user writes, reviews or manages: status, due day.',
    args: '{"project"?, "department"?, "month"?: "YYYY-MM", "show"?: "to_fill"|"to_review"|"overdue"|"approved"}',
    step: () => 'Checking monthly reports…',
  },
  departments: { purpose: 'Departments: Heads, how many people and projects.', args: '{"name"?}', step: () => 'Checking departments…' },
};

export const REPORT_STATUS_WORDS: Record<AiReportRec['status'], string> = { PENDING: 'Pending', DRAFT: 'Draft', SUBMITTED: 'Submitted', UNDER_REVIEW: 'Under review', RETURNED: 'Returned', APPROVED: 'Approved' };
const OWED = new Set<AiReportRec['status']>(['PENDING', 'DRAFT', 'RETURNED']);
const WAITING = new Set<AiReportRec['status']>(['SUBMITTED', 'UNDER_REVIEW']);
const TITLES = { to_fill: 'Monthly reports to fill in', to_review: 'Monthly reports to review', overdue: 'Overdue monthly reports', approved: 'Approved monthly reports', all: 'Monthly reports' } as const;

export function createRecordTools({ data, records }: { data: MicoAiDataPort; records: MicoAiRecordsPort }) {
  const catalogue: ToolInfo[] = RECORD_TOOL_NAMES.map((name) => ({ name, ...CATALOGUE[name] }));
  type Out = Omit<ToolResult, 'id'>;
  const failed = (tool: string, args: Record<string, unknown>, error: string): Out => ({ tool, args, title: tool, columns: [], rows: [], total: 0, truncated: false, error });

  async function monthlyReports(viewer: Viewer, a: { project?: string; department?: string; month?: string; show?: keyof typeof TITLES }): Promise<Out> {
    let projectId: string | undefined;
    if (a.project) {
      const ids = await data.accessibleProjectIds(viewer);
      const m = matchProject((await data.projects(ids)).filter((p) => ids === null || ids.includes(p.id)), a.project);
      if ('several' in m) return failed('monthly_reports', a, `Several projects match “${a.project}”: ${m.several.slice(0, 6).map((p) => `${p.name} (${p.code})`).join(', ')}. Ask which one.`);
      if (!('found' in m)) return failed('monthly_reports', a, `No project you can see matches “${a.project}”.`);
      projectId = m.found.id;
    }
    const show = a.show ?? 'all';
    const department = normalizeForSearch(a.department);
    const found = (await records.monthlyReports(viewer, { ...(a.month ? { month: a.month } : {}), ...(projectId ? { projectId } : {}), scope: show === 'to_fill' ? 'mine' : show === 'to_review' ? 'review' : 'all' })).filter(
      (r) =>
        (!department || (r.kind === 'DEPARTMENT' && matchesNormalized(department, r.name))) &&
        (show !== 'to_fill' || OWED.has(r.status)) &&
        (show !== 'to_review' || WAITING.has(r.status)) &&
        (show !== 'overdue' || r.overdue) &&
        (show !== 'approved' || r.status === 'APPROVED'),
    );
    const rows = found.slice(0, MAX_RESULT_ROWS).map(
      (r): ResultRow => ({
        ref: { type: 'page', id: r.id, label: `${r.name} · ${r.month}`, url: `/monthly-reports/${encodeURIComponent(r.id)}` },
        values: {
          name: r.name,
          kind: r.kind === 'PROJECT' ? 'Project' : 'Department',
          month: r.month,
          status: REPORT_STATUS_WORDS[r.status],
          due: r.dueOn,
          overdue: r.overdue ? 'Yes' : 'No',
          yourPart: [r.role.submitter ? 'Writes it' : '', r.role.reviewer ? 'Reviews it' : ''].filter(Boolean).join(', ') || 'Administrator',
        },
      }),
    );
    return {
      tool: 'monthly_reports',
      args: a,
      title: TITLES[show],
      columns: [
        { key: 'name', label: 'Report' },
        { key: 'kind', label: 'For' },
        { key: 'month', label: 'Month' },
        { key: 'status', label: 'Status' },
        { key: 'due', label: 'Due', kind: 'date' },
        { key: 'overdue', label: 'Overdue' },
        { key: 'yourPart', label: 'Your part' },
      ],
      rows,
      total: found.length,
      truncated: found.length > rows.length,
      ...(found.length ? {} : { details: { note: 'Only reports this user writes, reviews or administers are listed. Never say that no others exist.' } }),
    };
  }

  async function departments(viewer: Viewer, a: { name?: string }): Promise<Out> {
    const q = normalizeForSearch(a.name);
    const found = (await records.departments(viewer)).filter((d) => !q || matchesNormalized(q, d.name, d.code ?? ''));
    const rows = found.slice(0, MAX_RESULT_ROWS).map(
      (d): ResultRow => ({
        ref: { type: 'page', id: d.id, label: d.name, url: `/departments/${encodeURIComponent(d.id)}` },
        values: { name: d.name, company: d.scope === 'shared' ? 'Shared by all companies' : (d.companyName ?? ''), heads: d.heads.map((h) => h.name).join(', '), people: d.people, projects: d.projects },
      }),
    );
    return {
      tool: 'departments',
      args: a,
      title: 'Departments',
      columns: [
        { key: 'name', label: 'Department' },
        { key: 'company', label: 'Company' },
        { key: 'heads', label: 'Heads' },
        { key: 'people', label: 'People you can see', kind: 'number' },
        { key: 'projects', label: 'Projects you can see', kind: 'number' },
      ],
      rows,
      total: found.length,
      truncated: found.length > rows.length,
    };
  }

  async function run(viewer: Viewer, name: RecordToolName, raw: Record<string, unknown>): Promise<Out> {
    const parsed = SCHEMAS[name].safeParse(raw);
    if (!parsed.success) return failed(name, raw, `Check the arguments: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'args'} ${i.message}`.trim()).join('; ')}.`);
    return name === 'departments' ? departments(viewer, parsed.data as { name?: string }) : monthlyReports(viewer, parsed.data as Parameters<typeof monthlyReports>[1]);
  }

  return { catalogue, run };
}
