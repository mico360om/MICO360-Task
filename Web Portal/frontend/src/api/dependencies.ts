import type { ApiClient } from '../lib/api-client';

/** Speed (Dec 2026): a linked task as the server names it — its key, title and status. */
export interface LinkedTaskRef {
  id: string;
  key: string;
  title: string;
  statusName: string | null;
  statusCategory: string | null;
  done: boolean;
  archived: boolean;
}

export interface DependencyView {
  /** Task ids this task depends on (its blockers). */
  blockedBy: string[];
  /** Task ids that depend on this task (the ones it blocks). */
  blocks: string[];
  /** Speed (Dec 2026): the linked tasks the reader may open, named (key, title, status). */
  refs?: LinkedTaskRef[];
  /** The linked tasks the reader may not open: counted, never named. */
  hidden?: { blockedBy: number; blocks: number };
}

export function dependenciesApi(client: ApiClient) {
  return {
    list: (taskId: string) => client.get<{ data: DependencyView }>(`/tasks/${taskId}/dependencies`).then((r) => r.data),
    add: (taskId: string, dependsOnTaskId: string) =>
      client.post<{ data: unknown }>(`/tasks/${taskId}/dependencies`, { dependsOnTaskId }).then((r) => r.data),
    remove: (taskId: string, dependsOnTaskId: string) =>
      client.del<void>(`/tasks/${taskId}/dependencies/${dependsOnTaskId}`),
  };
}
