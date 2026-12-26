import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { ALL_SCOPE, MONTHLY_REPORT_KEYS, monthlyReportsApi, type ManagementListItem, type ManagementState } from '../api/monthly-reports';
import { useMyCompanies } from '../hooks/useMyCompanies';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError } from '../lib/api-client';
import { useCompanyTimeZone } from '../lib/company-clock';
import { dateTimeText, dayKeyIn } from '../lib/i18n/day-words-l10n';
import { fmtNumber } from '../lib/i18n/format';
import { plural, t } from '../lib/i18n';
import { scopeWord, stateTone, stateWord } from '../lib/management-reports';
import { OVERDUE_CLASS } from '../lib/colour-classes';
import { addMonths, monthLabel } from '../lib/monthly-reports';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Please try again.'));
/** Last month in the company's time zone (the usual month to put together). */
const lastMonth = (timeZone: string) => addMonths(dayKeyIn(new Date(), timeZone).slice(0, 7), -1);

/** Months newest first; within a month, the companies by name and "All companies" last. */
const byMonthThenName = (a: ManagementListItem, b: ManagementListItem): number =>
  b.month.localeCompare(a.month, 'en') || (a.scopeKey === ALL_SCOPE ? 1 : 0) - (b.scopeKey === ALL_SCOPE ? 1 : 0) || a.scopeName.localeCompare(b.scopeName, 'en');
/** How many records show at first, and more each time "Show more" is pressed. */
const PAGE = 20;
const STATES: readonly ManagementState[] = ['DRAFT', 'APPROVED', 'SENT', 'LEGACY'];

/**
 * Administrators and, for their own companies, company Managers (26 Dec 2026): one company's month at a glance (who reports, what is handed in, late and approved), and the button
 * that puts it together now — a new draft version each time.
 */
