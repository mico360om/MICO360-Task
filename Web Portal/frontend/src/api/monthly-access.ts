import type { ApiClient } from '../lib/api-client';

/**
 * Monthly reports (20 Dec 2026): the one call the menu needs, on its own so the main bundle (the menu) doesn't bring
 * the rest of api/monthly-reports.ts with it — that file re-exports these and has every other call.
 */

/** What the signed-in person takes part in (the menu's Monthly reports and Management reports). */
export interface MonthlyAccess {
  submitter: boolean;
  reviewer: boolean;
  /** On a consolidated report's distribution list. */
  distribution: boolean;
  /** An administrator (Manager View off). */
  admin: boolean;
  /** The active companies whose management report this person runs as their Manager (26 Dec 2026). */
  manages?: Array<{ id: string; name: string }>;
}

export const MONTHLY_ACCESS_KEY = ['monthly-reports', 'access'] as const;

export function fetchMonthlyAccess(client: ApiClient): Promise<MonthlyAccess> {
  return client.get<{ data: MonthlyAccess }>('/monthly-reports/access').then((r) => r.data);
}
