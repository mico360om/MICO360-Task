import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../api/client';
import { BIRTHDAY_KEYS, birthdaysApi } from '../api/birthdays';
import { Avatar } from '../components/ui/Avatar';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { MARK_WORDS, birthdayText } from '../lib/birthday';
import { dayText } from '../lib/day-words';
import { useBirthdayToday } from '../lib/own-user';
import { t } from '../lib/i18n';

const CAKE_ICON = (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" />
    <path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1" />
    <path d="M2 21h20M7 8v3M12 8v3M17 8v3" />
    <path d="M7 4h.01M12 4h.01M17 4h.01" />
  </svg>
);

/**
 * Today's birthdays (20 Dec 2026): the colleagues whose birthday is today and who share it — people in my companies,
 * and anyone close to me (Reports to, my department, my project teams) first and marked. The daily notice opens it.
 */
export function BirthdaysTodayPage() {
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.today, queryFn: () => birthdaysApi(apiClient).today(), staleTime: 5 * 60_000 });
  const mine = useBirthdayToday();
  const people = q.data?.people ?? [];
  return (
    <div className="w-full" data-birthdays-today-page>
      <PageHeader eyebrow={t('People')} title={t('Today’s birthdays')} subtitle={q.data ? dayText(q.data.day, { weekday: 'long', month: 'long' }) : t('Colleagues celebrating today')} />
      {mine ? (
        <p className="mb-4 flex items-center gap-2 rounded-xl bg-brand/10 px-4 py-3 text-sm font-medium text-brand" data-birthday-mine>
          <span aria-hidden="true">🎂</span>
          {t('It’s your birthday too — happy birthday!')}
        </p>
      ) : null}
      {q.isError ? <LoadError what={t('today’s birthdays')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label={t('Loading…')}>
          {[0, 1].map((i) => (
            <li key={i} className="skeleton h-20 rounded-xl" />
          ))}
        </ul>
      ) : null}
      {q.data && people.length === 0 ? <EmptyState icon={CAKE_ICON} title={t('No birthdays today')} description={t('When a colleague celebrates, you’ll see them here and get one short notice that morning.')} /> : null}
      {people.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-birthdays-list>
          {people.map((p) => (
            <li key={p.id} data-birthday-person={p.name} className="card card-pad flex items-center gap-3">
              <Avatar name={p.name} src={p.avatarUrl} size="md" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink [overflow-wrap:anywhere]">
                  <bdi>{p.name}</bdi>
                </p>
                <p className="truncate text-sm text-ink-2">{p.jobTitle ? <bdi>{p.jobTitle}</bdi> : birthdayText(p.birthday)}</p>
              </div>
              {p.mark ? <Badge tone="brand">{t(MARK_WORDS[p.mark])}</Badge> : null}
              <span aria-hidden="true" className="text-xl">
                🎂
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-6 text-xs text-ink-2">
        {t('Only colleagues who chose to share their birthday are listed. ')}
        <Link to="/settings#birthday" className="text-brand hover:underline">
          {t('Your own birthday is in Settings.')}
        </Link>
      </p>
    </div>
  );
}
