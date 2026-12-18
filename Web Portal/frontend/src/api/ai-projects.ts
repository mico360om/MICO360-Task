import type { ApiClient } from '../lib/api-client';

/**
 * AI for projects (Dec 2026): the project page's Team update, Early warnings, Workload suggestions and Plan from a
 * sentence. The server works out every fact; the AI only words the update and drafts a plan, in the background — the
 * plain version comes back at once, the AI's replaces it when its job is done.
 */

export interface AiAbilities {
  status: boolean;
  warnings: boolean;
  workload: boolean;
  plan: boolean;
  /** A chat model is set up. */
  ai: boolean;
  manage?: boolean;
}

export interface StatusReport {
  headline: string;
  progress: string;
  risks: string[];
  late: string[];
  nextSteps: string[];
}

/** 'queued': the AI is writing it; 'off': no AI model set up; 'limit': the person's AI limit is used up. */
export type AiStart = { ai: 'queued' | 'off' | 'limit'; jobId: string | null };

export interface StatusAnswer extends AiStart {
  report: StatusReport;
  text: string;
  lang: 'en' | 'ar';
  aiParts: number;
}

export interface JobAnswer {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  error: { message: string } | null;
  report?: StatusReport;
  text?: string;
  aiParts?: number;
  draft?: PlanDraft;
}

export type WarningAction =
  | { kind: 'handover'; userId: string; taskIds: string[] }
  | { kind: 'nudge'; userIds: string[]; taskIds: string[] }
  | { kind: 'meeting'; attendeeIds: string[]; title: string };

export interface EarlyWarning {
  id: string;
  code: 'SLIPPING_PERSON' | 'SLIPPING' | 'STALE' | 'NO_UPDATES' | 'OVERLOADED';
  level: 'RED' | 'AMBER';
  title: string;
  detail: string;
  personIds: string[];
  taskIds: string[];
  actions: WarningAction[];
}

export interface WarningsAnswer {
  warnings: EarlyWarning[];
  people: Record<string, string>;
  tasks: Record<string, { key: string; title: string }>;
}

export interface WorkloadSuggestion {
  taskId: string;
  key: string;
  title: string;
  version: number;
  due: string | null;
  from: { id: string; name: string };
  to: { id: string; name: string };
  reason: string;
}

export interface WorkloadAnswer {
  overloaded: { userId: string; name: string; why: string }[];
  suggestions: WorkloadSuggestion[];
  noRoom: { taskId: string; key: string; title: string; from: string }[];
  /** Speed (Dec 2026): how many tasks nobody has room for (more than `noRoom` when only the first were asked for). */
  noRoomTotal?: number;
  team: { id: string; name: string; due: number; limit: number }[];
  windowDays: number;
}

export interface WorkloadAsk {
  away?: { userId: string; until: string } | null;
  focus?: { userId: string; taskIds: string[] } | null;
  /** Speed (Dec 2026): only the first tasks nobody has room for (the card's "Show all" asks for the rest). */
  first?: number;
}

export interface PlanItem {
  ref: string;
  kind: 'milestone' | 'task';
  title: string;
  description: string | null;
  phase: string;
  start: string | null;
  due: string | null;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
}

export interface PlanDraft {
  name: string;
  start: string;
  end: string;
  workingDays: number;
  said: { start: boolean; length: boolean };
  items: PlanItem[];
}

export interface PlanAnswer extends AiStart {
  draft: PlanDraft;
  lang: 'en' | 'ar';
}

export const aiAbilitiesKey = (projectId: string) => ['ai-projects', 'abilities', projectId] as const;
export const aiWarningsKey = (projectId: string) => ['ai-projects', 'warnings', projectId] as const;
export const aiWorkloadKey = (projectId: string, ask: WorkloadAsk) => ['ai-projects', 'workload', projectId, ask] as const;

const p = (id: string) => `/projects/${encodeURIComponent(id)}/ai`;

export function aiProjectsApi(client: ApiClient) {
  return {
    abilities: (projectId: string) => client.get<{ data: AiAbilities }>(`${p(projectId)}/abilities`).then((r) => r.data),
    planAbilities: () => client.get<{ data: { plan: boolean; ai: boolean } }>('/ai-projects/abilities').then((r) => r.data),
    status: (projectId: string) => client.post<{ data: StatusAnswer }>(`${p(projectId)}/status`, {}).then((r) => r.data),
    job: (jobId: string) => client.get<{ data: JobAnswer }>(`/ai-projects/jobs/${encodeURIComponent(jobId)}`).then((r) => r.data),
    statusPdf: (projectId: string, report: StatusReport, ai: boolean) => client.postBlob(`${p(projectId)}/status.pdf`, { report, ai }),
    warnings: (projectId: string) => client.get<{ data: WarningsAnswer }>(`${p(projectId)}/warnings`).then((r) => r.data),
    nudge: (projectId: string, userIds: string[], taskIds: string[]) => client.post<{ data: { notified: number } }>(`${p(projectId)}/warnings/nudge`, { userIds, taskIds }).then((r) => r.data),
    meeting: (projectId: string, body: { title: string; date: string; time: string; minutes: number; attendeeIds: string[] }) =>
      client.post<{ data: { meetingId: string } }>(`${p(projectId)}/warnings/meeting`, body).then((r) => r.data),
    workload: (projectId: string, ask: WorkloadAsk = {}) => {
      const q = new URLSearchParams();
      if (ask.away) {
        q.set('away', ask.away.userId);
        q.set('until', ask.away.until);
      }
      if (ask.focus) {
        q.set('focus', ask.focus.userId);
        q.set('tasks', ask.focus.taskIds.join(','));
      }
      if (ask.first) q.set('first', String(ask.first));
      const s = q.toString();
      return client.get<{ data: WorkloadAnswer }>(`${p(projectId)}/workload${s ? `?${s}` : ''}`).then((r) => r.data);
    },
    applyMove: (projectId: string, s: { taskId: string; from: string; to: string; version?: number }) => client.post(`${p(projectId)}/workload/apply`, s),
    declineMove: (projectId: string, s: { taskId: string; from: string; to: string }) => client.post(`${p(projectId)}/workload/decline`, s),
    plan: (text: string, projectId?: string) => client.post<{ data: PlanAnswer }>('/ai-projects/plan', { text, ...(projectId ? { projectId } : {}) }).then((r) => r.data),
    savePlan: (body: { projectId?: string; newProject?: { name: string; code: string }; items: Omit<PlanItem, 'ref' | 'phase'>[] }) =>
      client.post<{ data: { projectId: string; created: number; failed: { title: string; message: string }[] } }>('/ai-projects/plan/save', body).then((r) => r.data),
  };
}

/** Wait for an AI job: every 2 s while the page shows it, up to `maxMs` (the provider may take a few minutes). */
export async function waitForJob(api: ReturnType<typeof aiProjectsApi>, jobId: string, opts: { signal?: AbortSignal; everyMs?: number; maxMs?: number } = {}): Promise<JobAnswer | null> {
  const every = opts.everyMs ?? 2000;
  const end = Date.now() + (opts.maxMs ?? 6 * 60_000);
  while (Date.now() < end) {
    if (opts.signal?.aborted) return null;
    const j = await api.job(jobId).catch(() => null);
    if (j && j.status !== 'QUEUED' && j.status !== 'RUNNING') return j;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}
