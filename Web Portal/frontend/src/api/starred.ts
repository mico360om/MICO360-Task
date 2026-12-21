import type { ApiClient } from '../lib/api-client';

/** Starred items (21 Dec 2026): a person's own starred projects and tasks. Apart from Bookmarks. */
export type StarKind = 'project' | 'task';

export interface StarIds {
  projects: string[];
  tasks: string[];
}

interface StarredBase {
  id: string;
  starredAt: string;
  /** An archived company's: its star can be seen, not changed. */
  locked: boolean;
}
export interface StarredTask extends StarredBase {
  kind: 'task';
  key: string;
  title: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';
  dueDate: string | null;
  done: boolean;
  status: { name: string; category: string };
  assignees: { id: string; name: string; avatarUrl: string | null }[];
  project: { id: string; name: string; code: string; icon: string | null; color: string; imageUrl: string | null };
}
export interface StarredProject extends StarredBase {
  kind: 'project';
  name: string;
  code: string;
  icon: string | null;
  color: string;
  imageUrl: string | null;
  status: string;
  openTasks: number;
}
export interface StarPage {
  items: (StarredTask | StarredProject)[];
  /** How many match the search. */
  total: number;
  nextCursor: string | null;
  /** Both tabs' counts in the picked company, whatever the search. */
  counts: { projects: number; tasks: number };
  /** Starred items of this kind in companies other than the picked one. */
  otherCompanies: number;
}

export const STARRED_KEY = ['starred'] as const;
export const STAR_IDS_KEY = ['starred', 'ids'] as const;

export function starredApi(client: ApiClient) {
  const one = (kind: StarKind, id: string) => `/starred/${kind}s/${encodeURIComponent(id)}`;
  return {
    ids: () => client.get<{ data: StarIds }>('/starred/ids').then((r) => r.data),
    list: (q: { type: StarKind; q?: string; cursor?: string }) => {
      const params = new URLSearchParams({ type: q.type });
      if (q.q) params.set('q', q.q);
      if (q.cursor) params.set('cursor', q.cursor);
      return client.get<{ data: StarPage }>(`/starred?${params.toString()}`).then((r) => r.data);
    },
    set: async (kind: StarKind, id: string, on: boolean): Promise<void> => {
      if (on) await client.put(one(kind, id));
      else await client.del(one(kind, id));
    },
  };
}
