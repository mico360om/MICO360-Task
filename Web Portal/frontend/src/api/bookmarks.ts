import type { ApiClient } from '../lib/api-client';

/** 1.25.0 Bookmarks: a person's own bookmarks on tasks and comments, each with an optional private note. */
export const NOTE_MAX = 300;

export interface BookmarkRow {
  id: string;
  kind: 'task' | 'comment';
  note: string | null;
  createdAt: string;
  task: {
    id: string;
    key: string;
    title: string;
    dueDate: string | null;
    done: boolean;
    project: { id: string; name: string; code: string; icon: string | null };
  };
  comment?: { id: string; snippet: string; authorName: string; createdAt: string };
}

export interface BookmarkQuery {
  q?: string;
  type?: 'task' | 'comment';
  projectId?: string;
  status?: 'open' | 'done';
  sort?: 'newest' | 'due';
  cursor?: string;
}

export interface BookmarkPage {
  items: BookmarkRow[];
  nextCursor: string | null;
  /** Bookmarks in companies other than the picked one. */
  otherCompanies: number;
}

/** One task's bookmarks: the task's own (its id) and its bookmarked comments (comment id → bookmark id). */
export interface TaskBookmarkIds {
  task: string | null;
  comments: Record<string, string>;
}

export const BOOKMARKS_KEY = ['bookmarks'] as const;
export const bookmarkIdsKey = (taskId: string) => ['bookmarks', 'ids', taskId] as const;

export function bookmarksApi(client: ApiClient) {
  const one = (id: string) => `/bookmarks/${encodeURIComponent(id)}`;
  return {
    list: (q: BookmarkQuery = {}) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v) params.set(k, String(v));
      const qs = params.toString();
      return client.get<{ data: BookmarkPage }>(`/bookmarks${qs ? `?${qs}` : ''}`).then((r) => r.data);
    },
    ids: (taskId: string) => client.get<{ data: TaskBookmarkIds }>(`/bookmarks/ids?taskId=${encodeURIComponent(taskId)}`).then((r) => r.data),
    create: (body: { taskId: string; note?: string | null } | { commentId: string; note?: string | null }) =>
      client.post<{ data: BookmarkRow }>('/bookmarks', body).then((r) => r.data),
    setNote: (id: string, note: string | null) => client.patch<{ data: BookmarkRow }>(one(id), { note }).then((r) => r.data),
    remove: (id: string) => client.del(one(id)),
  };
}