function StatusPanel({ admin, manages }: { admin: boolean; manages: ReadonlyArray<{ id: string; name: string }> }) {
  const api = monthlyReportsApi(apiClient);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ids = { scope: useId(), month: useId() };
  const { pick } = useMyCompanies();
  const options = useQuery({ queryKey: MONTHLY_REPORT_KEYS.options, queryFn: () => api.options(), enabled: admin });
  const timeZone = useCompanyTimeZone();
  const [chosen, setChosen] = useState<string | null>(null);
  const companies = admin ? (options.data?.companies ?? []) : manages;
  // The company picked in the top bar, else every company (a Manager: their first; "All companies" is the administrators').
  const picked = pick && (admin || manages.some((x) => x.id === pick)) ? pick : admin ? null : manages[0]!.id;
  const scopeKey = chosen ?? (picked ? `company:${picked}` : ALL_SCOPE);
  const [month, setMonth] = useState(() => lastMonth(timeZone));
  const ok = MONTH.test(month);
  const cards = useQuery({ queryKey: MONTHLY_REPORT_KEYS.overview(scopeKey, month), queryFn: () => api.overview(scopeKey, month), enabled: ok, placeholderData: (p) => p });
  const build = useMutation({
    mutationFn: () => api.build(scopeKey, month),
    onSuccess: (next) => {
      qc.setQueryData(MONTHLY_REPORT_KEYS.managementReport(next.id), next);
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.managementLists });
      navigate(`/management-reports/${encodeURIComponent(next.id)}`, { state: { builtNow: true } });
    },
  });
  const c = cards.data;
  const tiles: Array<{ key: string; label: string; value: number; hint?: string; tone?: string }> = c
    ? [
        { key: 'projects', label: t('Projects reporting'), value: c.projects },
        { key: 'departments', label: t('Departments reporting'), value: c.departments },
        { key: 'submitted', label: t('Submitted'), value: c.submitted, hint: t('Handed in, under review or approved') },
        { key: 'pending', label: t('Pending'), value: c.pending, hint: t('Not handed in yet, or returned') },
        { key: 'overdue', label: t('Overdue'), value: c.overdue, hint: t('Pending and past the due day'), ...(c.overdue ? { tone: OVERDUE_CLASS.text } : {}) },
        { key: 'approved', label: t('Approved'), value: c.approved },
      ]
    : [];
  return (
    <section className="card card-pad mb-4" aria-labelledby="mrs-status" data-build>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="mrs-status" className="font-display text-base font-semibold text-ink">{t('Reporting status')}</h2>
          <p className="max-w-[75ch] text-sm text-ink-2">{admin ? t('Build report puts together what is approved now, as a new draft. It is built by itself too, as set in Monthly reports setup.') : t('Build report puts together what is approved now, as a new draft. An administrator approves it, and then you can send it.')}</p>
        </div>
        <form
          className="flex flex-wrap items-end gap-2 max-sm:w-full"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) build.mutate();
          }}
        >
          <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
            <FieldLabel htmlFor={ids.scope}>{t('Company')}</FieldLabel>
            <select id={ids.scope} value={scopeKey} onChange={(e) => { build.reset(); setChosen(e.target.value); }} className={fieldClass(false, 'w-full sm:w-56')}>
              {admin ? <option value={ALL_SCOPE}>{t('All companies')}</option> : null}
              {companies.map((x) => <option key={x.id} value={`company:${x.id}`}>{x.name}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1 max-sm:flex-1">
            <FieldLabel htmlFor={ids.month}>{t('Month')}</FieldLabel>
            <input id={ids.month} type="month" dir="ltr" value={month} onChange={(e) => { build.reset(); setMonth(e.target.value); }} className={fieldClass(false, 'w-full sm:w-44')} />
          </div>
          <Button type="submit" loading={build.isPending} disabled={!ok || c?.expected === 0}>{t('Build report')}</Button>
        </form>
      </div>
      {options.isError ? <div className="mt-3"><LoadError what={t('the companies')} onRetry={() => void options.refetch()} /></div> : null}
      {build.isError ? <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problemOf(build.error)}</p> : null}
      {cards.isError ? <div className="mt-3"><LoadError what={t('the figures')} onRetry={() => void cards.refetch()} /></div> : null}
      {cards.isLoading ? <div className="skeleton mt-4 h-24 rounded-xl" aria-hidden="true" /> : null}
      {c && !cards.isError ? (
        <>
          <dl className={`mt-4 grid grid-cols-2 gap-2 md:grid-cols-4 2xl:grid-cols-7 ${cards.isPlaceholderData ? 'opacity-60' : ''}`} data-cards>
            {tiles.map((x) => (
              <div key={x.key} className="flex flex-col gap-0.5 rounded-xl border border-line bg-surface px-3 py-2.5" data-card={x.key}>
                <dt className="text-xs font-medium text-ink-2">{x.label}</dt>
                <dd className={`font-display text-2xl font-extrabold tabular-nums ${x.tone ?? 'text-ink'}`}>{fmtNumber(x.value)}</dd>
                {x.hint ? <dd className="text-xs text-ink-2">{x.hint}</dd> : null}
              </div>
            ))}
            <div className="flex flex-col gap-0.5 rounded-xl border border-line bg-surface px-3 py-2.5 max-md:col-span-2 md:col-span-2 2xl:col-span-1" data-card="percent">
              <dt className="text-xs font-medium text-ink-2">{t('Handed in')}</dt>
              <dd className="font-display text-2xl font-extrabold tabular-nums text-ink" dir="ltr">{c.percent === null ? '—' : `${fmtNumber(c.percent)}%`}</dd>
              <dd aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-ground">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${c.percent ?? 0}%` }} />
              </dd>
              <dd className="text-xs text-ink-2">{t('{a} of {b} expected reports', { a: fmtNumber(c.submitted), b: fmtNumber(c.expected) })}</dd>
            </div>
          </dl>
          {c.expected === 0 ? <p className="mt-3 text-sm text-ink-2">{admin ? t('No monthly reports are expected for this month. Assign a template in Monthly reports setup.') : t('No monthly reports are expected for this month. An administrator assigns them.')}</p> : null}
        </>
      ) : null}
    </section>
  );
}

function distributionText(r: ManagementListItem): string {
  const x = r.distribution;
  if (!x) return t('Not sent');
  return plural(x.recipients, { one: 'Sent to {count} person', other: 'Sent to {count} people' });
}

function Distribution({ r, timeZone }: { r: ManagementListItem; timeZone: string }) {
  return (
    <span data-distribution={r.distribution ? (r.distribution.failed ? 'some-failed' : 'sent') : 'none'}>
      <span className={r.distribution ? 'text-ink' : 'text-ink-2'}>{distributionText(r)}</span>
      {r.distribution?.failed ? <span className="ms-1.5 inline-block"><Badge tone="danger">{plural(r.distribution.failed, { one: '{count} failed', other: '{count} failed' })}</Badge></span> : null}
      {r.distribution ? <span className="block text-xs text-ink-2">{dateTimeText(r.distribution.at, timeZone)}</span> : null}
    </span>
  );
}

