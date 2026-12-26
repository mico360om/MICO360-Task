import type { ApiClient } from '../lib/api-client';
import type { ProjectLook } from '../components/ProjectAvatar';
import type { NoteDecider } from './meetings';

/** Decisions list (27 Dec 2026): the decisions of every meeting the person can open in full, newest meeting first. */
export interface DecisionRow {
  id: string;
  body: string;
  bodyFormat: 'PLAIN' | 'RICH';
  /** Empty until someone fills it in: "Written by …" then. */
  decidedBy: NoteDecider[];
  writtenBy: { id: string; name: string };
  meeting: { id: string; title: string; startAt: string; status: string };
  project: (ProjectLook & { id: string; code: string }) | null;
}

export interface DecisionPerson {
  /** `u:<user id>`, or `g:<name>` for a guest. */
  key: string;
  name: string;
  guest: boolean;
}

export interface DecisionQuery {
  q?: string;
  /** A project's id, or 'none'. */
  projectId?: string;
  person?: string;
  /** The meeting's day (YYYY-MM-DD), both ends included. */
  from?: string;
  to?: string;
  cursor?: string;
}

export interface DecisionPage {
  items: DecisionRow[];
  nextCursor: string | null;
  /** How many match in all (with the first page only). */
  total: number | null;
}

export function decisionsApi(client: ApiClient) {
  return {
    list: (q: DecisionQuery = {}) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v) params.set(k, String(v));
      const qs = params.toString();
      return client.get<{ data: DecisionPage }>(`/decisions${qs ? `?${qs}` : ''}`).then((r) => r.data);
    },
    people: (projectId?: string) => client.get<{ data: DecisionPerson[] }>(`/decisions/people${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`).then((r) => r.data),
  };
}
