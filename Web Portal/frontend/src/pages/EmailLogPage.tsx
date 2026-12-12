import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { emailLogApi, type EmailLogQuery, type EmailLogRow, type EmailLogStatus } from '../api/email-log';
import { ApiError } from '../lib/api-client';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { EmptyState } from '../components/ui/EmptyState';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { fieldClass } from '../components/ui/Field';
import { dateTimeText } from '../lib/day-words';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { usePageName } from '../lib/page-meta';

export const EMAIL_STATUS_WORDS: Record<EmailLogStatus, string> = {
  QUEUED: 'Waiting to retry',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  OPENED: 'Opened',
  CLICKED: 'Clicked',
  BOUNCED: 'Bounced',
  SPAM: 'Marked as spam',
  BLOCKED: 'Blocked',
  FAILED: 'Failed',
};
const STATUS_TONE: Record<EmailLogStatus, BadgeTone> = {
  QUEUED: 'info',
  SENT: 'brand',
  DELIVERED: 'success',
  OPENED: 'success',
  CLICKED: 'success',
  BOUNCED: 'danger',
  SPAM: 'danger',
  FAILED: 'danger',
  // A blocked address (bounced before): muted, like the SMS log.
  BLOCKED: 'neutral',
};
/** The Status filter: the three states the owner asked for. */
const FILTER_STATUSES: EmailLogStatus[] = ['SENT', 'QUEUED', 'FAILED'];

