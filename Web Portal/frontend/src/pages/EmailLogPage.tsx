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
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { usePageName } from '../lib/page-meta';
import { msg, plural, t as tx } from '../lib/i18n';
import { dateTimeTextL } from '../lib/i18n/day-words-l10n';

export const EMAIL_STATUS_WORDS: Record<EmailLogStatus, string> = {
  QUEUED: msg('Waiting to retry'),
  SENT: msg('Sent'),
  DELIVERED: msg('Delivered'),
  OPENED: msg('Opened'),
  CLICKED: msg('Clicked'),
  BOUNCED: msg('Bounced'),
  SPAM: msg('Marked as spam'),
  BLOCKED: msg('Blocked'),
  FAILED: msg('Failed'),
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
/** Arabic version (1.42.0): the site's own kinds of email in the reader's language. */
const EMAIL_KIND: Record<string, () => string> = {
  'account-locked': () => tx('Account locked', undefined, 'email kind'),
  'activation': () => tx('Activation', undefined, 'email kind'),
  'alert': () => tx('Alert', undefined, 'email kind'),
  'approval': () => tx('Approval', undefined, 'email kind'),
  'client-code': () => tx('Client code', undefined, 'email kind'),
  'client-invitation': () => tx('Client invitation', undefined, 'email kind'),
  'client-reply': () => tx('Client reply', undefined, 'email kind'),
  'daily-pending': () => tx('Daily pending', undefined, 'email kind'),
  'email-changed': () => tx('Email changed', undefined, 'email kind'),
  'invitation': () => tx('Invitation', undefined, 'email kind'),
  'meeting-cancelled': () => tx('Meeting cancelled', undefined, 'email kind'),
  'meeting-invite': () => tx('Meeting invite', undefined, 'email kind'),
  'meeting-minutes': () => tx('Meeting minutes', undefined, 'email kind'),
  'meeting-reminder': () => tx('Meeting reminder', undefined, 'email kind'),
  'mention': () => tx('Mention', undefined, 'email kind'),
  'notification': () => tx('Notification', undefined, 'email kind'),
  'otp': () => tx('Otp', undefined, 'email kind'),
  'password-changed': () => tx('Password changed', undefined, 'email kind'),
  'password-reset': () => tx('Password reset', undefined, 'email kind'),
  'rejection': () => tx('Rejection', undefined, 'email kind'),
  'reminder': () => tx('Reminder', undefined, 'email kind'),
  'report': () => tx('Report', undefined, 'email kind'),
  'sign-in-code': () => tx('Sign in code', undefined, 'email kind'),
  'task-assigned': () => tx('Task assigned', undefined, 'email kind'),
  'trusted-browser': () => tx('Trusted browser', undefined, 'email kind'),
  'welcome': () => tx('Welcome', undefined, 'email kind'),
  'workflow': () => tx('Workflow', undefined, 'email kind'),
};

export function emailTypeWords(template: string): string {
  if (template === 'webhook') return tx('Delivery report');
  if (Object.prototype.hasOwnProperty.call(EMAIL_KIND, template)) return EMAIL_KIND[template]!();
  const words = template.replace(/[-_.]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : template;
}

/**
 * System Settings → Email log (administrators, 12 Dec 2026): every email of the last 90 days, newest first — when,
 * the full address, subject, type, status, tries and the reason — with Send again on a failed one.
 */
export function EmailLogPage() {
  usePageName(tx('Email log'));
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
  const when = (iso: string | null) => (iso ? dateTimeTextL(iso, zone) : '—');

  const resend = useMutation({
    mutationFn: (row: EmailLogRow) => emailLogApi(apiClient).resend(row.id),
    onSuccess: (r, row) => {
      setNotice(
        r.status === 'SENT'
          ? { text: tx('Sent again to {address}.', { address: row.toAddress }), error: false }
          : r.status === 'QUEUED'
            ? { text: tx('Couldn’t send it yet ({reason}). It will be tried again in a minute.', { reason: r.reason ?? tx('a temporary problem') }), error: false }
            : { text: tx('Still couldn’t send it: {reason}.', { reason: r.reason ?? tx('the mail service refused it') }), error: true },
      );
      void qc.invalidateQueries({ queryKey: ['email-log'] });
    },
    onError: (err) => setNotice({ text: err instanceof ApiError && err.status < 500 && err.message ? err.message : tx('Couldn’t send it again. Please try again.'), error: true }),
  });

  return (
    <div>
      <PageHeader eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{tx('System Settings')}</Link>} title={tx('Email log')} subtitle={tx('Every email of the last 90 days, newest first. Failed emails can be sent again.')} />
      <form
        className="card card-pad mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        aria-label={tx('Filter the email log')}
        onSubmit={(e) => {
          e.preventDefault();
          setRecipient(recipientText.trim());
          reset();
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{tx('Status')}</span>
          <select className={fieldClass()} value={status} onChange={(e) => (setStatus(e.target.value as EmailLogStatus | ''), reset())}>
            <option value="">{tx('Any status')}</option>
            {FILTER_STATUSES.map((s) => (
              <option key={s} value={s}>{tx(EMAIL_STATUS_WORDS[s])}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{tx('Type')}</span>
          <select className={fieldClass()} value={template} onChange={(e) => (setTemplate(e.target.value), reset())}>
            <option value="">{tx('Any type')}</option>
            {types.map((t) => (
              <option key={t} value={t}>{emailTypeWords(t)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{tx('From')}</span>
          <input type="date" className={fieldClass()} value={from} onChange={(e) => (setFrom(e.target.value), reset())} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{tx('To')}</span>
          <input type="date" className={fieldClass()} value={to} onChange={(e) => (setTo(e.target.value), reset())} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{tx('Recipient')}</span>
          <input type="search" className={fieldClass()} value={recipientText} onChange={(e) => setRecipientText(e.target.value)} onBlur={() => (setRecipient(recipientText.trim()), reset())}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setRecipient(recipientText.trim());
                reset();
              }
            }}
            placeholder={tx('Part of the address')} dir="ltr" />
        </label>
      </form>
      {notice ? (
        <p role={notice.error ? 'alert' : 'status'} className={`mb-3 rounded-lg px-3 py-2 text-sm ${notice.error ? 'bg-danger-soft text-danger' : 'bg-success-soft text-success'}`}>
          {notice.text}
        </p>
      ) : null}
      <div className="card overflow-x-auto" role="region" aria-label={tx('Emails')} tabIndex={0}>
        {q.isError ? (
          <div className="p-4">
            <LoadError what={tx('the email log')} onRetry={() => void q.refetch()} />
          </div>
        ) : q.isLoading ? (
          <p className="p-4 text-sm text-ink-2">{tx('Loading…')}</p>
        ) : rows.length === 0 ? (
          <EmptyState bare title={tx('No emails')} description={tx('Nothing matches these filters, or no email was sent yet.')} />
        ) : (
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                <th className="p-3">{tx('When')}</th>
                <th className="p-3">{tx('To')}</th>
                <th className="p-3">{tx('Subject')}</th>
                <th className="p-3">{tx('Type')}</th>
                <th className="p-3">{tx('Status')}</th>
                <th className="p-3">{tx('Attempts')}</th>
                <th className="p-3">{tx('Reason')}</th>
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
                    <Badge tone={STATUS_TONE[r.status] ?? 'neutral'} dot>{EMAIL_STATUS_WORDS[r.status] ? tx(EMAIL_STATUS_WORDS[r.status]) : r.status}</Badge>
                    {r.status === 'QUEUED' && r.nextAttemptAt ? <span className="mt-1 block whitespace-nowrap text-xs text-ink-2">{tx('Next try {when}', { when: when(r.nextAttemptAt) })}</span> : null}
                  </td>
                  <td className="p-3 text-ink-2">{r.attempts}</td>
                  <td className="p-3">
                    {r.error ? <span dir="auto" className="block max-w-xs text-xs text-ink-2">{r.error}</span> : <span className="text-ink-2">—</span>}
                    {r.canResend ? (
                      <Button type="button" size="sm" variant="secondary" className="mt-2" loading={resend.isPending && resend.variables?.id === r.id} disabled={resend.isPending} onClick={() => (setNotice(null), resend.mutate(r))}>
                        {tx('Send again')}</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <nav className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-2" aria-label={tx('Email log pages')}>
        <span role="status">{plural(total, { one: '{count} email', other: '{count} emails' })}</span>
        <span className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{tx('Newer')}</Button>
          <span>{tx('Page {page} of {pages}', { page, pages })}</span>
          <Button type="button" size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{tx('Older')}</Button>
        </span>
      </nav>
    </div>
  );
}
