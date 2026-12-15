import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { taskFieldsApi, type ApiTaskField, type ProjectTaskFields } from '../api/task-fields';

/** Custom task fields: where one project's list is cached (the form, the panel, boards, tables and settings). */
export const projectTaskFieldsKey = (projectId: string | undefined) => ['task-fields', projectId] as const;

const isData = (d: unknown): d is ProjectTaskFields => !!d && typeof d === 'object' && Array.isArray((d as ProjectTaskFields).fields);

/** One project's fields (archived ones too): undefined while it loads, null when it couldn't be read (an older server). */
export function useProjectTaskFields(projectId: string | undefined, enabled = true): ProjectTaskFields | null | undefined {
  const on = Boolean(projectId) && enabled;
  const q = useQuery({ queryKey: projectTaskFieldsKey(projectId), queryFn: () => taskFieldsApi(apiClient).forProject(projectId as string), enabled: on, staleTime: 60_000, retry: false });
  if (!on || (q.data === undefined && !q.isError)) return undefined;
  return isData(q.data) ? q.data : null;
}

/** Several projects' live fields at once (lists across projects): by project id. */
export function useTaskFieldsOf(projectIds: readonly string[]): Map<string, ApiTaskField[]> {
  const ids = [...new Set(projectIds.filter(Boolean))].sort();
  const results = useQueries({
    queries: ids.map((id) => ({ queryKey: projectTaskFieldsKey(id), queryFn: () => taskFieldsApi(apiClient).forProject(id), staleTime: 60_000, retry: false })),
  });
  // The same map until a list changes (boards and tables memoise on it).
  const stamp = ids.map((id, i) => `${id}:${results[i]?.dataUpdatedAt ?? 0}`).join(',');
  return useMemo(() => {
    const out = new Map<string, ApiTaskField[]>();
    ids.forEach((id, i) => {
      const d = results[i]?.data;
      out.set(id, isData(d) ? d.fields.filter((f) => !f.archived) : []);
    });
    return out;
  }, [stamp]);
}
