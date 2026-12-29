import type { ApiClient } from '../lib/api-client';

/**
 * Excel/CSV import (3 Dec 2026): tasks into a project (anyone who belongs to it), users, a company's
 * guest contacts and projects (administrators). Upload → match columns → preview → import; Undo for 24 hours.
 */
export type ImportKind = 'tasks' | 'users' | 'guests' | 'projects';

export interface ImportField {
  key: string;
  label: string;
  required: boolean;
  hint: string;
}

export interface ImportRow {
  rowNumber: number;
  cells: string[];
}

/** POST /imports/read: the file's header row and rows, the suggested matches and the kind's fields. */
export interface ReadFile {
  fileName: string;
  headers: string[];
  rows: ImportRow[];
  matches: Array<string | null>;
  fields: ImportField[];
  /** Tasks: columns of a project's own exported list that an import leaves out (older servers leave it out). */
  listOnly?: boolean[];
}

/** filled (Department Management): a person already here whose empty details were filled in (fill-in mode). */
export type RowStatus = 'ready' | 'added' | 'filled' | 'skipped' | 'problem';

export interface RowResult {
  rowNumber: number;
  status: RowStatus;
  label: string;
  reason?: string;
  problems?: string[];
  /** Something to know about a row that is imported all the same. */
  warnings?: string[];
  /** Tasks: the board column it goes to. */
  columnId?: string;
}

export interface BoardColumnRef {
  id: string;
  name: string;
}

export interface ImportTarget {
  type: 'project' | 'company';
  id: string;
  name: string;
}

export interface ImportPreview {
  /** fill: of the ready rows, people already here whose empty details will be filled in (fill-in mode). */
  counts: { ready: number; skipped: number; problems: number; fill?: number };
  rows: RowResult[];
  target: ImportTarget | null;
  /** Tasks: the project's board columns, in order. */
  columns?: BoardColumnRef[];
  welcome?: { available: boolean };
}

export interface UndoResult {
  at: string;
  removed: number;
  kept: Array<{ label: string; reason: string }>;
}

export interface ImportBatch {
  id: string;
  kind: ImportKind;
  fileName: string;
  createdAt: string;
  added: number;
  skipped: number;
  problems: number;
  target: ImportTarget | null;
  undoUntil: string;
  canUndo: boolean;
  undone: UndoResult | null;
}

export interface ImportOutcome {
  batch: ImportBatch;
  counts: { added: number; skipped: number; problems: number; filled?: number };
  rows: RowResult[];
  columns?: BoardColumnRef[];
  welcome?: { sending: number };
}

export interface ImportRequest {
  kind: ImportKind;
  projectId?: string;
  companyId?: string;
  fileName: string;
  headers: string[];
  matches: Array<string | null>;
  rows: ImportRow[];
  sendWelcome?: boolean;
  /** People: "Fill in missing details for people already here" (only empty details; nothing is overwritten). */
  fillMissing?: boolean;
}

export const IMPORT_BATCHES_KEY = ['imports', 'batches'] as const;

export function importsApi(client: ApiClient) {
  const path = (r: Pick<ImportRequest, 'kind' | 'projectId'>) =>
    r.kind === 'tasks' ? `/projects/${encodeURIComponent(r.projectId ?? '')}/imports/tasks` : `/imports/${r.kind}`;
  const body = (r: ImportRequest) => ({
    fileName: r.fileName,
    headers: r.headers,
    matches: r.matches,
    rows: r.rows,
    ...(r.kind === 'users' && r.sendWelcome !== undefined ? { sendWelcome: r.sendWelcome } : {}),
    ...(r.kind === 'users' && r.fillMissing ? { fillMissing: true } : {}),
    ...(r.kind === 'guests' && r.companyId ? { companyId: r.companyId } : {}),
  });
  return {
    template: (kind: ImportKind, format: 'xlsx' | 'csv') => client.getBlob(`/imports/templates/${kind}?format=${format}`),
    /** Board Excel (30 Dec 2026): the project's own template, and its tasks (all, or the ticked ones). */
    projectTemplate: (projectId: string) => client.getBlob(`/projects/${encodeURIComponent(projectId)}/imports/tasks/template.xlsx`),
    exportTasks: (projectId: string, taskIds?: string[]) => client.postBlob(`/projects/${encodeURIComponent(projectId)}/tasks/export.xlsx`, taskIds ? { taskIds } : {}),
    read: (kind: ImportKind, file: File) => {
      const form = new FormData();
      form.append('file', file);
      return client.upload<{ data: ReadFile }>(`/imports/read?kind=${kind}`, form).then((r) => r.data);
    },
    preview: (r: ImportRequest) => client.post<{ data: ImportPreview }>(`${path(r)}/preview`, body(r)).then((x) => x.data),
    run: (r: ImportRequest) => client.post<{ data: ImportOutcome }>(path(r), body(r)).then((x) => x.data),
    problems: (kind: ImportKind, headers: string[], rows: Array<ImportRow & { problems: string[] }>) => client.postBlob('/imports/problems', { kind, headers, rows }),
    batches: () => client.get<{ data: ImportBatch[] }>('/imports/batches').then((r) => r.data),
    undo: (id: string) => client.post<{ data: UndoResult }>(`/imports/batches/${encodeURIComponent(id)}/undo`, {}).then((r) => r.data),
  };
}
