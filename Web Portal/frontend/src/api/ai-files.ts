import type { ApiClient } from '../lib/api-client';

/** AI lane D (16 Dec 2026): Translate (Arabic users) and Read this file. Each answers at once: the AI works in a
 * background job, so a page asks again (`{ status: 'working' }`) until it is done. */
export interface AiFilesStatus {
  translate: boolean;
  readFiles: boolean;
}
export type TranslateKind = 'comment' | 'task' | 'note';
export type TranslationAnswer = { status: 'done'; text: string; target: 'en' | 'ar' } | { status: 'working'; target: 'en' | 'ar' };

export function aiFilesApi(client: ApiClient) {
  return {
    status: () => client.get<{ data: AiFilesStatus }>('/ai/files/status').then((r) => r.data),
    translate: (kind: TranslateKind, id: string, opts: { retry?: boolean } = {}) =>
      client.post<{ data: TranslationAnswer }>('/ai/translate', { kind, id, ...(opts.retry ? { retry: true } : {}) }).then((r) => r.data),
    translateMinutes: (meetingId: string, opts: { retry?: boolean } = {}) =>
      client.post<{ data: TranslationAnswer }>(`/meetings/${meetingId}/minutes/translate`, opts.retry ? { retry: true } : {}).then((r) => r.data),
    facts: <T>(fileId: string) => client.get<{ data: T }>(`/ai/files/${fileId}/facts`).then((r) => r.data),
    read: <T>(fileId: string, opts: { again?: boolean; retry?: boolean } = {}) =>
      client.post<{ data: T }>(`/ai/files/${fileId}/read`, { ...(opts.again ? { again: true } : {}), ...(opts.retry ? { retry: true } : {}) }).then((r) => r.data),
    fill: (fileId: string, fieldIds: string[]) => client.post<{ data: { filled: string[]; fields: Record<string, unknown> } }>(`/ai/files/${fileId}/fill`, { fieldIds }).then((r) => r.data),
  };
}
