import type { ApiClient } from '../lib/api-client';
import { withLang } from './training';

/** Learning Hub helper (26 Dec 2026): "Ask about this course", staff only. Nothing asked or answered is kept. */
export const ASK_MAX = 500;

export interface AskLink {
  lessonId: string;
  lessonTitle: string;
  stepId: string | null;
  /** The step's place in its lesson, from 1. */
  stepNumber: number | null;
  stepTitle: string | null;
  /** The page on this site, made by the server. */
  path: string;
}

/** `found` false: the course doesn't say; the links then hold the nearest lesson (or nothing). */
export interface AskAnswer {
  found: boolean;
  answer: string | null;
  links: AskLink[];
}

export function trainingAskApi(client: ApiClient) {
  return {
    status: () => client.get<{ data: { on: boolean } }>('/training/helper/status').then((r) => r.data),
    ask: (lessonId: string, question: string, signal?: AbortSignal) =>
      client.post<{ data: AskAnswer }>(withLang(`/training/lessons/${encodeURIComponent(lessonId)}/ask`), { question }, signal ? { signal } : undefined).then((r) => r.data),
  };
}
