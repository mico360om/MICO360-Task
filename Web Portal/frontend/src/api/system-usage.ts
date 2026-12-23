import type { ApiClient } from '../lib/api-client';

/** System Usage & Storage (23 Dec 2026) — administrators only. */
export type OwnedModule = 'tasks' | 'chat' | 'meetings' | 'decisions' | 'training' | 'monthly-reports';
export type UsageModule = OwnedModule | 'other' | 'database' | 'backups' | 'application';
export type SpaceLevel = 'none' | 'ok' | 'warn' | 'full';

export interface UsageDay {
  day: string;
  filesBytes: number;
  databaseBytes: number;
  backupsBytes: number;
  applicationBytes: number;
  totalBytes: number;
}

export interface UsageOverview {
  countedAt: string;
  totals: { filesBytes: number; databaseBytes: number; backupsBytes: number; applicationBytes: number; totalBytes: number; freeBytes: number | null };
  plan: { planGb: number | null; planBytes: number | null; percent: number | null; level: SpaceLevel; leftBytes: number | null };
  history: UsageDay[];
  growthPerWeek: number | null;
  /** A company, person, module or date filter is on: the lists hold the matching files only. */
  filtered: boolean;
  shown: { bytes: number; files: number };
  modules: { module: UsageModule; bytes: number; files: number }[];
  companies: { id: string | null; name: string | null; bytes: number; files: number }[];
  users: { id: string | null; name: string | null; companyName: string | null; bytes: number; files: number }[];
  pick: { companies: { id: string; name: string }[]; people: { id: string; name: string }[] };
}

export interface UsageFilters {
  companyId?: string;
  userId?: string;
  module?: OwnedModule;
  from?: string;
  to?: string;
}

export function systemUsageApi(client: ApiClient) {
  return {
    overview: (f: UsageFilters = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
      const qs = q.toString();
      return client.get<{ data: UsageOverview }>(`/system-usage${qs ? `?${qs}` : ''}`).then((r) => r.data);
    },
    /** The hosting plan's storage in GB; null clears it. */
    setPlan: (planGb: number | null) => client.put<{ data: { planGb: number | null } }>('/system-usage/plan', { planGb }).then((r) => r.data),
  };
}
