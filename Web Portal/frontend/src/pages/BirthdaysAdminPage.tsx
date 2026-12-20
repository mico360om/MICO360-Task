import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../api/client';
import { birthdaysApi, type BirthdaysPage } from '../api/birthdays';
import { Avatar } from '../components/ui/Avatar';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { Toggle } from '../components/ui/Toggle';
import { birthdayText } from '../lib/birthday';
import { dayText } from '../lib/day-words';
import { downloadBlob } from '../lib/download';
import { ApiError } from '../lib/api-client';
import { plural, t } from '../lib/i18n';
import { useEffectiveAdmin } from '../lib/manager-view';

type Tab = 'upcoming' | 'sent' | 'missing';
const TABS: { id: Tab }[] = [{ id: 'upcoming' }, { id: 'sent' }, { id: 'missing' }];
const tabLabel = (id: Tab) => (id === 'upcoming' ? t('Next 30 days') : id === 'sent' ? t('Greeted this year') : t('No birthday yet'));
const TOUCH = 'touch-wide:!min-h-11';

function timeText(iso: string): string {
  const d = new Date(iso);
  return `${dayText(iso.slice(0, 10))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * "Phone alert to the close circle" (owner, 20 Dec 2026): one switch per company in scope. On (the default): the
 * people close to someone celebrating (reports to them, team, department) also get the day's list on their phone.
 * Off: everyone in that company gets it in the bell only.
 */
function CircleAlerts({ companies }: { companies: BirthdaysPage['companies'] }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (v: { id: string; on: boolean }) => birthdaysApi(apiClient).setCirclePush(v.id, v.on),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['birthday', 'manage'] }),
  });
  if (companies.length === 0) return null;
  return (
    <section aria-labelledby="bday-alerts-title" className="card card-pad mb-4" data-birthday-alerts>
      <h2 id="bday-alerts-title" className="text-sm font-semibold text-ink">
        {t('Phone alert to the close circle')}
      </h2>
      <p id="bday-alerts-hint" className="mb-2 text-xs text-ink-2">
        {t('On: the people close to someone celebrating (reports to them, their team, their department) also get the day’s birthdays on their phone. Off: everyone in that company sees them in the bell only.')}
      </p>
      <ul className="divide-y divide-line">
        {companies.map((c) => {
          const on = set.isPending && set.variables?.id === c.id ? set.variables.on : c.circlePush;
          return (
            <li key={c.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5" data-birthday-alert={c.name}>
              <bdi className="min-w-0 truncate text-sm text-ink">{c.name}</bdi>
              <Toggle on={on} onChange={() => set.mutate({ id: c.id, on: !on })} label={t('Phone alert to the close circle: {company}', { company: c.name })} describedBy="bday-alerts-hint" disabled={set.isPending} />
            </li>
          );
        })}
      </ul>
      {set.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {set.error instanceof ApiError && set.error.message ? set.error.message : t('Couldn’t save. Try again.')}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Birthdays (20 Dec 2026) — administrators (every company, or the company picked) and company Managers (their own
 * companies): the birthdays of the next 30 days (day and month only — never a year), this year's greetings (who, when,
 * how many colleagues were told) and the people with no birthday yet, with an Excel file in the import's columns to
 * fill in and bring back through Import ("Fill in missing details for people already here").
 */
export function BirthdaysAdminPage() {
  const q = useQuery({ queryKey: ['birthday', 'manage'], queryFn: () => birthdaysApi(apiClient).manage(30) });
  const [tab, setTab] = useState<Tab>('upcoming');
  const [exporting, setExporting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Importing people is an administrator's (company Managers download the list for an administrator).
  const admin = useEffectiveAdmin();
  const d = q.data;
  const counts = d?.counts;
  const download = async () => {
    setExporting(true);
    setProblem(null);
    try {
      const blob = await birthdaysApi(apiClient).missingFile();
      downloadBlob(blob instanceof File ? blob.name : 'People with no birthday.xlsx', blob);
    } catch (e) {
      setProblem(e instanceof ApiError && e.message ? e.message : t('Couldn’t download the file. Try again.'));
    } finally {
      setExporting(false);
    }
  };
  return (
    <div className="mx-auto w-full max-w-5xl" data-birthdays-admin-page>
      <PageHeader title={t('Birthdays')} subtitle={t('Upcoming birthdays, this year’s greetings and who has no birthday yet.')} />
      {q.isError ? <LoadError what={t('the birthdays')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-48 rounded-xl" aria-hidden="true" /> : null}
      {d && counts ? (
        <>
          <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-birthday-counts>
            {[
              [t('People'), counts.people],
              [t('With a birthday'), counts.withBirthday],
              [t('No birthday yet'), counts.missing],
              [t('Kept private'), counts.private],
            ].map(([label, n]) => (
              <div key={String(label)} className="card card-pad">
                <dt className="text-xs font-medium text-ink-2">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums text-ink">{n}</dd>
              </div>
            ))}
          </dl>
          <CircleAlerts companies={d.companies ?? []} />
          <div role="tablist" aria-label={t('Birthdays')} className="mb-3 flex flex-wrap gap-1.5">
            {TABS.map((x) => (
              <button
                key={x.id}
                id={`bday-tab-${x.id}`}
                role="tab"
                type="button"
                aria-selected={tab === x.id}
                aria-controls={`bday-panel-${x.id}`}
                onClick={() => setTab(x.id)}
                className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x.id ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
              >
                {tabLabel(x.id)}
                <span className="ms-1.5 tabular-nums opacity-80">{x.id === 'upcoming' ? d.upcoming.length : x.id === 'sent' ? d.sent.length : d.missing.length}</span>
              </button>
            ))}
          </div>
          <section id={`bday-panel-${tab}`} role="tabpanel" aria-labelledby={`bday-tab-${tab}`}>
            {tab === 'upcoming' ? (
              d.upcoming.length ? (
                <ul className="card divide-y divide-line" data-birthday-upcoming>
                  {d.upcoming.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                      <Avatar name={p.name} src={p.avatarUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink">
                          <bdi>{p.name}</bdi>
                        </p>
                        {p.jobTitle ? (
                          <p className="truncate text-xs text-ink-2">
                            <bdi>{p.jobTitle}</bdi>
                          </p>
                        ) : null}
                      </div>
                      <span className="text-sm text-ink">{birthdayText(p)}</span>
                      {p.today ? <Badge tone="brand">{t('Today')}</Badge> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact title={t('No birthdays in the next 30 days')} description={t('People who keep their birthday private aren’t listed.')} />
              )
            ) : null}
            {tab === 'sent' ? (
              d.sent.length ? (
                <div className="card overflow-x-auto">
                  <table className="w-full text-sm" data-birthday-sent>
                    <thead className="text-start text-xs text-ink-2">
                      <tr className="border-b border-line">
                        <th scope="col" className="px-4 py-2 text-start font-medium">{t('Person')}</th>
                        <th scope="col" className="px-4 py-2 text-start font-medium">{t('Greeted')}</th>
                        <th scope="col" className="px-4 py-2 text-end font-medium">{t('Colleagues told')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {d.sent.map((g) => (
                        <tr key={g.id}>
                          <td className="px-4 py-2.5 text-ink"><bdi>{g.name}</bdi></td>
                          <td className="px-4 py-2.5 text-ink-2" dir="ltr">{timeText(g.sentAt)}</td>
                          <td className="px-4 py-2.5 text-end tabular-nums text-ink">{g.toldCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState compact title={t('No greetings yet this year')} description={t('Each person is greeted once a year, at 8:00 on their birthday.')} />
              )
            ) : null}
            {tab === 'missing' ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3">
                  <p className="text-sm text-ink-2">
                    {admin ? t('Download the list, add each birthday, then bring it back with Import → Users → “Fill in missing details for people already here”.') : t('Download the list, add each birthday and give it to an administrator to import.')}{' '}
                    {admin ? <Link to="/import" className="text-brand hover:underline">{t('Open Import')}</Link> : null}
                  </p>
                  <Button variant="secondary" className={TOUCH} loading={exporting} disabled={!d.missing.length} onClick={() => void download()}>
                    {t('Download Excel')}
                  </Button>
                </div>
                {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
                {d.missing.length ? (
                  <ul className="card divide-y divide-line" data-birthday-missing>
                    {d.missing.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
                        <span className="font-medium text-ink"><bdi>{p.name}</bdi></span>
                        <span className="text-ink-2" dir="ltr">{p.email}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState compact title={t('Everyone has a birthday')} description={plural(counts.people, { one: '{count} person', other: '{count} people' })} />
                )}
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
