import type { ApiClient } from '../lib/api-client';
import type { TaskFieldDef, TaskFieldOption, TaskFieldType } from '../lib/task-fields';

/** Custom task fields (15 Dec 2026): one of a project's own extra task fields. */
export interface ApiTaskField extends TaskFieldDef {
  projectId: string;
  type: TaskFieldType;
  options: TaskFieldOption[] | null;
  currency: string | null;
  required: boolean;
  helpText: string | null;
  showOnCard: boolean;
  clientVisible: boolean;
  position: number;
  archived: boolean;
  archivedAt: string | null;
  /** Tasks with a value (only for those who may change the list). */
  valueCount?: number;
}

export interface ProjectTaskFields {
  fields: ApiTaskField[];
  /** The signed-in person may change the list (an admin, a Manager or one of the project's managers). */
  canManage: boolean;
}

export interface TaskFieldInput {
  name?: string;
  type?: TaskFieldType;
  options?: { id?: string; label: string }[];
  currency?: string;
  helpText?: string | null;
  required?: boolean;
  showOnCard?: boolean;
  clientVisible?: boolean;
  archived?: boolean;
}

/** At most this many project ids in one GET /task-fields (the server reads up to 300; this keeps the address short). */
export const TASK_FIELDS_PER_REQUEST = 150;

export function taskFieldsApi(client: ApiClient) {
  return {
    forProject: (projectId: string) => client.get<{ data: ProjectTaskFields }>(`/projects/${projectId}/task-fields`).then((r) => r.data),
    /**
     * Several projects' fields at once (speed check, 18 Dec 2026), by project id; a project the person can't see is left
     * out. Review fix: the server reads at most 300 ids a request, so very many go in requests of TASK_FIELDS_PER_REQUEST
     * (side by side), the answers merged.
     */
    forProjects: async (projectIds: readonly string[]) => {
      const chunks: string[][] = [];
      for (let i = 0; i < projectIds.length; i += TASK_FIELDS_PER_REQUEST) chunks.push(projectIds.slice(i, i + TASK_FIELDS_PER_REQUEST));
      const parts = await Promise.all(
        chunks.map((ids) => client.get<{ data: Record<string, ApiTaskField[]> }>(`/task-fields?projectIds=${encodeURIComponent(ids.join(','))}`).then((r) => r.data)),
      );
      return Object.assign({}, ...parts) as Record<string, ApiTaskField[]>;
    },
    create: (projectId: string, input: TaskFieldInput) => client.post<{ data: ApiTaskField }>(`/projects/${projectId}/task-fields`, input).then((r) => r.data),
    update: (projectId: string, fieldId: string, patch: TaskFieldInput) => client.put<{ data: ApiTaskField }>(`/projects/${projectId}/task-fields/${fieldId}`, patch).then((r) => r.data),
    reorder: (projectId: string, orderedIds: string[]) => client.put<{ data: ApiTaskField[] }>(`/projects/${projectId}/task-fields/order`, { orderedIds }).then((r) => r.data),
    copyFrom: (projectId: string, fromProjectId: string) =>
      client.post<{ data: { added: string[]; skipped: string[] } }>(`/projects/${projectId}/task-fields/copy`, { fromProjectId }).then((r) => r.data),
    /** An archived field only; its values go too. */
    remove: (projectId: string, fieldId: string) => client.del<{ data: { removedValues: number } }>(`/projects/${projectId}/task-fields/${fieldId}`),
    /** Fill a task's fields: only the ones sent change (null clears). */
    setForTask: (taskId: string, values: Record<string, string | null>) =>
      client.put<{ data: { fields: Record<string, string> } }>(`/tasks/${taskId}/fields`, { values }).then((r) => r.data.fields),
  };
}