/** A kind of email in plain words: "task-assigned" → "Task assigned"; delivery reports from Mailjet → "Delivery report". */
export function emailTypeWords(template: string): string {
  if (template === 'webhook') return 'Delivery report';
  const words = template.replace(/[-_.]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : template;
}

/**
 * System Settings → Email log (administrators, 12 Dec 2026): every email of the last 90 days, newest first — when,
 * the full address, subject, type, status, tries and the reason — with Send again on a failed one.
 */
export function EmailLogPage() {
  usePageName('Email log');
  const zone = useCompanyTimeZone();
  const qc = useQueryClient();
  const [status, setStatus] = useState<EmailLogStatus | ''>('');
  const [template, setTemplate] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [recipient, setRecipient] = useState('');
  const [recipientText, setRecipientText] = useState('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const query: EmailLogQuery = { status: status || undefined, template: template || undefined, from: from || undefined, to: to || undefined, q: recipient || undefined, page };
  const q = useQuery({ queryKey: ['email-log', query], queryFn: () => emailLogApi(apiClient).list(query), placeholderData: keepPreviousData });
  const rows = q.data?.data ?? [];
  const total = q.data?.meta.total ?? 0;
  const pageSize = q.data?.meta.pageSize ?? 50;
  const types = q.data?.meta.types ?? [];
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const reset = () => setPage(1);
  const when = (iso: string | null) => (iso ? dateTimeText(iso, zone) : '—');

  const resend = useMutation({
    mutationFn: (row: EmailLogRow) => emailLogApi(apiClient).resend(row.id),
    onSuccess: (r, row) => {
      setNotice(
        r.status === 'SENT'
          ? { text: `Sent again to ${row.toAddress}.`, error: false }
          : r.status === 'QUEUED'
            ? { text: `Couldn’t send it yet (${r.reason ?? 'a temporary problem'}). It will be tried again in a minute.`, error: false }
            : { text: `Still couldn’t send it: ${r.reason ?? 'the mail service refused it'}.`, error: true },
      );
      void qc.invalidateQueries({ queryKey: ['email-log'] });
    },
    onError: (err) => setNotice({ text: err instanceof ApiError && err.status < 500 && err.message ? err.message : 'Couldn’t send it again. Please try again.', error: true }),
  });

  return (
    <div>
      <PageHeader eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">System Settings</Link>} title="Email log" subtitle="Every email of the last 90 days, newest first. Failed emails can be sent again." />
      <form
        className="card card-pad mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        aria-label="Filter the email log"
        onSubmit={(e) => {
          e.preventDefault();
          setRecipient(recipientText.trim());
          reset();
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Status</span>
          <select className={fieldClass()} value={status} onChange={(e) => (setStatus(e.target.value as EmailLogStatus | ''), reset())}>
            <option value="">Any status</option>
            {FILTER_STATUSES.map((s) => (
              <option key={s} value={s}>{EMAIL_STATUS_WORDS[s]}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Type</span>
          <select className={fieldClass()} value={template} onChange={(e) => (setTemplate(e.target.value), reset())}>
            <option value="">Any type</option>
            {types.map((t) => (
              <option key={t} value={t}>{emailTypeWords(t)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">From</span>
          <input type="date" className={fieldClass()} value={from} onChange={(e) => (setFrom(e.target.value), reset())} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">To</span>
          <input type="date" className={fieldClass()} value={to} onChange={(e) => (setTo(e.target.value), reset())} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Recipient</span>
          <input type="search" className={fieldClass()} value={recipientText} onChange={(e) => setRecipientText(e.target.value)} onBlur={() => (setRecipient(recipientText.trim()), reset())}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setRecipient(recipientText.trim());
                reset();
              }
            }}
            placeholder="Part of the address" dir="ltr" />
        </label>
      </form>
      {notice ? (
        <p role={notice.error ? 'alert' : 'status'} className={`mb-3 rounded-lg px-3 py-2 text-sm ${notice.error ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`}>
          {notice.text}
        </p>
      ) : null}
      <div className="card overflow-x-auto" role="region" aria-label="Emails" tabIndex={0}>
        {q.isError ? (
          <div className="p-4">
            <LoadError what="the email log" onRetry={() => void q.refetch()} />
          </div>
        ) : q.isLoading ? (
          <p className="p-4 text-sm text-ink-2">Loading…</p>
        ) : rows.length === 0 ? (
          <EmptyState bare title="No emails" description="Nothing matches these filters, or no email was sent yet." />
        ) : (
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-2">
                <th className="p-3">When</th>
                <th className="p-3">To</th>
                <th className="p-3">Subject</th>
                <th className="p-3">Type</th>
                <th className="p-3">Status</th>
                <th className="p-3">Attempts</th>
                <th className="p-3">Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0" data-email-row={r.status}>
                  <td className="whitespace-nowrap p-3 text-ink-2">{when(r.createdAt)}</td>
                  <td className="p-3">
                    <span dir="ltr" className="block break-all font-mono text-xs text-ink">{r.toAddress}</span>
                  </td>
                  <td className="p-3">
                    <span dir="auto" className="block max-w-xs text-ink">{r.subject}</span>
                  </td>
                  <td className="p-3 text-ink-2">{emailTypeWords(r.template)}</td>
                  <td className="p-3">
                    <Badge tone={STATUS_TONE[r.status] ?? 'neutral'} dot>{EMAIL_STATUS_WORDS[r.status] ?? r.status}</Badge>
                    {r.status === 'QUEUED' && r.nextAttemptAt ? <span className="mt-1 block whitespace-nowrap text-xs text-ink-2">Next try {when(r.nextAttemptAt)}</span> : null}
                  </td>
                  <td className="p-3 text-ink-2">{r.attempts}</td>
                  <td className="p-3">
                    {r.error ? <span className="block max-w-xs text-xs text-ink-2">{r.error}</span> : <span className="text-ink-2">—</span>}
                    {r.canResend ? (
                      <Button type="button" size="sm" variant="secondary" className="mt-2" loading={resend.isPending && resend.variables?.id === r.id} disabled={resend.isPending} onClick={() => (setNotice(null), resend.mutate(r))}>
                        Send again
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <nav className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-2" aria-label="Email log pages">
        <span role="status">{total === 1 ? '1 email' : `${total} emails`}</span>
        <span className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Newer</Button>
          <span>Page {page} of {pages}</span>
          <Button type="button" size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older</Button>
        </span>
      </nav>
    </div>
  );
}
