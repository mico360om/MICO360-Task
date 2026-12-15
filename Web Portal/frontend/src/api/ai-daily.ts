import type { ApiClient } from '../lib/api-client';

/** AI for the working day (Dec 2026): Morning brief, Inbox to tasks, Smart reply, Catch me up. */

export interface AiDailyStatus {
  morningBrief: boolean;
  inboxToTasks: boolean;
  smartReply: boolean;
  catchUp: boolean;
  photos: boolean;
  aiReady: boolean;
}

export interface BriefTask {
  id: string;
  key: string;
  title: string;
  project: string | null;
  due: string | null;
  late?: number | null;
}

export interface BriefFacts {
  day: string;
  overdue: BriefTask[];
  dueToday: BriefTask[];
  blocked: BriefTask[];
  meetings: { id: string; title: string; time: string; location: string | null; prep?: string | null }[];
  changes: { total: number; items: { taskId: string | null; key: string | null; title: string | null; who: string; what: string; at: string }[] };
  since: string;
}

export type BriefState = 'ready' | 'working' | 'off' | 'empty' | 'failed' | 'none';

export interface BriefAnswer {
  facts: BriefFacts;
  sentence: string | null;
  state: BriefState;
  madeAt: string | null;
  note: string | null;
  canRefresh: boolean;
}

export interface InboxProject {
  id: string;
  code: string;
  number: string | null;
  name: string;
}

export interface ProposedTask {
  title: string;
  description: string | null;
  projectId: string | null;
  assigneeIds: string[];
  dueDate: string | null;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | null;
  fields: Record<string, string>;
  warnings: string[];
}

export interface InboxProposal {
  source: 'ai' | 'plain';
  text: string;
  note: string | null;
  tasks: ProposedTask[];
  projects: InboxProject[];
  people: { id: string; name: string; projectIds: string[] }[];
  fields: { id: string; name: string; type: string; options: string[] }[];
}

export interface InboxRow {
  title: string;
  description?: string | null;
  projectId: string;
  assigneeIds: string[];
  dueDate?: string | null;
  priority?: ProposedTask['priority'];
  fields?: Record<string, string>;
}

export interface InboxCreated {
  created: { id: string; key: string; title: string; projectId: string }[];
  failed: { index: number; title: string; message: string }[];
}

export interface CatchUp {
  where: string;
  next: string[];
  risks: string[];
  source: 'ai' | 'facts';
  note: string | null;
}

export const AI_DAILY_STATUS_KEY = ['ai-daily-status'] as const;
export const BRIEF_KEY = ['dashboard-your-day'] as const;

export function aiDailyApi(client: ApiClient) {
  return {
    status: () => client.get<{ data: AiDailyStatus }>('/ai/daily/status').then((r) => r.data),
    brief: (refresh = false) => client.get<{ data: BriefAnswer }>(`/ai/brief${refresh ? '?refresh=1' : ''}`).then((r) => r.data),
    briefSentence: () => client.get<{ data: Pick<BriefAnswer, 'sentence' | 'state' | 'madeAt' | 'note'> }>('/ai/brief/sentence').then((r) => r.data),
    proposeText: (text: string, projectId: string | null) => client.post<{ data: InboxProposal }>('/ai/inbox/propose', { text, projectId }).then((r) => r.data),
    proposePhoto: (photo: File, text: string, projectId: string | null) => {
      const form = new FormData();
      if (text.trim()) form.append('text', text);
      if (projectId) form.append('projectId', projectId);
      form.append('photo', photo, photo.name || 'photo.jpg');
      return client.upload<{ data: InboxProposal }>('/ai/inbox/propose', form).then((r) => r.data);
    },
    create: (source: 'text' | 'photo', tasks: InboxRow[]) => client.post<{ data: InboxCreated }>('/ai/inbox/create', { source, tasks }).then((r) => r.data),
    catchUp: (taskId: string) => client.post<{ data: CatchUp }>(`/tasks/${encodeURIComponent(taskId)}/ai/catch-up`, {}).then((r) => r.data),
    reply: (taskId: string, commentId: string) =>
      client.post<{ data: { text: string | null; source: 'ai' | 'none'; note: string | null } }>(`/tasks/${encodeURIComponent(taskId)}/ai/reply`, { commentId }).then((r) => r.data),
  };
}
