import type { ApiClient } from '../lib/api-client';
import type { ApiTask } from './tasks';

/** One task as the snapshot carries it: its list row and what its panel shows (last 20 comments, checklist, files). */
export interface SnapshotTask {
  row: ApiTask;
  comments: unknown[];
  checklist: unknown;
  attachments: unknown[];
  /** As GET /tasks/:id/assignees answers (the panel's Assigned); absent from an older server. */
  assignees?: unknown[];
}

export interface SnapshotMeetingDetails {
  meeting: { id: string } & Record<string, unknown>;
  notes: unknown[];
  actionItems: unknown[];
  agenda: unknown[];
  /** GET /meetings/:id/attendees: its rows and the people it names; absent from an older server. */
  attendees?: unknown[];
  people?: unknown[];
}

/** One page of GET /offline/snapshot (backend modules/offline/snapshot-service.ts). */
export interface SnapshotPage {
  tasks: SnapshotTask[];
  /** Page 1 only (empty on later pages): the Projects list, always complete. */
  projects: Array<{ id: string } & Record<string, unknown>>;
  /** Page 1 only: the meetings list (90 days back and upcoming), always complete; details for the changed ones. */
  meetings: { all: Array<{ id: string; organizerId?: string } & Record<string, unknown>>; mine: Array<{ id: string } & Record<string, unknown>>; details: Record<string, SnapshotMeetingDetails> };
  calendar: unknown;
  people: unknown[];
  companies: unknown[];
  categories: unknown[];
  /** Page 1 only: every project's columns, [{ projectId, columns }] (absent from an older server). */
  columns?: Array<{ projectId: string; columns: unknown[] }>;
  tags: unknown[];
  removed: { tasks: string[]; projects: string[]; meetings: string[] };
  /** True: replace the device copy with this answer (all its pages); false: apply the changes. */
  full: boolean;
  restarted?: boolean;
  /** The projects the person's task lists show (null: all). */
  listProjectIds: string[] | null;
  cursor: string;
  nextPage: string | null;
  syncToken: string;
  serverTime: string;
}

export function offlineApi(client: ApiClient) {
  return {
    /** The installed app's copy of everything the person can see; `since` = the last sync's cursor, `page` = the next page. */
    snapshot: (since?: string, page?: string) => {
      const qs = new URLSearchParams();
      if (since) qs.set('since', since);
      if (page) qs.set('page', page);
      const suffix = qs.toString();
      return client.get<{ data: SnapshotPage }>(suffix ? `/offline/snapshot?${suffix}` : '/offline/snapshot').then((r) => r.data);
    },
  };
}
