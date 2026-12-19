import { SMS_GATEWAYS_KEY } from '../components/settings/SmsGatewaysCard';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { smsApi, type SmsChannel, type SmsKind, type SmsLogQuery, type SmsLogRow, type SmsStatus } from '../api/sms';
import { usersApi } from '../api/users';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { EmptyState } from '../components/ui/EmptyState';
import { Badge, type BadgeTone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { fieldClass } from '../components/ui/Field';
import { TaskKey } from '../components/TaskKey';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { usePageName } from '../lib/page-meta';
import { downloadBlob, fileNameOf } from '../lib/download';
import { SmsUsageCard } from '../components/settings/SmsUsageCard';
import { msg, plural, t } from '../lib/i18n';
import { dateTimeTextL } from '../lib/i18n/day-words-l10n';

export const SMS_STATUS_WORDS: Record<SmsStatus, string> = {
  WAITING: msg('Waiting'),
  HELD: msg('Held'),
  SENDING: msg('Sending'),
  SENT: msg('Sent'),
  DELIVERED: msg('Delivered'),
  FAILED: msg('Failed'),
  CANCELLED: msg('Cancelled'),
  BLOCKED: msg('Not sent'),
};
/** A status in the language in force ("Held" here: a message held back, not a meeting held). */
const smsStatusWord = (s: SmsStatus): string => (s === 'HELD' ? t('Held', undefined, 'message') : t(SMS_STATUS_WORDS[s]));
const STATUS_TONE: Record<SmsStatus, BadgeTone> = {
  WAITING: 'neutral',
  HELD: 'info',
  SENDING: 'brand',
  SENT: 'brand',
  DELIVERED: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
  // Not sent (country not allowed): muted, like Cancelled.
  BLOCKED: 'neutral',
};

/** What a message was: "Assigned", "Became Super Urgent", "2 h before due", "Overdue", "Test". */
export function smsKindWords(r: Pick<SmsLogRow, 'kind' | 'beforeMinutes'>): string {
  const k: Record<SmsKind, string> = {
    ASSIGNED: t('Assigned', undefined, 'sms'),
    BECAME: t('Became Super Urgent'),
    BEFORE: t('Before due'),
    OVERDUE: t('Overdue'),
    TEST: t('Test'),
    MEETING: t('Meeting soon'),
    SIGNIN: t('Sign-in code'),
    APPROVAL: t('Approval waiting'),
    URGENT_OVERDUE: t('Urgent task overdue'),
    SYSTEM: t('System alert'),
    RULE: t('Automatic rule'),
    // Send reminder (20 Dec 2026): a reminder someone on the task sent by hand.
    REMIND: t('Task reminder'),
  };
  if (r.kind === 'BEFORE' && r.beforeMinutes) {
    const m = r.beforeMinutes;
    return m % 60 === 0 ? t('{hours} h before due', { hours: m / 60 }) : t('{minutes} min before due', { minutes: m });
  }
  return k[r.kind] ?? r.kind;
}

/** WhatsApp notifications (15 Dec 2026): how a message went — "SMS", "WhatsApp", or "—" while not sent yet. */
export const SMS_CHANNEL_WORDS: Record<SmsChannel, string> = { SMS: 'SMS', WHATSAPP: 'WhatsApp' };
export function smsChannelWords(r: Pick<SmsLogRow, 'channel'>): string {
  return r.channel ? (SMS_CHANNEL_WORDS[r.channel] ?? r.channel) : '—';
}

/** 12 Dec 2026: what was done about a message that wasn't delivered — "Manager told · Email sent"; null when nothing. */
export function smsFollowUpWords(r: Pick<SmsLogRow, 'notDeliveredAt' | 'managersTold' | 'emailSentAt'>): string | null {
  if (!r.notDeliveredAt) return null;
  const told = r.managersTold ?? 0;
  const who = told === 0 ? t('No manager to tell') : told === 1 ? t('Manager told') : t('Managers told');
  return `${who} · ${r.emailSentAt ? t('Email sent') : t('No email')}`;
}

/**
 * System Settings → SMS → SMS log (administrators, 11 Dec 2026): every SMS ever sent, newest first (owner, 12 Dec
 * 2026: records are kept forever) — the number masked, the task, what it was, the exact text sent, when, and its
 * status with the reason. "Export to Excel" downloads the log with the current filters.
 */
export function SmsLogPage() {
  usePageName(t('SMS log'));
  const zone = useCompanyTimeZone();
  const [status, setStatus] = useState<SmsStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [userId, setUserId] = useState('');
  const [task, setTask] = useState('');
  // 16 Dec 2026: the WhatsApp page links here with ?channel=WHATSAPP (the log opens filtered to WhatsApp).
  const [params] = useSearchParams();
  const [channel, setChannel] = useState<SmsChannel | ''>(() => (params.get('channel') === 'WHATSAPP' || params.get('channel') === 'SMS' ? (params.get('channel') as SmsChannel) : ''));
  const [taskText, setTaskText] = useState('');
  const [page, setPage] = useState(1);
  const query: SmsLogQuery = { ...(status ? { status: [status] } : {}), from: from || undefined, to: to || undefined, userId: userId || undefined, task: task || undefined, ...(channel ? { channel } : {}), page };
  const q = useQuery({ queryKey: ['sms', 'log', query], queryFn: () => smsApi(apiClient).log(query), placeholderData: keepPreviousData });
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  // Several gateways (12 Dec 2026): a row not sent by the Default says which gateway sent it.
  const gwQ = useQuery({ queryKey: SMS_GATEWAYS_KEY, queryFn: () => smsApi(apiClient).gateways() });
  const defaultId = gwQ.data?.find((g) => g.isDefault)?.id ?? 'main';
  const people = Array.isArray(dirQ.data) ? dirQ.data : [];
  const rows = q.data?.data ?? [];
  const total = q.data?.meta.total ?? 0;
  const pageSize = q.data?.meta.pageSize ?? 50;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const reset = () => setPage(1);
  const when = (iso: string | null) => (iso ? dateTimeTextL(iso, zone) : '—');
  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  async function exportExcel() {
    setExporting(true);
    setExportProblem(null);
    try {
      const blob = await smsApi(apiClient).exportLog(query);
      downloadBlob(fileNameOf(blob) ?? 'SMS log.xlsx', blob);
    } catch {
      setExportProblem(t('Couldn’t make the Excel file. Please try again.'));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings/sms" className="tap hover:text-ink hover:underline">{t('SMS')}</Link>}
        title={t('SMS log')}
        subtitle={t('Every SMS ever sent, and every WhatsApp message, with the message. Numbers are shown with their last four digits only.')}
        actions={
          <Button type="button" variant="secondary" onClick={() => void exportExcel()} loading={exporting} disabled={exporting}>
            {t('Export to Excel')}</Button>
        }
      />
      <SmsUsageCard />
      {exportProblem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{exportProblem}</p> : null}
      <form
        className="card card-pad mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        aria-label={t('Filter the SMS log')}
        onSubmit={(e) => {
          e.preventDefault();
          setTask(taskText.trim());
          reset();
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('Status')}</span>
          <select className={fieldClass()} value={status} onChange={(e) => (setStatus(e.target.value as SmsStatus | ''), reset())}>
            <option value="">{t('Any status')}</option>
            {(Object.keys(SMS_STATUS_WORDS) as SmsStatus[]).map((s) => (
              <option key={s} value={s}>{smsStatusWord(s)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('Channel')}</span>
          <select className={fieldClass()} value={channel} onChange={(e) => (setChannel(e.target.value as SmsChannel | ''), reset())}>
            <option value="">{t('SMS and WhatsApp')}</option>
            {(Object.keys(SMS_CHANNEL_WORDS) as SmsChannel[]).map((c) => (
              <option key={c} value={c}>{SMS_CHANNEL_WORDS[c]}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('From')}</span>
          <input type="date" className={fieldClass()} value={from} onChange={(e) => (setFrom(e.target.value), reset())} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('To')}</span>
          <input type="date" className={fieldClass()} value={to} onChange={(e) => (setTo(e.target.value), reset())} />
        </label>
        <div className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('Person')}</span>
          <SearchableSelect
            ariaLabel={t('Person')}
            value={userId}
            onChange={(v) => (setUserId(v), reset())}
            options={[{ value: '', label: t('Anyone') }, ...people.map((p) => ({ value: p.id, label: `${p.firstName} ${p.lastName}`.trim() || p.username }))]}
          />
        </div>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">{t('Task')}</span>
          <input className={fieldClass()} value={taskText} onChange={(e) => setTaskText(e.target.value)} onBlur={() => (setTask(taskText.trim()), reset())} placeholder={t('Number or title')} />
        </label>
      </form>
      <div className="card overflow-x-auto" role="region" aria-label={t('SMS messages')} tabIndex={0}>
        {q.isError ? (
          <div className="p-4">
            <LoadError what={t('the SMS log')} onRetry={() => void q.refetch()} />
          </div>
        ) : q.isLoading ? (
          <p className="p-4 text-sm text-ink-2">{t('Loading…')}</p>
        ) : rows.length === 0 ? (
          <EmptyState bare title={t('No messages')} description={t('Nothing matches these filters, or no SMS was sent yet.')} />
        ) : (
          <table className="w-full min-w-[64rem] text-sm">
            <thead>
              <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                <th className="p-3">{t('Made')}</th>
                <th className="p-3">{t('To')}</th>
                <th className="p-3">{t('Task')}</th>
                <th className="p-3">{t('What')}</th>
                <th className="p-3">{t('Channel')}</th>
                <th className="p-3">{t('Message')}</th>
                <th className="p-3">{t('Status')}</th>
                <th className="p-3">{t('Times')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0" data-sms-row={r.status}>
                  <td className="whitespace-nowrap p-3 text-ink-2">{when(r.createdAt)}</td>
                  <td className="p-3">
                    <span dir="auto" className="block font-medium text-ink">{r.userName ?? (r.kind === 'TEST' ? t('Test') : '—')}</span>
                    <span dir="ltr" className="block font-mono text-xs text-ink-2">{r.phone}</span>
                  </td>
                  <td className="p-3">
                    {r.taskKey ? (
                      <span className="flex flex-wrap items-baseline gap-x-1.5">
                        <TaskKey value={r.taskKey} />
                        <Link to={`/tasks/${encodeURIComponent(r.taskId ?? '')}`} dir="auto" className="text-ink hover:underline">{r.taskTitle}</Link>
                      </span>
                    ) : (
                      <span className="text-ink-2">—</span>
                    )}
                  </td>
                  <td className="p-3 text-ink-2">{smsKindWords(r)}</td>
                  <td className="whitespace-nowrap p-3 text-ink-2" data-sms-channel={r.channel ?? ''}>{smsChannelWords(r)}</td>
                  <td className="p-3">
                    <p dir="auto" className="min-w-[14rem] max-w-sm whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{r.text}</p>
                  </td>
                  <td className="p-3">
                    <Badge tone={STATUS_TONE[r.status]} dot>{smsStatusWord(r.status)}</Badge>
                    {r.reason ? <span dir="auto" className="mt-1 block max-w-xs text-xs text-ink-2">{r.reason}</span> : null}
                    {smsFollowUpWords(r) ? <span className="mt-1 block max-w-xs text-xs font-medium text-ink">{smsFollowUpWords(r)}</span> : null}
                  </td>
                  <td className="whitespace-nowrap p-3 text-xs text-ink-2">
                    {r.acceptedAt ? <span className="block">{t('Sent {when}', { when: when(r.acceptedAt) })}</span> : null}
                    {r.gateway && r.gateway !== defaultId ? <span className="block font-medium text-ink">{t('Via {gateway}', { gateway: r.gatewayName ?? r.gateway })}</span> : null}
                    {r.deliveredAt ? <span className="block">{t('Delivered {when}', { when: when(r.deliveredAt) })}</span> : null}
                    {r.failedAt ? <span className="block">{t('Failed {when}', { when: when(r.failedAt) })}</span> : null}
                    {r.cancelledAt ? <span className="block">{t('Cancelled {when}', { when: when(r.cancelledAt) })}</span> : null}
                    {r.nextAttemptAt ? <span className="block">{t('Due {when}', { when: when(r.nextAttemptAt) })}</span> : null}
                    {r.attempts > 1 ? <span className="block">{plural(r.attempts, { one: '{count} try', other: '{count} tries' })}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <nav className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-2" aria-label={t('SMS log pages')}>
        <span role="status">{plural(total, { one: '1 message', other: '{count} messages' })}</span>
        <span className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{t('Newer')}</Button>
          <span>{t('Page {page} of {pages}', { page, pages })}</span>
          <Button type="button" size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('Older')}</Button>
        </span>
      </nav>
    </div>
  );
}
