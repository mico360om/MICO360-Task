import type { ApiClient } from '../lib/api-client';

/** AI for meetings (16 Dec 2026): action items from notes, the prep brief, smart scheduling. Mirrors the backend. */

export interface MeetingAiFeatures {
  actionItems: boolean;
  prepBrief: boolean;
  smartScheduling: boolean;
  aiReady: boolean;
}

export interface ActionSuggestion {
  key: string;
  text: string;
  ownerId: string | null;
  ownerName: string | null;
  /** YYYY-MM-DD */
  due: string | null;
  noteId: string | null;
  source: 'rules' | 'ai';
}

export interface AiJobView {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  error: string | null;
  finishedAt: string | null;
}

export interface ActionSuggestionsReply {
  rules: ActionSuggestion[];
  ai: { job: AiJobView | null; items: ActionSuggestion[] };
  people: Array<{ id: string; name: string }>;
  canMakeTasks: boolean;
}

export interface CreatedFromSuggestion {
  actionItem: { id: string };
  task: { id: string; key: string } | null;
  taskError?: string;
}

export interface PrepBrief {
  meetingId: string;
  title: string;
  startAt: string;
  locale: 'en' | 'ar';
  text: string;
  summary: string | null;
  empty: boolean;
  facts: {
    meeting: { id: string; title: string; startAt: string; day: string };
    previous: { id: string; title: string; day: string } | null;
    openActions: Array<{ id: string; text: string; owner: string | null; due: string | null; overdue: boolean }>;
    moreActions: number;
    decisions: string[];
    project: { id: string; name: string } | null;
    overdueTasks: Array<{ id: string; key: string; title: string; due: string; owners: string[] }>;
    moreTasks: number;
  };
  ai: AiJobView | null;
}

export interface ScheduleOption {
  startAt: string;
  endAt: string;
  room: { id: string; label: string; capacity: number | null; equipment: string[]; needsApproval: boolean } | null;
}

export interface ScheduleResult {
  parsedBy: 'ai' | 'rules';
  minutes: number;
  people: Array<{ id: string; name: string }>;
  unmatched: string[];
  roomsOn: boolean;
  roomWanted: boolean;
  options: ScheduleOption[];
  note: string | null;
}

export interface ScheduleInput {
  text: string;
  peopleIds: string[];
  minutes?: number;
  projectId?: string;
  companyId?: string;
  excludeMeetingId?: string;
}

export function aiMeetingsApi(client: ApiClient) {
  return {
    features: () => client.get<{ data: MeetingAiFeatures }>('/meetings/ai-features').then((r) => r.data),
    suggestions: (meetingId: string) => client.get<{ data: ActionSuggestionsReply }>(`/meetings/${meetingId}/action-suggestions`).then((r) => r.data),
    askAi: (meetingId: string) => client.post<{ data: AiJobView }>(`/meetings/${meetingId}/action-suggestions/ai`, {}).then((r) => r.data),
    aiSuggestions: (meetingId: string) => client.get<{ data: ActionSuggestionsReply['ai'] }>(`/meetings/${meetingId}/action-suggestions/ai`).then((r) => r.data),
    create: (meetingId: string, body: { text: string; ownerId: string | null; due: string | null; noteId: string | null; makeTask: boolean }) =>
      client.post<{ data: CreatedFromSuggestion }>(`/meetings/${meetingId}/action-suggestions/create`, body).then((r) => r.data),
    prepBrief: (meetingId: string) => client.get<{ data: PrepBrief }>(`/meetings/${meetingId}/prep-brief`).then((r) => r.data),
    summarizeBrief: (meetingId: string) => client.post<{ data: AiJobView | { status: 'DONE' } }>(`/meetings/${meetingId}/prep-brief/ai`, {}).then((r) => r.data),
    scheduleSuggest: (body: ScheduleInput) => client.post<{ data: ScheduleResult }>('/meetings/schedule-suggest', body).then((r) => r.data),
  };
}

/** Is a job still going (poll while it is)? */
export const jobRunning = (job: AiJobView | null | undefined) => job?.status === 'QUEUED' || job?.status === 'RUNNING';
