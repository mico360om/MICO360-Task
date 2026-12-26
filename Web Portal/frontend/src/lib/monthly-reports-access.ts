import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { MONTHLY_ACCESS_KEY, fetchMonthlyAccess } from '../api/monthly-access';

/** Which of the menu's two monthly-report pages this person has. */
export interface MonthlyMenu {
  /** Monthly reports: a writer or reviewer of a report (administrators: every report). */
  reports: boolean;
  /** Management reports: on a consolidated report's distribution list, or a company's Manager (administrators: every one). */
  management: boolean;
}

export const NO_MONTHLY_MENU: MonthlyMenu = { reports: false, management: false };

/**
 * Monthly reports (20 Dec 2026): the menu's items follow the server's answer (/monthly-reports/access); until it
 * answers, or if it can't, neither is shown. Read again every few minutes (an assignment may add someone).
 */
export function useMonthlyMenu(): MonthlyMenu {
  const q = useQuery({ queryKey: MONTHLY_ACCESS_KEY, queryFn: () => fetchMonthlyAccess(apiClient), staleTime: 5 * 60_000, retry: false });
  const a = q.data;
  if (!a) return NO_MONTHLY_MENU;
  return { reports: a.admin || a.submitter || a.reviewer, management: a.admin || a.distribution || !!a.manages?.length };
}
