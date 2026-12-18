import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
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

/** Several projects' lists, cached together under the task-fields prefix (a project's change refreshes every list). */
export const manyTaskFieldsKey = (ids: readonly string[]) => ['task-fields', 'of', ids.join(',')] as const;

/**
 * Several projects' live fields at once (lists across projects): by project id. Speed check (18 Dec 2026, item 7):
 * one request for them all (My Tasks made one per project — 40 for an administrator); one project reads its own
 * list, shared with its form and its settings.
 */
export function useTaskFieldsOf(projectIds: readonly string[]): Map<string, ApiTaskField[]> {
  const ids = [...new Set(projectIds.filter(Boolean))].sort();
  const single = ids.length === 1 ? ids[0] : undefined;
  const one = useQuery({ queryKey: projectTaskFieldsKey(single), queryFn: () => taskFieldsApi(apiClient).forProject(single as string), enabled: !!single, staleTime: 60_000, retry: false });
  const many = useQuery({ queryKey: manyTaskFieldsKey(ids), queryFn: () => taskFieldsApi(apiClient).forProjects(ids), enabled: ids.length > 1, staleTime: 60_000, retry: false });
  // The same map until a list changes (boards and tables memoise on it).
  const stamp = `${ids.join(',')}|${one.dataUpdatedAt}|${many.dataUpdatedAt}`;
  return useMemo(() => {
    const out = new Map<string, ApiTaskField[]>();
    const byProject = many.data && typeof many.data === 'object' ? (many.data as Record<string, unknown>) : {};
    for (const id of ids) {
      const list = single ? (isData(one.data) ? one.data.fields : []) : Array.isArray(byProject[id]) ? (byProject[id] as ApiTaskField[]) : [];
      out.set(id, list.filter((f) => !f.archived));
    }
    return out;
  }, [stamp]);
}
