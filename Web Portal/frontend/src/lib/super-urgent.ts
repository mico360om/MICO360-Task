import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { ApiProject } from '../api/projects';
import { useAuthStore } from '../stores/auth-store';

/**
 * SMS alerts (owner, 11 Dec 2026): only administrators, company Managers (their companies) and the project's managers set
 * or remove Super Urgent. The server decides (403 in these words); the pickers grey the choice out to match.
 */
export const SUPER_URGENT_WORDS = {
  set: 'Only managers can set Super Urgent',
  remove: 'Only managers can remove Super Urgent',
} as const;

/** Whether the signed-in person may set Super Urgent on a project's tasks: administrators, or "may change the project". */
export function maySetSuperUrgent(admin: boolean, project: { canManage?: boolean } | null | undefined): boolean {
  return admin || project?.canManage === true;
}

/**
 * The rule above for any project, read from the projects list already in the cache (every page with a task on it loads
 * it, and re-renders when it changes). Before the list is loaded nothing is greyed out — the server still refuses.
 * No QueryClientProvider (some tests): nothing greyed out either.
 */
export function useMaySetSuperUrgent(): (projectId: string | null | undefined) => boolean {
  const admin = useAuthStore((s) => s.isAdmin());
  const client = useContext(QueryClientContext);
  const projects = client?.getQueryData<ApiProject[]>(['projects']);
  return (projectId) => {
    if (admin) return true;
    if (!Array.isArray(projects)) return true;
    return maySetSuperUrgent(false, projects.find((p) => p.id === projectId));
  };
}
