import type { ApiClient } from '../lib/api-client';

export interface ApiAuditLog {
  id: string;
  /** Who did it (null for system actions). */
  userId: string | null;
  /** Their name as the server knows it — also for a deleted account or a client, who are not in the directory (an older server sends none). */
  userName?: string | null;
  action: string;
  module: string;
  entityId: string | null;
  /** Snapshot before / after the change (shape depends on the action). */
  oldValue?: unknown;
  newValue?: unknown;
  ip?: string | null;
  createdAt: string;
  /** 1.22.3: the task it is about — its current number and title (null for anything else; an older server sends none). */
  task?: { key: string; title: string } | null;
  /** Go-live: the person, project or meeting it is about, by name (null otherwise; an older server sends none). */
  entity?: { kind: 'user' | 'project' | 'meeting'; name: string } | null;
  /** Sign in as (12 Dec 2026): the administrator who did it while signed in as `userName` (null: the person). */
  actedById?: string | null;
  actedByName?: string | null;
}

export interface AuditQuery {
  /** Cursor: only entries created before this ISO instant (the oldest one already loaded). */
  before?: string;
  limit?: number;
  module?: string;
  userId?: string;
  /** Inclusive 'YYYY-MM-DD' day range (company time). */
  from?: string;
  to?: string;
}

export function auditApi(client: ApiClient) {
  return {
    /** Newest-first page of audit entries, optionally filtered and paged with `before`. */
    list: (q: AuditQuery = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') qs.set(k, String(v));
      const s = qs.toString();
      return client.get<{ data: ApiAuditLog[] }>(`/audit-logs${s ? `?${s}` : ''}`).then((r) => r.data);
    },
    /** Every module the whole log holds, A–Z (a page of entries holds only some of them). */
    modules: () => client.get<{ data: string[] }>('/audit-logs/modules').then((r) => r.data),
  };
}
