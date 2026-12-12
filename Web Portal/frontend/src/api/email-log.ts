import type { ApiClient } from '../lib/api-client';

/** email_log statuses: QUEUED is "Waiting to retry"; the delivery reports (DELIVERED … BLOCKED) come from Mailjet. */
export type EmailLogStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'OPENED' | 'CLICKED' | 'BOUNCED' | 'SPAM' | 'BLOCKED' | 'FAILED';

export interface EmailLogRow {
  id: string;
  createdAt: string;
  toAddress: string;
  subject: string;
  template: string;
  status: EmailLogStatus;
  attempts: number;
  nextAttemptAt: string | null;
  error: string | null;
  /** A failed email whose copy was kept: Send again is offered. */
  canResend: boolean;
}

export interface EmailLogQuery {
  status?: EmailLogStatus;
  template?: string;
  from?: string;
  to?: string;
  q?: string;
  page?: number;
}

export interface EmailResendOutcome {
  status: 'SENT' | 'QUEUED' | 'FAILED';
  reason: string | null;
}

export function emailLogPath(q: EmailLogQuery): string {
  const p = new URLSearchParams();
  if (q.status) p.set('status', q.status);
  if (q.template) p.set('template', q.template);
  if (q.from) p.set('from', q.from);
  if (q.to) p.set('to', q.to);
  if (q.q?.trim()) p.set('q', q.q.trim());
  if (q.page && q.page > 1) p.set('page', String(q.page));
  const s = p.toString();
  return s ? `/email-log?${s}` : '/email-log';
}

/** System Settings → Email log (administrators, 12 Dec 2026). */
export function emailLogApi(client: ApiClient) {
  return {
    list: (q: EmailLogQuery) => client.get<{ data: EmailLogRow[]; meta: { total: number; page: number; pageSize: number; types: string[] } }>(emailLogPath(q)),
    resend: (id: string) => client.post<{ data: EmailResendOutcome }>(`/email-log/${encodeURIComponent(id)}/resend`).then((r) => r.data),
  };
}
