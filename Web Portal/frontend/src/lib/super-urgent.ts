import { useCallback, useContext, useSyncExternalStore } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { ApiProject } from '../api/projects';
import { useAuthStore } from '../stores/auth-store';
import { t } from './i18n';

/**
 * SMS alerts (owner, 11 Dec 2026): only administrators, company Managers (their companies) and the project's managers set
 * or remove Super Urgent. The server decides (403 in these words); the pickers grey the choice out to match.
 */
export const SUPER_URGENT_WORDS = {
  get set() {
    return t('Only managers can set Super Urgent');
  },
  get remove() {
    return t('Only managers can remove Super Urgent');
  },
} as const;

/** Whether the signed-in person may set Super Urgent on a project's tasks: administrators, or "may change the project". */
export function maySetSuperUrgent(admin: boolean, project: { canManage?: boolean } | null | undefined): boolean {
  return admin || project?.canManage === true;
}

const PROJECTS_KEY = ['projects'] as const;
const PROJECTS_HASH = JSON.stringify(PROJECTS_KEY);
const noSubscribe = () => () => {};
const nothing = () => undefined;

/**
 * The rule above for any project, from the projects list in the cache — subscribed, so the choice follows the list as
 * it loads or changes (every page with a task on it loads it). Before the list is loaded nothing is greyed out — the
 * server still refuses. No QueryClientProvider (some tests): nothing greyed out either.
 */
export function useMaySetSuperUrgent(): (projectId: string | null | undefined) => boolean {
  const admin = useAuthStore((s) => s.isAdmin());
  const client = useContext(QueryClientContext);
  // Only the projects list's own changes wake it (not every query's).
  const subscribe = useCallback(
    (onChange: () => void) =>
      client
        ? client.getQueryCache().subscribe((e) => {
            if (e.query.queryHash === PROJECTS_HASH && (e.type === 'updated' || e.type === 'removed' || e.type === 'added')) onChange();
          })
        : noSubscribe(),
    [client],
  );
  const snapshot = useCallback(() => client?.getQueryData<ApiProject[]>(PROJECTS_KEY), [client]);
  const projects = useSyncExternalStore(subscribe, client ? snapshot : nothing);
  return useCallback(
    (projectId) => {
      if (admin) return true;
      if (!Array.isArray(projects)) return true;
      return maySetSuperUrgent(false, projects.find((p) => p.id === projectId));
    },
    [admin, projects],
  );
}
