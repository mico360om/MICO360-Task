import type { ApiClient } from '../lib/api-client';

/** Better AI (24 Dec 2026): ratings of AI answers (anyone, their own) and AI Management's usage, feedback and quality check. */
export const FEEDBACK_FEATURES = ['MICO AI', 'catch me up', 'Team update'] as const;
export type FeedbackFeature = (typeof FEEDBACK_FEATURES)[number];
export type FeedbackReason = 'WRONG' | 'MISSING' | 'UNCLEAR' | 'LANGUAGE' | 'OTHER';

export interface Rating {
  subjectId: string;
  helpful: boolean;
  reason: FeedbackReason | null;
  note: string | null;
  shared: boolean;
}
export interface RateInput {
  feature: FeedbackFeature;
  subjectId: string;
  /** Null takes the rating back. */
  helpful: boolean | null;
  reason?: FeedbackReason | null;
  note?: string | null;
  share?: boolean;
  answer?: string | null;
}

export interface UsageRow {
  feature: string;
  model: string;
  calls: number;
  failures: number;
  slow: number;
  averageMs: number;
}
export interface AiUsage {
  from: string;
  to: string;
  rows: UsageRow[];
}
export interface FeedbackRow {
  id: string;
  feature: string;
  helpful: boolean;
  reason: FeedbackReason | null;
  note: string | null;
  model: string | null;
  shared: boolean;
  question: string | null;
  answer: string | null;
  createdAt: string;
}
export interface FeedbackList {
  totals: Array<{ feature: string; model: string | null; helpful: boolean; count: number }>;
  reasons: Array<{ reason: FeedbackReason | null; count: number }>;
  rows: FeedbackRow[];
}

export type QualityMark = 'right' | 'wrong' | 'slow' | 'failed';
export interface QualityModel {
  id: string;
  name: string;
  answered: number;
  right: number;
  wrong: number;
  slow: number;
  failed: number;
  averageMs: number;
}
export interface QualityRun {
  id: string;
  status: 'RUNNING' | 'DONE' | 'STOPPED' | 'FAILED';
  total: number;
  done: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  models: QualityModel[];
}
export interface QualityResult {
  model: string;
  question: string;
  mark: QualityMark;
  ms: number;
  answer: string;
  why: string | null;
}
export interface QualityDetail extends QualityRun {
  questions: Array<{ id: string; lang: 'en' | 'ar'; kind: 'chat' | 'describe' | 'priority'; text: string }>;
  results: QualityResult[];
}

export function aiInsightsApi(client: ApiClient) {
  const run = (id: string) => `/ai/quality/runs/${encodeURIComponent(id)}`;
  return {
    rate: (input: RateInput) => client.put<{ data: Rating | null }>('/ai/feedback', input).then((r) => r.data),
    myRatings: (feature: FeedbackFeature, ids: string[]) =>
      client.get<{ data: Rating[] }>(`/ai/feedback/mine?feature=${encodeURIComponent(feature)}&ids=${encodeURIComponent(ids.join(','))}`).then((r) => r.data),
    usage: (days: number) => client.get<{ data: AiUsage }>(`/ai/usage?days=${days}`).then((r) => r.data),
    feedback: (days: number, helpful?: 'yes' | 'no') => client.get<{ data: FeedbackList }>(`/ai/feedback?days=${days}${helpful ? `&helpful=${helpful}` : ''}`).then((r) => r.data),
    qualityRuns: () => client.get<{ data: { runs: QualityRun[]; questions: number } }>('/ai/quality/runs').then((r) => r.data),
    qualityRun: (id: string) => client.get<{ data: QualityDetail }>(run(id)).then((r) => r.data),
    startQuality: (models: string[]) => client.post<{ data: QualityDetail }>('/ai/quality/runs', { models }).then((r) => r.data),
    stopQuality: (id: string) => client.post<{ data: QualityDetail }>(`${run(id)}/stop`).then((r) => r.data),
  };
}
