import { lazy, Suspense, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MissingGuide, MissingTab, PrivateTab, TodayStrip, UpcomingTab, useBirthdaysPage, type Range } from '../components/birthdays/admin/BirthdayLists';
import { TOUCH } from '../components/birthdays/admin/parts';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { progressOf, within } from '../lib/birthday-lists';
import { t } from '../lib/i18n';

const HistoryTab = lazy(() => import('../components/birthdays/admin/BirthdayHistory').then((m) => ({ default: m.HistoryTab })));
const SettingsTab = lazy(() => import('../components/birthdays/admin/BirthdaySettings').then((m) => ({ default: m.SettingsTab })));

type Tab = 'upcoming' | 'missing' | 'private' | 'greeted' | 'settings';
const label = (tab: Tab) => ({ upcoming: t('Upcoming'), missing: t('No birthday yet'), private: t('Private'), greeted: t('Greeted', undefined, 'birthday'), settings: t('Settings') })[tab];

/**
 * Birthdays (20 Dec 2026; improved 21 Dec 2026) — administrators (every company, or the company picked) and company
 * Managers (their own companies, reading only): the numbers as cards that open their list, who is still missing with
 * the ways to add them, the next 7 / 30 / 90 days, this year's greetings with every recipient, and — administrators
 * only — private birthdays, the settings (who is told, how, the greeting and its preview) and what was changed.
 */
export function BirthdaysAdminPage() {
  const q = useBirthdaysPage();
  const [params, setParams] = useSearchParams();
  const [range, setRange] = useState<Range>(30);
  const [notice, setNotice] = useState<{ text: string; problem: boolean } | null>(null);
  const d = q.data;
  const tabs: Tab[] = d?.admin ? ['upcoming', 'missing', 'private', 'greeted', 'settings'] : ['upcoming', 'missing', 'greeted'];
  const asked = params.get('tab') as Tab;
  const tab: Tab = tabs.includes(asked) ? asked : 'upcoming';
  const open = (next: Tab) => {
    setNotice(null);
    setParams(next === 'upcoming' ? {} : { tab: next }, { replace: true });
  };
  const upcoming = (r: Range) => {
    setRange(r);
    open('upcoming');
  };
  const onNotice = (text: string | null, problem = false) => setNotice(text ? { text, problem } : null);
  /** Left/Right (as the page reads), Home and End move between the tabs. */
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab);
    const rtl = document.documentElement.dir === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = step ? tabs[(at + step + tabs.length) % tabs.length]! : e.key === 'Home' ? tabs[0]! : e.key === 'End' ? tabs[tabs.length - 1]! : null;
    if (!next) return;
    e.preventDefault();
    open(next);
    document.getElementById(`bday-tab-${next}`)?.focus();
  };
  const go = progressOf(d?.counts ?? { people: 0, withBirthday: 0 });
  const cards: { key: string; label: string; n: number; on: boolean; onClick?: () => void }[] = d
    ? [
        { key: 'today', label: t('Today'), n: within(d.upcoming, d.today, 1).length, on: tab === 'upcoming' && range === 1, onClick: () => upcoming(1) },
        { key: 'week', label: t('Next 7 days'), n: within(d.upcoming, d.today, 7).length, on: tab === 'upcoming' && range === 7, onClick: () => upcoming(7) },
        { key: 'month', label: t('Next 30 days'), n: within(d.upcoming, d.today, 30).length, on: tab === 'upcoming' && range === 30, onClick: () => upcoming(30) },
        { key: 'greeted', label: t('Greeted this year'), n: d.sent.length, on: tab === 'greeted', onClick: () => open('greeted') },
        { key: 'missing', label: t('No birthday yet'), n: d.counts.missing, on: tab === 'missing', onClick: () => open('missing') },
        { key: 'private', label: t('Kept private'), n: d.counts.private, on: tab === 'private', onClick: d.admin ? () => open('private') : undefined },
      ]
    : [];
  const count: Partial<Record<Tab, number>> = d ? { missing: d.counts.missing, private: d.counts.private, greeted: d.sent.length } : {};
  return (
    <div className="w-full" data-birthdays-admin-page>
      <PageHeader eyebrow={d && !d.admin ? t('Manage') : t('Admin')} title={t('Birthdays')} subtitle={t('Upcoming birthdays, this year’s greetings and who has no birthday yet.')} />
      {q.isError ? <LoadError what={t('the birthdays')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-48 rounded-xl" aria-hidden="true" /> : null}
      {d ? (
        <>
          <ul className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-label={t('In numbers')} data-birthday-counts>
            {cards.map((c) => {
              const inner = (
                <>
                  <span className="block text-xs font-medium text-ink-2">{c.label}</span>
                  <span className="block text-2xl font-semibold tabular-nums text-ink">{c.n}</span>
                </>
              );
              return (
                <li key={c.key} data-birthday-count={c.key}>
                  {c.onClick ? (
                    <button type="button" onClick={c.onClick} aria-current={c.on || undefined} className={`card card-pad h-full w-full text-start transition-colors hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${c.on ? '!border-brand bg-brand/[0.04]' : ''}`}>
                      {inner}
                    </button>
                  ) : (
                    <div className="card card-pad h-full">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {d.counts.missing > 0 ? <MissingGuide d={d} {...go} onOpen={() => open('missing')} /> : null}
          {tab === 'upcoming' && range !== 1 ? <TodayStrip d={d} /> : null}
          <div role="tablist" aria-label={t('Birthdays')} className="mb-3 flex flex-wrap gap-1.5" onKeyDown={onKey}>
            {tabs.map((x) => (
              <button
                key={x}
                id={`bday-tab-${x}`}
                role="tab"
                type="button"
                aria-selected={tab === x}
                aria-controls={tab === x ? `bday-panel-${x}` : undefined}
                tabIndex={tab === x ? 0 : -1}
                onClick={() => open(x)}
                className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${TOUCH} ${tab === x ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:border-brand/40'}`}
              >
                {label(x)}
                {count[x] !== undefined ? <span className="ms-1.5 tabular-nums opacity-90">{count[x]}</span> : null}
              </button>
            ))}
          </div>
          {notice ? (
            <p role={notice.problem ? 'alert' : 'status'} className={`sticky top-16 z-10 mb-3 rounded-lg border px-3 py-2 text-sm ${notice.problem ? 'border-danger/30 bg-danger-soft text-danger' : 'border-success/30 bg-success-soft text-ink'}`} data-birthday-notice>
              {notice.text}
            </p>
          ) : null}
          <section id={`bday-panel-${tab}`} role="tabpanel" aria-labelledby={`bday-tab-${tab}`}>
            <Suspense fallback={<div className="skeleton h-48 rounded-xl" aria-hidden="true" />}>
              {tab === 'upcoming' ? <UpcomingTab d={d} range={range} onRange={setRange} /> : null}
              {tab === 'missing' ? <MissingTab d={d} onNotice={onNotice} /> : null}
              {tab === 'private' ? <PrivateTab d={d} /> : null}
              {tab === 'greeted' ? <HistoryTab d={d} /> : null}
              {tab === 'settings' ? <SettingsTab onNotice={onNotice} /> : null}
            </Suspense>
          </section>
        </>
      ) : null}
    </div>
  );
}
