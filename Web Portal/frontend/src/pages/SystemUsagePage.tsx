import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { systemUsageApi, type OwnedModule, type SpaceLevel, type UsageFilters, type UsageModule, type UsageOverview } from '../api/system-usage';
import { LineChart } from '../components/LineChart';
import { Button } from '../components/ui/Button';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { msg, plural, t } from '../lib/i18n';
import { fmtDate, fmtNumber } from '../lib/i18n/format';
import { formatBytes, formatBytesChange, sharePercent } from '../lib/usage-format';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const MODULE_NAME: Record<UsageModule, string> = {
  tasks: msg('Tasks'),
  chat: msg('Chat'),
  meetings: msg('Meetings'),
  decisions: msg('Decisions'),
  training: msg('Learning Hub'),
  'monthly-reports': msg('Monthly reports'),
  other: msg('Pictures and other files'),
  database: msg('Database'),
  backups: msg('Backups'),
  application: msg('Application'),
};
const OWNED: OwnedModule[] = ['tasks', 'chat', 'meetings', 'decisions', 'training', 'monthly-reports'];
/** One colour per module (theme tokens; the name and the size are always written beside the bar). */
const MODULE_COLOR: Record<UsageModule, string> = {
  tasks: 'rgb(var(--c-brand))',
  chat: 'rgb(var(--c-info))',
  meetings: 'rgb(var(--c-status-review))',
  decisions: 'rgb(var(--c-prio-high))',
  training: 'rgb(var(--c-success))',
  'monthly-reports': 'rgb(var(--c-warning))',
  other: 'rgb(var(--c-status-todo))',
  database: 'rgb(var(--c-status-progress))',
  backups: 'rgb(var(--c-prio-low))',
  application: 'rgb(var(--c-status-backlog))',
};
const LEVEL_BAR: Record<SpaceLevel, string> = { none: 'bg-brand', ok: 'bg-success', warn: 'bg-warning', full: 'bg-danger' };

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="card card-pad mb-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-base font-semibold text-ink">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The hosting plan's size: typed by an administrator (the server can't see the plan's own limit). */
function PlanForm({ planGb }: { planGb: number | null }) {
  const id = useId();
  const qc = useQueryClient();
  const [text, setText] = useState(planGb === null ? '' : String(planGb));
  const [note, setNote] = useState<{ text: string; problem: boolean } | null>(null);
  // The saved size changed (here or in another window): show it, and keep the "saved" message on screen.
  useEffect(() => setText(planGb === null ? '' : String(planGb)), [planGb]);
  const save = useMutation({
    mutationFn: (gb: number | null) => systemUsageApi(apiClient).setPlan(gb),
    onSuccess: (_d, gb) => {
      setNote({ text: gb === null ? t('Plan size removed.') : t('Plan size saved.'), problem: false });
      void qc.invalidateQueries({ queryKey: ['system-usage'] });
    },
    onError: (err) => setNote({ text: err instanceof Error && err.message ? err.message : t('The plan size could not be saved. Try again.'), problem: true }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const gb = Number(text);
    if (!text.trim() || !Number.isFinite(gb) || gb <= 0) {
      setNote({ text: t('Type the size in GB, more than 0.'), problem: true });
      return;
    }
    save.mutate(gb);
  };
  return (
    <form onSubmit={submit} className="mt-4 border-t border-line pt-4" noValidate>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={id}>{t('Hosting plan storage (GB)')}</FieldLabel>
          <input
            id={id}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            dir="ltr"
            className={fieldClass(Boolean(note?.problem), 'w-40')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote(null);
            }}
            aria-describedby={`${id}-help`}
          />
        </div>
        <Button type="submit" loading={save.isPending} className="touch-wide:!min-h-11">
          {t('Save plan size')}
        </Button>
        {planGb !== null ? (
          <Button
            type="button"
            variant="ghost"
            className="touch-wide:!min-h-11"
            disabled={save.isPending}
            onClick={() => {
              setText('');
              save.mutate(null);
            }}
          >
            {t('Remove plan size')}
          </Button>
        ) : null}
      </div>
      <p id={`${id}-help`} className="mt-1.5 text-xs text-ink-2">
        {t('The storage your hosting plan gives you — you find it in your Hostinger account. The server can’t read it by itself.')}
      </p>
      {note ? (
        <p role={note.problem ? 'alert' : 'status'} className={`mt-2 text-sm font-medium ${note.problem ? 'text-danger' : 'text-success-text'}`}>
          {note.text}
        </p>
      ) : null}
    </form>
  );
}

function HostingSpace({ d }: { d: UsageOverview }) {
  const { totals, plan } = d;
  const percent = plan.percent;
  const shownPercent = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  const parts: { key: string; label: string; bytes: number }[] = [
    { key: 'files', label: t('Files'), bytes: totals.filesBytes },
    { key: 'database', label: t('Database'), bytes: totals.databaseBytes },
    { key: 'backups', label: t('Backups'), bytes: totals.backupsBytes },
    { key: 'application', label: t('Application'), bytes: totals.applicationBytes },
  ];
  const message =
    plan.level === 'full'
      ? t('{percent}% of the plan is used. Free some space or move to a bigger plan soon: when the plan is full, uploads and backups stop working.', { percent: fmtNumber(percent ?? 0) })
      : plan.level === 'warn'
        ? t('{percent}% of the plan is used. Plan ahead: remove old backups or files, or move to a bigger plan.', { percent: fmtNumber(percent ?? 0) })
        : plan.level === 'ok'
          ? t('{percent}% of the plan is used. There is enough room.', { percent: fmtNumber(percent ?? 0) })
          : t('Type your hosting plan’s storage below to see how full it is. Administrators then get a notice and an email at 80% and at 90%.');
  const tone = plan.level === 'full' ? 'border-danger/30 bg-danger-soft text-danger-text' : plan.level === 'warn' ? 'border-warning/30 bg-warning-soft text-warning-text' : plan.level === 'ok' ? 'border-success/30 bg-success-soft text-success-text' : 'border-info/30 bg-info-soft text-info-text';
  return (
    <Section title={t('Hosting space')}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1" data-usage-total>
        <span className="text-3xl font-semibold tabular-nums text-ink">{formatBytes(totals.totalBytes)}</span>
        <span className="text-sm text-ink-2">{plan.planBytes !== null ? t('used of {plan}', { plan: formatBytes(plan.planBytes) }) : t('used by this site')}</span>
        {plan.leftBytes !== null ? (
          <span className={`ms-auto text-sm font-medium tabular-nums ${plan.leftBytes < 0 ? 'text-danger-text' : 'text-ink-2'}`}>
            {plan.leftBytes < 0 ? t('{size} over the plan', { size: formatBytes(-plan.leftBytes) }) : t('{size} left', { size: formatBytes(plan.leftBytes) })}
          </span>
        ) : null}
      </div>
      {percent !== null ? (
        <div
          role="progressbar"
          aria-label={t('Hosting space used')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(shownPercent)}
          aria-valuetext={t('{percent}% used', { percent: fmtNumber(percent) })}
          className="relative mt-3 h-3 overflow-hidden rounded-full bg-ground"
          data-level={plan.level}
        >
          <span className={`absolute inset-y-0 start-0 rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${LEVEL_BAR[plan.level]}`} style={{ width: `${shownPercent}%` }} />
          {/* The two warning marks: 80% and 90%. */}
          <span aria-hidden="true" className="absolute inset-y-0 start-[80%] w-px bg-surface/80" />
          <span aria-hidden="true" className="absolute inset-y-0 start-[90%] w-px bg-surface/80" />
        </div>
      ) : null}
      <p className={`mt-3 rounded-lg border px-3 py-2 text-sm ${tone}`} data-usage-message>
        {message}
      </p>
      <ul aria-label={t('What the space is used by')} className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {parts.map((p) => (
          <li key={p.key} className="rounded-lg border border-line bg-surface px-3 py-2.5" data-usage-part={p.key}>
            <span className="block text-xs font-medium text-ink-2">{p.label}</span>
            <span className="block text-lg font-semibold tabular-nums text-ink">{formatBytes(p.bytes)}</span>
          </li>
        ))}
      </ul>
      <PlanForm planGb={plan.planGb} />
    </Section>
  );
}

function Growth({ d }: { d: UsageOverview }) {
  const days = d.history;
  const perWeek = d.growthPerWeek;
  const inMb = Math.max(0, ...days.map((x) => x.totalBytes)) < 2 * GB;
  const range = days.length ? { from: fmtDate(`${days[0]!.day}T12:00:00Z`), to: fmtDate(`${days[days.length - 1]!.day}T12:00:00Z`) } : { from: '', to: '' };
  return (
    <Section
      title={t('Growth')}
      aside={
        perWeek !== null ? (
          <p className="text-sm text-ink-2">
            {t('About {change} a week', { change: formatBytesChange(perWeek) })}
            {perWeek > 0 && d.plan.leftBytes !== null && d.plan.leftBytes > 0 ? ` · ${t('room for about {weeks}', { weeks: plural(Math.max(1, Math.floor(d.plan.leftBytes / perWeek)), { one: '{count} week', other: '{count} weeks' }) })}` : ''}
          </p>
        ) : null
      }
    >
      {days.length >= 2 ? (
        <LineChart
          ariaLabel={(inMb ? t('Space used each day, in MB, from {from} to {to}', range) : t('Space used each day, in GB, from {from} to {to}', range))}
          labels={days.map((x) => fmtDate(`${x.day}T12:00:00Z`, { day: 'numeric', month: 'short' }))}
          series={[{ name: inMb ? t('Space used (MB)') : t('Space used (GB)'), color: 'rgb(var(--c-brand))', values: days.map((x) => (inMb ? Math.round(x.totalBytes / MB) : Math.round((x.totalBytes / GB) * 100) / 100)), area: true }]}
          height={200}
        />
      ) : (
        <p className="py-6 text-center text-sm text-ink-2">{t('The chart starts when there are two days of records. The site saves one every day.')}</p>
      )}
    </Section>
  );
}

function Bars({ d }: { d: UsageOverview }) {
  const max = Math.max(1, ...d.modules.map((m) => m.bytes));
  const whole = d.filtered ? d.shown.bytes : d.totals.totalBytes;
  if (d.modules.length === 0) return <p className="py-6 text-center text-sm text-ink-2">{t('No files match these filters.')}</p>;
  return (
    <ul aria-label={t('Space by module')} className="flex flex-col gap-2.5">
      {d.modules.map((m) => (
        <li key={m.module} data-module={m.module} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto]">
          <span className="truncate text-sm font-medium text-ink" title={t(MODULE_NAME[m.module])}>
            {t(MODULE_NAME[m.module])}
          </span>
          <span className="relative order-last col-span-2 h-2.5 overflow-hidden rounded-full bg-ground sm:order-none sm:col-span-1" aria-hidden="true">
            <span className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${Math.max(1, (m.bytes / max) * 100)}%`, background: MODULE_COLOR[m.module] }} />
          </span>
          <span className="text-end text-sm tabular-nums text-ink">
            <span className="font-semibold">{formatBytes(m.bytes)}</span>
            <span className="ms-2 inline-block w-10 text-xs text-ink-2">{sharePercent(m.bytes, whole)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function UseTable({ label, first, rows, whole }: { label: string; first: string; rows: { key: string; name: string; sub?: string | null; bytes: number; files: number }[]; whole: number }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-ink">{label}</h3>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-line px-3 py-4 text-center text-sm text-ink-2">{t('No files to show.')}</p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-lg border border-line">
          <table aria-label={label} className="w-full text-sm">
            <thead className="sticky top-0 bg-ground text-xs text-ink-2">
              <tr>
                <th scope="col" className="w-full px-3 py-2 text-start font-medium">{first}</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">{t('Files')}</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">{t('Size')}</th>
                <th scope="col" className="hidden px-3 py-2 text-end font-medium sm:table-cell">{t('Share')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-line">
                  <th scope="row" className="w-full max-w-0 px-3 py-2 text-start font-medium text-ink">
                    <span className="block truncate" dir="auto" title={r.name}>{r.name}</span>
                    {r.sub ? <span className="block truncate text-xs font-normal text-ink-2" dir="auto">{r.sub}</span> : null}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums text-ink-2">{fmtNumber(r.files)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-end font-semibold tabular-nums text-ink">{formatBytes(r.bytes)}</td>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-end tabular-nums text-ink-2 sm:table-cell">{sharePercent(r.bytes, whole)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Filters({ f, set, d, problem }: { f: UsageFilters; set: (next: UsageFilters) => void; d: UsageOverview | undefined; problem: string | null }) {
  const id = useId();
  const on = Boolean(f.companyId || f.userId || f.module || f.from || f.to);
  const pick = <K extends keyof UsageFilters>(key: K, value: string) => set({ ...f, [key]: value || undefined });
  const box = fieldClass(false, 'w-full');
  return (
    <div className="mb-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-[repeat(5,minmax(0,1fr))_auto] xl:items-end">
        <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
          <FieldLabel htmlFor={`${id}-c`}>{t('Company')}</FieldLabel>
          <select id={`${id}-c`} className={box} value={f.companyId ?? ''} onChange={(e) => pick('companyId', e.target.value)}>
            <option value="">{t('All companies')}</option>
            {(d?.pick.companies ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
            <option value="none">{t('No company')}</option>
          </select>
        </div>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
          <FieldLabel htmlFor={`${id}-u`}>{t('Person')}</FieldLabel>
          <select id={`${id}-u`} className={box} value={f.userId ?? ''} onChange={(e) => pick('userId', e.target.value)}>
            <option value="">{t('Everyone')}</option>
            {(d?.pick.people ?? []).map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
            <option value="unknown">{t('System files (no uploader)')}</option>
          </select>
        </div>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
          <FieldLabel htmlFor={`${id}-m`}>{t('Module')}</FieldLabel>
          <select id={`${id}-m`} className={box} value={f.module ?? ''} onChange={(e) => pick('module', e.target.value)}>
            <option value="">{t('All modules')}</option>
            {OWNED.map((m) => (
              <option key={m} value={m}>{t(MODULE_NAME[m])}</option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-from`}>{t('From', undefined, 'date')}</FieldLabel>
          <input id={`${id}-from`} type="date" className={fieldClass(Boolean(problem), 'w-full')} value={f.from ?? ''} max={f.to} onChange={(e) => pick('from', e.target.value)} aria-describedby={problem ? `${id}-p` : undefined} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-to`}>{t('To', undefined, 'date')}</FieldLabel>
          <input id={`${id}-to`} type="date" className={fieldClass(Boolean(problem), 'w-full')} value={f.to ?? ''} min={f.from} onChange={(e) => pick('to', e.target.value)} aria-describedby={problem ? `${id}-p` : undefined} />
        </div>
        <Button type="button" variant="secondary" className="col-span-2 touch-wide:!min-h-11 lg:col-span-1" disabled={!on} onClick={() => set({})}>
          {t('Clear filters')}
        </Button>
      </div>
      {problem ? (
        <p id={`${id}-p`} role="alert" className="mt-2 text-sm font-medium text-danger">
          {problem}
        </p>
      ) : (
        <p className="mt-2 text-xs text-ink-2">{t('The dates pick files added in that period. A file counts for the person who uploaded it, under that person’s main company.')}</p>
      )}
    </div>
  );
}

/**
 * System Usage & Storage (23 Dec 2026, Plans/system-usage/design.md) — administrators only: the hosting space first
 * (used of the plan size an administrator typed, with marks at 80% and 90%), how it grows, and where it goes — by
 * module, company and person, with filters. Storage only: the server can't see the hosting's processor or memory.
 */
export function SystemUsagePage() {
  const [filters, setFilters] = useState<UsageFilters>({});
  const badDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  // Dates the wrong way round are never sent: the lists keep what they showed.
  const asked: UsageFilters = badDates ? { ...filters, from: undefined, to: undefined } : filters;
  const q = useQuery({ queryKey: ['system-usage', asked], queryFn: () => systemUsageApi(apiClient).overview(asked), placeholderData: keepPreviousData, staleTime: 60_000 });
  const d = q.data;
  const whole = d ? (d.filtered ? d.shown.bytes : d.totals.totalBytes) : 0;
  return (
    <div className="w-full" data-system-usage-page>
      <PageHeader
        eyebrow={t('Admin')}
        title={t('System Usage')}
        subtitle={t('The hosting space this site uses, how it grows and what uses it.')}
        actions={
          <Button type="button" variant="secondary" loading={q.isFetching && !q.isLoading} onClick={() => void q.refetch()} data-shortcut-refresh>
            {t('Refresh')}
          </Button>
        }
      />
      {q.isError && !d ? <LoadError what={t('the system usage')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-64 rounded-xl" aria-hidden="true" /> : null}
      {d ? (
        <>
          <HostingSpace d={d} />
          <Growth d={d} />
          <Section title={t('Where the space goes')}>
            <Filters f={filters} set={setFilters} d={d} problem={badDates ? t('The last day is before the first day.') : null} />
            {d.filtered ? (
              <p role="status" className="mb-3 rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-sm text-info-text" data-usage-filtered>
                {t('Files that match: {size} in {files}.', { size: formatBytes(d.shown.bytes), files: plural(d.shown.files, { one: '{count} file', other: '{count} files' }) })}{' '}
                {t('The database, the backups and the application belong to no one, so they are left out while a filter is on.')}
              </p>
            ) : null}
            <div className={q.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={q.isPlaceholderData || undefined}>
              <Bars d={d} />
              <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
                <UseTable
                  label={t('Space by company')}
                  first={t('Company')}
                  whole={whole}
                  rows={d.companies.map((c) => ({ key: c.id ?? 'none', name: c.name ?? t('No company'), bytes: c.bytes, files: c.files }))}
                />
                <UseTable
                  label={t('Space by person')}
                  first={t('Person')}
                  whole={whole}
                  rows={d.users.map((u) => ({ key: u.id ?? 'unknown', name: u.name ?? t('System files (no uploader)'), sub: u.companyName, bytes: u.bytes, files: u.files }))}
                />
              </div>
            </div>
          </Section>
          <p className="mb-2 text-xs text-ink-2" data-usage-footnote>
            {t('Counted at {time}. Folder sizes are counted again every minute.', { time: fmtDate(d.countedAt, { hour: 'numeric', minute: '2-digit' }) })}{' '}
            {t('This page shows storage only: the server can’t see the hosting’s processor or memory use — that is in your Hostinger account.')}
          </p>
        </>
      ) : null}
    </div>
  );
}