const people = (who: string | null) => <bdi>{who ?? t('Removed person')}</bdi>;

/**
 * Management reports (design "Consolidated monthly management report", "Distribution"; records of 21 Dec 2026): the
 * consolidated monthly reports this person may see — administrators every company's and "All companies"; anyone else
 * only the ones whose distribution list names them, and a company's Manager their company's. The newest version of each, with who prepared and approved it and
 * where it went. Administrators also see each month's reporting status, and can build a report now.
 */
export function ManagementReportsPage() {
  const api = monthlyReportsApi(apiClient);
  const timeZone = useCompanyTimeZone();
  const ids = { month: useId(), company: useId(), state: useId() };
  const [params, setParams] = useSearchParams();
  const asked = params.get('month') ?? '';
  const month = MONTH.test(asked) ? asked : '';
  const company = params.get('company') ?? '';
  const state = STATES.find((s) => s === params.get('status')) ?? '';
  const [shown, setShown] = useState(PAGE);
  const set = (key: string, value: string) => {
    setShown(PAGE);
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (value) n.set(key, value);
        else n.delete(key);
        return n;
      },
      { replace: true },
    );
  };
  const access = useQuery({ queryKey: MONTHLY_REPORT_KEYS.access, queryFn: () => api.access(), staleTime: 60_000 });
  const list = useQuery({ queryKey: MONTHLY_REPORT_KEYS.managementList(month || undefined), queryFn: () => api.managementList(month || undefined) });
  const admin = !!access.data?.admin;
  const manages = access.data?.manages ?? [];
  const all = useMemo(() => [...(list.data ?? [])].sort(byMonthThenName), [list.data]);
  const scopes = useMemo(() => [...new Map(all.map((r) => [r.scopeKey, r.scopeName])).entries()], [all]);
  const rows = all.filter((r) => (!company || r.scopeKey === company) && (!state || r.state === state));
  const filtered = !!(month || company || state);
  const page = rows.slice(0, shown);

  return (
    <div className="w-full" data-management-reports-page>
      <PageHeader title={t('Management reports')} eyebrow={t('Reporting')} subtitle={t('Each month’s consolidated report for management.')} />
      {admin || manages.length ? <StatusPanel admin={admin} manages={manages} /> : null}
      <section aria-labelledby="mrs-records">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <h2 id="mrs-records" className="font-display text-base font-semibold text-ink">{t('Reports')}</h2>
          <div className="flex flex-wrap items-end gap-2 max-sm:w-full" role="group" aria-label={t('Filter the reports')}>
            <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
              <FieldLabel htmlFor={ids.company}>{t('Report of')}</FieldLabel>
              <select id={ids.company} value={company} onChange={(e) => set('company', e.target.value)} className={fieldClass(false, 'w-full sm:w-48')}>
                <option value="">{t('Every report')}</option>
                {company && !scopes.some(([k]) => k === company) ? <option value={company}>{t('The chosen company')}</option> : null}
                {scopes.map(([k, name]) => <option key={k} value={k}>{scopeWord(k, name)}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1 max-sm:flex-1">
              <FieldLabel htmlFor={ids.month}>{t('Report month')}</FieldLabel>
              <input id={ids.month} type="month" dir="ltr" value={month} onChange={(e) => set('month', MONTH.test(e.target.value) ? e.target.value : '')} className={fieldClass(false, 'w-full sm:w-44')} />
            </div>
            <div className="flex flex-col gap-1 max-sm:flex-1">
              <FieldLabel htmlFor={ids.state}>{t('Status')}</FieldLabel>
              <select id={ids.state} value={state} onChange={(e) => set('status', e.target.value)} className={fieldClass(false, 'w-full sm:w-44')}>
                <option value="">{t('Any status')}</option>
                {STATES.map((s) => <option key={s} value={s}>{stateWord(s)}</option>)}
              </select>
            </div>
            {filtered ? <Button variant="ghost" onClick={() => { setShown(PAGE); setParams({}, { replace: true }); }}>{t('Clear filters')}</Button> : null}
          </div>
        </div>
        {list.isError ? <LoadError what={t('the management reports')} onRetry={() => void list.refetch()} /> : null}
        {list.isLoading ? (
          <div className="flex flex-col gap-2" aria-hidden="true">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
          </div>
        ) : null}
        {list.data && !rows.length ? (
          <EmptyState
            title={filtered ? t('No management report matches these filters.') : t('No management reports yet.')}
            description={filtered ? t('Try another company, month or status.') : t('A month’s report is put together once its monthly reports are approved, or on the consolidation day.')}
          />
        ) : null}
        {page.length ? (
          <div data-management-list>
            {/* A wide window: a table. */}
            <div className="card hidden overflow-x-auto p-0 lg:block" tabIndex={0} role="region" aria-label={t('Reports')}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line bg-ground text-xs text-ink-2">
                    {[t('Report'), t('Month'), t('Version'), t('Status'), t('Prepared'), t('Approved'), t('Distribution')].map((h) => <th key={h} scope="col" className="px-4 py-2.5 text-start font-medium">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {page.map((r) => (
                    <tr key={r.id} className="border-b border-line/60 align-top last:border-0 hover:bg-ground/60" data-management-row={r.id}>
                      <th scope="row" className="px-4 py-3 text-start">
                        <Link to={`/management-reports/${encodeURIComponent(r.id)}`} className="font-semibold text-ink hover:text-brand hover:underline"><bdi>{scopeWord(r.scopeKey, r.scopeName)}</bdi></Link>
                        <span className="block text-xs font-normal text-ink-2">{t('{approved} of {total} reports approved', { approved: r.approved, total: r.reports })}{r.aiMarked ? ` · ${t('Prepared with AI')}` : ''}</span>
                      </th>
                      <td className="whitespace-nowrap px-4 py-3 text-ink">{monthLabel(r.month)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-ink">{fmtNumber(r.version)}</td>
                      <td className="px-4 py-3"><Badge tone={stateTone(r.state)} dot>{stateWord(r.state)}</Badge></td>
                      <td className="px-4 py-3 text-ink">{r.builtAuto ? t('Automatic') : people(r.builtBy)}<span className="block text-xs text-ink-2">{dateTimeText(r.builtAt, timeZone)}</span></td>
                      <td className="px-4 py-3 text-ink">{r.approvedAt ? <>{people(r.approvedBy)}<span className="block text-xs text-ink-2">{dateTimeText(r.approvedAt, timeZone)}</span></> : '—'}</td>
                      <td className="px-4 py-3"><Distribution r={r} timeZone={timeZone} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* A phone or tablet: a card each. */}
            <ul className="grid gap-2 md:grid-cols-2 lg:hidden">
              {page.map((r) => (
                <li key={r.id} data-management-report={r.id}>
                  <Link to={`/management-reports/${encodeURIComponent(r.id)}`} className="card card-pad flex h-full flex-col gap-1.5 text-sm transition-colors hover:border-brand/40">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 font-semibold text-ink"><bdi>{scopeWord(r.scopeKey, r.scopeName)}</bdi> · {monthLabel(r.month)}</span>
                      <Badge tone={stateTone(r.state)} dot>{stateWord(r.state)}</Badge>
                    </span>
                    <span className="text-xs text-ink-2">
                      {t('Version {version}', { version: r.version })} · {t('{approved} of {total} reports approved', { approved: r.approved, total: r.reports })}
                      {r.aiMarked ? ` · ${t('Prepared with AI')}` : ''}
                    </span>
                    <span className="text-xs text-ink-2">
                      {r.builtAuto ? t('Prepared automatically on {when}.', { when: dateTimeText(r.builtAt, timeZone) }) : t('Prepared by {name} on {when}.', { name: r.builtBy ?? t('Removed person'), when: dateTimeText(r.builtAt, timeZone) })}
                    </span>
                    {r.approvedAt ? <span className="text-xs text-ink-2">{t('Approved by {name} on {when}.', { name: r.approvedBy ?? t('Removed person'), when: dateTimeText(r.approvedAt, timeZone) })}</span> : null}
                    <Distribution r={r} timeZone={timeZone} />
                  </Link>
                </li>
              ))}
            </ul>
            {rows.length > PAGE ? (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-sm text-ink-2">
                <span role="status">{t('{shown} of {total} shown', { shown: fmtNumber(page.length), total: fmtNumber(rows.length) })}</span>
                {rows.length > page.length ? <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>{t('Show more')}</Button> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
