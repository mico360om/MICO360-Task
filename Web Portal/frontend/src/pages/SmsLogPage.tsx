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
import { dateTimeText } from '../lib/day-words';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { usePageName } from '../lib/page-meta';
import { downloadBlob, fileNameOf } from '../lib/download';
import { SmsUsageCard } from '../components/settings/SmsUsageCard';

export const SMS_STATUS_WORDS: Record<SmsStatus, string> = {
  WAITING: 'Waiting',
  HELD: 'Held',
  SENDING: 'Sending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  BLOCKED: 'Not sent',
};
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
    ASSIGNED: 'Assigned',
    BECAME: 'Became Super Urgent',
    BEFORE: 'Before due',
    OVERDUE: 'Overdue',
    TEST: 'Test',
    MEETING: 'Meeting soon',
    SIGNIN: 'Sign-in code',
    APPROVAL: 'Approval waiting',
    URGENT_OVERDUE: 'Urgent task overdue',
    SYSTEM: 'System alert',
    RULE: 'Automatic rule',
  };
  if (r.kind === 'BEFORE' && r.beforeMinutes) {
    const m = r.beforeMinutes;
    return `${m % 60 === 0 ? `${m / 60} h` : `${m} min`} before due`;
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
  return `${told === 0 ? 'No manager to tell' : told === 1 ? 'Manager told' : 'Managers told'} · ${r.emailSentAt ? 'Email sent' : 'No email'}`;
}

/**
 * System Settings → SMS → SMS log (administrators, 11 Dec 2026): every SMS ever sent, newest first (owner, 12 Dec
 * 2026: records are kept forever) — the number masked, the task, what it was, the exact text sent, when, and its
 * status with the reason. "Export to Excel" downloads the log with the current filters.
 */
export function SmsLogPage() {
  usePageName('SMS log');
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
  const when = (iso: string | null) => (iso ? dateTimeText(iso, zone) : '—');
  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  async function exportExcel() {
    setExporting(true);
    setExportProblem(null);
    try {
      const blob = await smsApi(apiClient).exportLog(query);
      downloadBlob(fileNameOf(blob) ?? 'SMS log.xlsx', blob);
    } catch {
      setExportProblem('Couldn’t make the Excel file. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings/sms" className="tap hover:text-ink hover:underline">SMS</Link>}
        title="SMS log"
        subtitle="Every SMS ever sent, and every WhatsApp message, with the message. Numbers are shown with their last four digits only."
        actions={
          <Button type="button" variant="secondary" onClick={() => void exportExcel()} loading={exporting} disabled={exporting}>
            Export to Excel
          </Button>
        }
      />
      <SmsUsageCard />
      {exportProblem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{exportProblem}</p> : null}
      <form
        className="card card-pad mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        aria-label="Filter the SMS log"
        onSubmit={(e) => {
          e.preventDefault();
          setTask(taskText.trim());
          reset();
        }}
      >
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Status</span>
          <select className={fieldClass()} value={status} onChange={(e) => (setStatus(e.target.value as SmsStatus | ''), reset())}>
            <option value="">Any status</option>
            {(Object.keys(SMS_STATUS_WORDS) as SmsStatus[]).map((s) => (
              <option key={s} value={s}>{SMS_STATUS_WORDS[s]}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Channel</span>
          <select className={fieldClass()} value={channel} onChange={(e) => (setChannel(e.target.value as SmsChannel | ''), reset())}>
            <option value="">SMS and WhatsApp</option>
            {(Object.keys(SMS_CHANNEL_WORDS) as SmsChannel[]).map((c) => (
              <option key={c} value={c}>{SMS_CHANNEL_WORDS[c]}</option>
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
        <div className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Person</span>
          <SearchableSelect
            ariaLabel="Person"
            value={userId}
            onChange={(v) => (setUserId(v), reset())}
            options={[{ value: '', label: 'Anyone' }, ...people.map((p) => ({ value: p.id, label: `${p.firstName} ${p.lastName}`.trim() || p.username }))]}
          />
        </div>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Task</span>
          <input className={fieldClass()} value={taskText} onChange={(e) => setTaskText(e.target.value)} onBlur={() => (setTask(taskText.trim()), reset())} placeholder="Number or title" />
        </label>
      </form>
      <div className="card overflow-x-auto" role="region" aria-label="SMS messages" tabIndex={0}>
        {q.isError ? (
          <div className="p-4">
            <LoadError what="the SMS log" onRetry={() => void q.refetch()} />
          </div>
        ) : q.isLoading ? (
          <p className="p-4 text-sm text-ink-2">Loading…</p>
        ) : rows.length === 0 ? (
          <EmptyState bare title="No messages" description="Nothing matches these filters, or no SMS was sent yet." />
        ) : (
          <table className="w-full min-w-[64rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-2">
                <th className="p-3">Made</th>
                <th className="p-3">To</th>
                <th className="p-3">Task</th>
                <th className="p-3">What</th>
                <th className="p-3">Channel</th>
                <th className="p-3">Message</th>
                <th className="p-3">Status</th>
                <th className="p-3">Times</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0" data-sms-row={r.status}>
                  <td className="whitespace-nowrap p-3 text-ink-2">{when(r.createdAt)}</td>
                  <td className="p-3">
                    <span dir="auto" className="block font-medium text-ink">{r.userName ?? (r.kind === 'TEST' ? 'Test' : '—')}</span>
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
                    <Badge tone={STATUS_TONE[r.status]} dot>{SMS_STATUS_WORDS[r.status]}</Badge>
                    {r.reason ? <span className="mt-1 block max-w-xs text-xs text-ink-2">{r.reason}</span> : null}
                    {smsFollowUpWords(r) ? <span className="mt-1 block max-w-xs text-xs font-medium text-ink">{smsFollowUpWords(r)}</span> : null}
                  </td>
                  <td className="whitespace-nowrap p-3 text-xs text-ink-2">
                    {r.acceptedAt ? <span className="block">Sent {when(r.acceptedAt)}</span> : null}
                    {r.gateway && r.gateway !== defaultId ? <span className="block font-medium text-ink">Via {r.gatewayName ?? r.gateway}</span> : null}
                    {r.deliveredAt ? <span className="block">Delivered {when(r.deliveredAt)}</span> : null}
                    {r.failedAt ? <span className="block">Failed {when(r.failedAt)}</span> : null}
                    {r.cancelledAt ? <span className="block">Cancelled {when(r.cancelledAt)}</span> : null}
                    {r.nextAttemptAt ? <span className="block">Due {when(r.nextAttemptAt)}</span> : null}
                    {r.attempts > 1 ? <span className="block">{r.attempts} tries</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <nav className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-2" aria-label="SMS log pages">
        <span role="status">{total === 1 ? '1 message' : `${total} messages`}</span>
        <span className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Newer</Button>
          <span>Page {page} of {pages}</span>
          <Button type="button" size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older</Button>
        </span>
      </nav>
    </div>
  );
}
